"""Twenty matched test recordings per extra language. Use only in benchmark directories."""
from pathlib import Path
import json
import subprocess
import sys
import hashlib

here = Path(__file__).resolve().parent
root = Path(sys.argv[1]).resolve()
root.mkdir(exist_ok=True, parents=True)
code = sys.argv[2]
entry = json.loads((here / 'exploratory.json').read_text())[code]
spec = json.loads((here.parents[1] / 'src/audience/tinyasr/assets.json').read_text())
plan = json.loads((here.parents[1] / 'benchmarks/audience/tinyasr-plan.json').read_text())


def fetch(file, url, digest):
    path = root / file
    if not path.exists():
        subprocess.run(['curl', '-fsSL', '--retry', '3', '--proto', '=https', '--proto-redir', '=https',
                        url, '-o', str(path)], check=True)
    with path.open('rb') as f:
        if hashlib.file_digest(f, 'sha256').hexdigest() != digest:
            raise ValueError(file)


for name in ['tinyasr.wasm', 'tinyasr-relaxed.wasm', 'silero_vad.onnx.gz', entry['file']]:
    prefix = ('https://raw.githubusercontent.com/dkaraush/tinyasr/' + spec['code'] + '/web/'
              if name.endswith('.wasm') else
              'https://huggingface.co/TelegramMessenger/TinyASR/resolve/' + spec['revision'] + '/models/')
    fetch(name, prefix + name, entry['weight'] if name == entry['file'] else spec['assets'][name]['sha256'])

import pyarrow.parquet as pq
import unicodedata

source = 'https://huggingface.co/datasets/google/fleurs/resolve/' + plan['revision']
fetch(code + '.parquet', source + '/' + entry['config'] + '/test/0000.parquet', entry['test'])
dest = root / code
dest.mkdir(exist_ok=True)
ids, refs, hashes = set(), set(), set()
chosen = []
for batch in pq.ParquetFile(root / (code + '.parquet')).iter_batches(32, columns=['id','transcription','audio','num_samples']):
    for r in batch.to_pylist():
        s = unicodedata.normalize('NFKC', r['transcription']).lower()
        ref = ''.join(c for c in s if unicodedata.category(c)[0] in 'LMN')
        uid = r['id']
        audio = r['audio']['bytes']
        digest = hashlib.sha256(audio).hexdigest()
        if not 32000 <= r['num_samples'] <= 224000 or not ref or uid in ids or ref in refs or digest in hashes:
            continue
        ids.add(uid)
        refs.add(ref)
        hashes.add(digest)
        path = f'{uid}.wav'
        (dest / path).write_bytes(audio)
        chosen.append(dict(path=path, reference=r['transcription'], sha=digest, n=r['num_samples']))
        if len(chosen) == 20:
            (dest / 'rows.json').write_text(json.dumps(chosen))
            sys.exit(0)
raise ValueError('Insufficient speech')
