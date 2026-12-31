"""Keep FLEURS Korean validation audio external. Each utterance id once."""

import hashlib
import json
import sys
from pathlib import Path

import pyarrow.parquet as pq

parquet, folder = map(Path, sys.argv[1:3])
folder.mkdir(exist_ok=True)
records = []
seen = set()
for row in pq.read_table(parquet).to_pylist():
    if row["id"] in seen or row["num_samples"] > 16 * 14_000:
        continue
    if sum(r["group"] == row["gender"] for r in records) >= 12:
        continue
    seen.add(row["id"])
    name = str(row["id"]) + ".wav"
    raw = row["audio"]["bytes"]
    (folder / name).write_bytes(raw)
    records.append(
        dict(
            path=name,
            group=row["gender"],
            reference=row["transcription"],
            sha=hashlib.sha256(raw).hexdigest(),
        )
    )
    if len(records) == 24:
        break
assert len(records) == 24
data = json.dumps(records).encode()
(folder / "rows.json").write_bytes(data)
print(
    hashlib.sha256(parquet.read_bytes()).hexdigest(), hashlib.sha256(data).hexdigest()
)
