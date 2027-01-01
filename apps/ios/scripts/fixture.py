"""Simulator smoke fixture. Google FLEURS ko_kr validation id 1616, CC BY 4.0, WAV -> raw Float32."""
from pathlib import Path
import hashlib, json, subprocess, struct, sys
import pyarrow.parquet as pq

app = Path(__file__).resolve().parents[1]
repo = app.parents[1]
pin = json.loads((repo/"src/audience/tinyasr/assets.json").read_text())
plan = json.loads((repo/"benchmarks/audience/tinyasr-plan.json").read_text())

def get(path, url, sha):
    path.parent.mkdir(exist_ok=True, parents=True)
    subprocess.run(["curl", "--retry", "3", "-fsSL", "--proto", "=https", url, "-o", str(path)], check=True)
    with path.open("rb") as stream:
        actual = hashlib.file_digest(stream, "sha256").hexdigest()
    if actual != sha:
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

# Same 10 public clips as the Linux smoke. Selection and hashes precede iOS inference.
if "--paired" in sys.argv:
    samples = json.loads((repo/"docs/ios/linux-smoke.json").read_bytes())["trials"]
    path = get(app/".build/train.parquet", "https://huggingface.co/datasets/google/fleurs/resolve/"+plan["revision"]+"/ko_kr/train/0000.parquet", plan["sha256"]["ko_kr-train"])
    wanted = {row["sha"]: row["index"] for row in samples}
    results = []
    for batch in pq.ParquetFile(path).iter_batches(32,columns=["audio","transcription","num_samples"]):
        for row in batch.to_pylist():
            data = row["audio"]["bytes"]
            sha = hashlib.sha256(data).hexdigest()
            if sha not in wanted:
                continue
            index = wanted.pop(sha)
            name = "smoke-"+str(index)+".wav"
            (app/"Tests"/name).write_bytes(data)
            results.append(dict(path=name,sha=sha,n=row["num_samples"],reference=row["transcription"],index=index))
        if not wanted:
            break
    if wanted or len(results)!=10:
        raise ValueError("incomplete paired set")
    (app/"Tests/smoke.json").write_text(json.dumps(sorted(results,key=lambda r:r["index"])))
