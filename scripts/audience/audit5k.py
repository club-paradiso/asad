"""Independent replay audit. Does not change selection or expose texts."""

import hashlib
import json
import re
import subprocess
import sys
import unicodedata
from collections import Counter
from pathlib import Path

root, old = map(Path, sys.argv[1:3])
locks = Path("benchmarks/audience")


def read_rows(folder, lock, key):
    data = (folder / key).read_bytes()
    assert hashlib.sha256(data).hexdigest() == lock[key + "_sha256"]
    rows = data.decode().splitlines()
    assert len(rows) == lock["n"]
    return rows


def normalized(line):
    return re.sub(r"[\W_]+", "", unicodedata.normalize("NFKC", line).casefold())


lock = json.loads((locks / "frozen5k.json").read_text())
prior = json.loads((locks / "freeze.json").read_text())
stats = {}
for key in ["src", "ref"]:
    current = list(map(normalized, read_rows(root, lock, key)))
    previous = set(map(normalized, read_rows(old, prior, key)))
    stats[key] = {
        "unique": len(set(current)),
        "previous_matches": len(set(current) & previous),
    }
    assert all(current)
    if key == "src":
        # Independently scan the tracked checkout, including dictionaries, test fixtures,
        # application data and public docs outside the initial freeze filter.
        files = subprocess.check_output(["git", "ls-files", "-z"]).decode().split("\0")
        prefix = min(6, min(map(len, current)))
        patterns = {}
        for i, s in enumerate(current):
            patterns.setdefault(s[:prefix], []).append((i, s))
        matches = set()
        for f in files:
            if not f:
                continue
            data = Path(f).read_bytes()
            if b"\x00" in data or not re.search(b"[\\xea-\\xed]", data):
                continue
            text = normalized(data.decode(errors="ignore"))
            for position in range(len(text)):
                for i, s in patterns.get(text[position : position + prefix], ()):
                    if text.startswith(s, position):
                        matches.add(i)
        stats[key]["repository_matches"] = len(matches)
index = read_rows(root, lock, "index")
stats["domains"] = dict(Counter(x.split("\t")[0] for x in index))
stats["sources"] = dict(Counter(x.split("\t")[2] for x in index))
assert len({tuple(x.split("\t")[2:]) for x in index}) == 5000
print(json.dumps(stats, indent=2))
