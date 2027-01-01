"""Independent short-utterance latency set. External FLEURS data, no transcripts stored."""
from pathlib import Path
import hashlib
import json
import sys

import pyarrow.parquet as pq

source, old, held, out = map(Path, sys.argv[1:])
def digest(data):
    return hashlib.sha256(data).hexdigest()


assert digest(source.read_bytes()) == "fe165251431a7376f43502f326f636cc9c8c51d0584b9a21b880e359f2d4893b"
ids, refs, hashes = set(), set(), set()
for folder, pin in [
    (old, "ef0d1aacf545b527dc4ad07379938182f184a993f6d630c1f4380d38a6aecf9b"),
    (held, "90155b11ef9c2acce19ef779610cb65c56edc4090831bf52977d81055a851651"),
]:
    data = (folder / "rows.json").read_bytes()
    assert digest(data) == pin
    for r in json.loads(data):
        ids.add(int(Path(r["path"]).stem))
        refs.add(r["reference"])
        hashes.add(r["sha"])

out.mkdir(exist_ok=False)
rows = []
for row in pq.read_table(source).to_pylist():
    uid, ref = row["id"], row["transcription"]
    raw = row["audio"]["bytes"]
    h = digest(raw)
    if uid in ids or ref in refs or h in hashes or not 32000 <= row["num_samples"] <= 128000:
        continue
    ids.add(uid)
    refs.add(ref)
    hashes.add(h)
    name = f"{uid}.wav"
    (out / name).write_bytes(raw)
    rows.append({"path": name, "sha": h})
    if len(rows) == 12:
        break
assert len(rows) >= 6
data = json.dumps(rows).encode()
(out / "rows.json").write_bytes(data)
print(len(rows), digest(data))
