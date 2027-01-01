"""Freeze evaluation cohorts before inference. Never place recordings in git."""
import hashlib
import json
import sys
import unicodedata
from pathlib import Path
import pyarrow.parquet as pq

root = Path(sys.argv[1])
cohorts = {
    "ko": ("ko_kr", "test", 160), "extra": ("ko_kr", "train", 340),
    "en": ("en_us", "validation", 20), "ja": ("ja_jp", "validation", 20),
    "zh": ("cmn_hans_cn", "validation", 20), "vi": ("vi_vn", "validation", 20),
}
def digest(data):
    return hashlib.sha256(data).hexdigest()

def rows(filename):
    for batch in pq.ParquetFile(root / filename).iter_batches(32, columns=["id","transcription","audio","num_samples"]):
        yield from batch.to_pylist()

def key(r):
    s = unicodedata.normalize("NFKC", r["transcription"]).lower()
    return r["id"], "".join(c for c in s if unicodedata.category(c)[0] in "LMN"), digest(r["audio"]["bytes"])

def freeze(name):
    config, split, count = cohorts[name]
    dest = root / name
    dest.mkdir(exist_ok=True)
    ids, refs, hashes = set(), set(), set()
    if config == "ko_kr":
        held = root / "ko_kr-validation.parquet"
        assert digest(held.read_bytes()) == "fe165251431a7376f43502f326f636cc9c8c51d0584b9a21b880e359f2d4893b"
        for row in rows(held.name):
            uid, ref, sha = key(row)
            ids.add(uid); refs.add(ref); hashes.add(sha)
    if name == "extra":
        for row in json.loads((root / "ko/rows.json").read_text()):
            ids.add(int(Path(row["path"]).stem)); refs.add(row["reference"]); hashes.add(row["sha"])
    samples = []
    for i, r in enumerate(rows(f"{config}-{split}.parquet")):
        if split == "validation" and i < 110:
            continue
        uid, ref, sha = key(r)
        if not ref or not 32000 <= r["num_samples"] <= 224000 or uid in ids or ref in refs or sha in hashes:
            continue
        ids.add(uid); refs.add(ref); hashes.add(sha)
        path = f"{uid}.wav"
        (dest / path).write_bytes(r["audio"]["bytes"])
        samples.append(dict(path=path, reference=ref, sha=sha, index=i, n=r["num_samples"]))
        if len(samples) == count:
            break
    assert len(samples) == count, (name, len(samples))
    data = json.dumps(samples).encode()
    (dest / "rows.json").write_bytes(data)
    print(name, len(samples), digest(data), flush=True)
    if name == "ko":
        # Unbiased by recognition output. Fix the first 12 short clips for the actual browser path.
        clips = [r for r in samples if r["n"] <= 128000][:12]
        assert len(clips)==12
        folder=root / "browser"
        folder.mkdir(exist_ok=True)
        for r in clips:
            (folder / r["path"]).write_bytes((dest / r["path"]).read_bytes())
        (folder / "rows.json").write_text(json.dumps(clips))

for cohort in sys.argv[2:] or cohorts:
    freeze(cohort)
