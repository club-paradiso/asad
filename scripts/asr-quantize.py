"""Offline weight-only and dynamic INT8 conversions. Requires onnx 1.24.0, numpy 2.5.5, onnxruntime 1.32.0."""
import hashlib
import json
import sys
from pathlib import Path
import numpy as np
import onnx
from onnx import helper, numpy_helper as nh
from onnxruntime.capi._pybind_state import quantize_matmul_4bits

root, mode = Path(sys.argv[1]), sys.argv[2]
if mode not in ('q8', 'q4', 'mixed', 'fp16', 'dynamic'):
    raise ValueError(mode)
pin = json.loads(Path(__file__).with_name('whisper-mn-experimental-models.json').read_text())['omni']
source = root / 'models' / pin['repo'] / 'model.onnx'
def digest(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()
if digest(source) != pin['files'][0]['sha256']:
    raise ValueError('Untrusted source')
model = onnx.load(source)
graph = model.graph
weights = {w.name: w for w in graph.initializer}
nodes = []
counts = {}
for node in graph.node:
    if node.op_type not in ('MatMul', 'Conv') or node.input[1] not in weights:
        nodes.append(node)
        continue
    key = node.input[1]
    tensor = weights[key]
    x = nh.to_array(tensor)
    # Keep feature extractor and output head at 8 bits in the mixed variant.
    bits = mode
    if mode == 'mixed':
        bits = 'q4' if '/encoder/layers.' in node.output[0] and '/attention/' not in node.output[0] else 'q8'
    if bits in ('q4', 'dynamic') and node.op_type == 'Conv':
        bits = 'q8'
    counts[bits] = counts.get(bits, 0) + 1
    if bits == 'q4':
        k, n = x.shape
        block = 32
        if k % block:
            raise ValueError('unaligned K')
        packed = np.empty((n, k // block, block // 2), dtype=np.uint8)
        scales = np.empty((n, k // block), dtype=np.float32)
        zp = np.zeros((n, (k // block + 1) // 2), dtype=np.uint8)
        quantize_matmul_4bits(packed, x, scales, zp, block, n, k, True)
        tensor.CopyFrom(nh.from_array(packed, key))
        graph.initializer.append(nh.from_array(scales.flatten(), key + '_scales'))
        nodes.append(helper.make_node('MatMulNBits', [node.input[0], key, key + '_scales'],
                                      list(node.output), domain='com.microsoft', K=k, N=n, bits=4, block_size=block))
        continue
    out = key + '_float'
    if bits == 'fp16':
        tensor.CopyFrom(nh.from_array(x.astype(np.float16), key))
        nodes.append(helper.make_node('Cast', [key], [out], to=onnx.TensorProto.FLOAT))
    else:
        axis = 0 if node.op_type == 'Conv' else 1
        scale = np.maximum(np.max(np.abs(x), axis=tuple(i for i in range(x.ndim) if i != axis),
                                  keepdims=True) / 127, np.float32(1e-12))
        tensor.CopyFrom(nh.from_array(np.rint(x / scale).clip(-127, 127).astype(np.int8), key))
        graph.initializer.append(nh.from_array(scale.flatten(), key + '_scales'))
        graph.initializer.append(nh.from_array(np.zeros(scale.size, dtype=np.int8), key + '_zero'))
        if bits == 'dynamic':
            # Use uint8 activations only for dense matrix products. The
            # per-output-channel weight scales broadcast over batch and time.
            prefix = key + '_dq'
            a, s, z, prod, fp, total = [prefix + name for name in ('a','s','z','p','fp','total')]
            nodes.extend([
                helper.make_node('DynamicQuantizeLinear', [node.input[0]], [a, s, z]),
                helper.make_node('MatMulInteger', [a, key, z, key + '_zero'], [prod]),
                helper.make_node('Cast', [prod], [fp], to=onnx.TensorProto.FLOAT),
                helper.make_node('Mul', [s, key + '_scales'], [total]),
                helper.make_node('Mul', [fp, total], list(node.output)),
            ])
            continue
        nodes.append(helper.make_node('DequantizeLinear', [key, key + '_scales', key + '_zero'], [out], axis=axis))
    node.input[1] = out
    nodes.append(node)
if counts.get('q4'):
    model.opset_import.append(helper.make_opsetid('com.microsoft', 1))
del graph.node[:]
graph.node.extend(nodes)
target = root / (mode + '.onnx')
onnx.save(model, target)
onnx.checker.check_model(str(target))
print(mode, counts, target.stat().st_size, digest(target), flush=True)
