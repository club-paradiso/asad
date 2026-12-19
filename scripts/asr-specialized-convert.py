"""Diagnostic reproducible conversion recipe; no public hosting or release activation.

Use isolated dependencies transformers==4.57.6, optimum==2.1.0,
optimum-onnx==0.1.0, torch==2.9.1, onnxruntime==1.32.0.
Stage with asr-specialized.mjs prepare; execute under run-asr-no-network.py.
The converter must not silently rewrite the reviewed output hashes.
"""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

from onnxruntime.quantization import QuantType, quantize_dynamic

root = Path(sys.argv[1]).resolve()
scripts = Path(__file__).resolve().parent
pin = json.loads((scripts / "asr-specialized-models.json").read_text())["model"]
expected = json.loads((scripts / "asr-specialized-onnx-files.json").read_text())
source = root / "models" / pin["repo"]
target = root / "models" / "asad/mn-specialized"
if target.exists():
    raise ValueError("Refusing to overwrite staged model")
def verify(path, entry):
    with path.open("rb") as f:
        if path.stat().st_size != entry["bytes"] or hashlib.file_digest(f, "sha256").hexdigest() != entry["sha256"]:
            raise ValueError(f"Unverified artifact: {path}")

for entry in pin["files"]:
    verify(source / entry["path"], entry)

with tempfile.TemporaryDirectory(dir=root) as temp:
    stage = Path(temp) / "source"
    export = Path(temp) / "export"
    output = Path(temp) / "output"
    output.mkdir()
    (output / "onnx").mkdir()
    stage.mkdir()
    for entry in pin["files"]:
        original = source / entry["path"]
        dest = stage / entry["path"]
        if entry["path"] == "model.safetensors":
            os.link(original, dest)
        else:
            shutil.copyfile(original, dest)
    processor = json.loads((stage / "processor_config.json").read_text())
    (stage / "preprocessor_config.json").write_text(json.dumps(processor["feature_extractor"]))
    env = {**os.environ, "HF_HUB_OFFLINE": "1", "TRANSFORMERS_OFFLINE": "1"}
    subprocess.run(["optimum-cli", "export", "onnx", "--model", str(stage),
                    "--task", "automatic-speech-recognition-with-past", "--opset", "17",
                    "--device", "cpu", str(export)], check=True, env=env)
    for file in ["config.json", "generation_config.json", "preprocessor_config.json"]:
        shutil.copyfile(export / file, output / file)
    for file in ["tokenizer.json", "tokenizer_config.json"]:
        shutil.copyfile(source / file, output / file)
    for model in ["encoder_model", "decoder_model_merged"]:
        quantize_dynamic(str(export / (model + ".onnx")), str(output / "onnx" / (model + "_quantized.onnx")),
                         per_channel=True, weight_type=QuantType.QInt8,
                         op_types_to_quantize=["MatMul", "Gemm"],
                         extra_options={"EnableSubgraph": True, "MatMulConstBOnly": True})
    # A different serializer/version can change bytes. Reject instead of
    # automatically updating trusted pins; review accuracy and hashes anew.
    for entry in expected:
        verify(output / entry["path"], entry)
    target.parent.mkdir(parents=True, exist_ok=True)
    output.rename(target)
