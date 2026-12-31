"""Freeze the first 1000 unique parallel rows unseen in the repository. Keep text outside git."""

import hashlib
import json
import subprocess
import sys
from pathlib import Path

root = Path(sys.argv[1])


def load(lang, expected):
    b = (root / "flores200_dataset" / "devtest" / (lang + ".devtest")).read_bytes()
    assert hashlib.sha256(b).hexdigest() == expected
    return b.decode().splitlines()


ko = load("kor_Hang", "540972696230a56e888f1fbd04b7000135c436351f5e467f99ce67fdccd8df0f")
en = load("eng_Latn", "612e9fbe87997617c0fa8fa8929654a4f49b728d96738112c2b86ef6a1d78d88")
assert len(ko) == len(en) == 1012
files = (
    subprocess.check_output(["git", "ls-files", "src", "benchmarks", "scripts"]).decode().splitlines()
)
seen = set()
for f in files:
    p = Path(f)
    if p.is_file() and p.stat().st_size < 8000000:
        s = p.read_text(errors="ignore")
        for n, v in enumerate(ko):
            if v in s:
                seen.add(n)
indices = []
sources = set()
refs = set()
for n, (a, b) in enumerate(zip(ko, en)):
    if n in seen or a in sources or b in refs or not a or not b:
        continue
    sources.add(a)
    refs.add(b)
    indices.append(n)
    if len(indices) == 1000:
        break
assert len(indices) == 1000
manifest = {
    "dataset": "FLORES-200 devtest",
    "source": "kor_Hang",
    "target": "eng_Latn",
    "n": 1000,
    "excluded_1_based": [i + 1 for i in range(len(ko)) if i not in indices],
    "matches_in_repo": sorted(i + 1 for i in seen),
}
for name, rows in [("src", ko), ("ref", en)]:
    data = "".join(rows[i] + "\n" for i in indices).encode()
    (root / name).write_bytes(data)
    manifest[name + "_sha256"] = hashlib.sha256(data).hexdigest()
(root / "freeze.json").write_text(json.dumps(manifest, indent=2) + "\n")
print(manifest)
