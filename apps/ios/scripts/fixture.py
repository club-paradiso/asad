"""Simulator smoke fixture. Google FLEURS ko_kr validation id 1616, CC BY 4.0, WAV -> raw Float32."""
from pathlib import Path
import hashlib, json, subprocess, struct
import pyarrow.parquet as pq

app = Path(__file__).resolve().parents[1]
repo = app.parents[1]
pin = json.loads((repo/"src/audience/tinyasr/assets.json").read_text())
plan = json.loads((repo/"benchmarks/audience/tinyasr-plan.json").read_text())

def get(path, url, sha):
    path.parent.mkdir(exist_ok=True, parents=True)
    subprocess.run(["curl", "--retry", "3", "-fsSL", "--proto", "=https", url, "-o", str(path)], check=True)
    if hashlib.sha256(path.read_bytes()).hexdigest() != sha:
        raise ValueError(path.name)
    return path

for name in ["ko.tzf.gz", "silero_vad.onnx.gz"]:
    get(app/"Tests"/name, "https://huggingface.co/TelegramMessenger/TinyASR/resolve/"+pin["revision"]+"/models/"+name, pin["assets"][name]["sha256"])
path = get(app/".build/test.parquet", "https://huggingface.co/datasets/google/fleurs/resolve/"+plan["revision"]+"/ko_kr/validation/0000.parquet", plan["sha256"]["ko_kr-validation"])
wav = next(pq.ParquetFile(path).iter_batches(1)).to_pylist()[0]["audio"]["bytes"]
if hashlib.sha256(wav).hexdigest() != "4e661e3d857e1fc982cbdd3642de80e02704144183c50a4913d98f4652dddcc9":
    raise ValueError("fixture")
i = wav.index(b"data")+4
assert struct.unpack_from("<I",wav,i)[0] == 168960*4
(app/"Tests/speech.f32").write_bytes(wav[i+4:i+4+168960*4])
