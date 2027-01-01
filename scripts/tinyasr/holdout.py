"""After stage.py, freeze real speech outside Git. No model output used for selection."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import unicodedata
import pyarrow.parquet as pq

root = Path(sys.argv[1]).resolve()
plan = json.loads((Path(__file__).resolve().parents[2] / "benchmarks/audience/tinyasr-plan.json").read_text())
sha = lambda data: hashlib.sha256(data).hexdigest()


def rows(key):
    path = root / (key + ".parquet")
    if not path.exists():
        url = "https://huggingface.co/datasets/google/fleurs/resolve/" + plan["revision"] + "/" + key.replace("-", "/") + "/0000.parquet"
        subprocess.run(["curl", "-fsSL", "--retry", "3", "--proto", "=https", "--proto-redir", "=https",
                        url, "-o", str(path)], check=True)
    with path.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != plan["sha256"][key]:
            raise ValueError(key)
    for batch in pq.ParquetFile(path).iter_batches(24, columns=["id", "transcription", "audio", "num_samples"]):
        for r in batch.to_pylist():
            s = unicodedata.normalize("NFKC", r["transcription"]).lower()
            ref = "".join(c for c in s if unicodedata.category(c)[0] in "LMN")
            yield r, ref, sha(r["audio"]["bytes"])


def freeze(lang):
    config, split, count = plan["cohorts"][lang]
    dest = root / ("new-" + lang)
    dest.mkdir(exist_ok=True)
    ids, refs, hashes = set(), set(), set()
    for row, ref, digest in rows(config + "-validation"):
        ids.add(row["id"])
        refs.add(ref)
        hashes.add(digest)
    if lang == "ko":
        for old, expected in [("ko", "f64cc0945de6b31ec2d9fb60280fe3695f0588b81298b23aa7f66c40fa182318"),
                              ("extra", "f6874e8480c8c09d6acedd9683fd6a643d76d0cf288e197c9aa2c9b24695abf0")]:
            data = (root / old / "rows.json").read_bytes()
            if sha(data) != expected:
                raise ValueError(old)
            for r in json.loads(data):
                ids.add(int(Path(r["path"]).stem))
                refs.add(r["reference"])
                hashes.add(r["sha"])
    chosen = []
    duplicates = [0, 0, 0]
    for i, (r, ref, digest) in enumerate(rows(config + "-" + split)):
        uid = r["id"]
        matches = [uid in ids, ref in refs, digest in hashes]
        duplicates = [a + int(b) for a, b in zip(duplicates, matches)]
        if any(matches) or not ref or not 32000 <= r["num_samples"] <= 224000:
            continue
        ids.add(uid)
        refs.add(ref)
        hashes.add(digest)
        path = f"{uid}.wav"
        (dest / path).write_bytes(r["audio"]["bytes"])
        chosen.append(dict(path=path, reference=r["transcription"], sha=digest, index=i, n=r["num_samples"]))
        if len(chosen) == count:
            break
    if len(chosen) != count:
        raise ValueError((lang, len(chosen)))
    data = json.dumps(chosen).encode()
    pinned = json.loads((Path(__file__).resolve().parents[2] / "benchmarks/audience/tinyasr-inputs.json").read_text())[lang]
    if sha(data) != pinned["manifest"] or (lang == "ko" and sha(json.dumps(chosen[:100]).encode()) != pinned["browser100"]):
        raise ValueError("Holdout changed")
    (dest / "rows.json").write_bytes(data)
    print(json.dumps(dict(lang=lang, n=count, manifest=sha(data), duplicateIdTextHash=duplicates,
                          browser100=sha(json.dumps(chosen[:100]).encode()) if lang == "ko" else None)), flush=True)


for language in sys.argv[2:] or plan["cohorts"]:
    freeze(language)
