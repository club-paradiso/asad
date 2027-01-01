"""Randomize blinded translations for independent adjudication. No network calls."""

import csv
import hashlib
import json
import random
import sys
from pathlib import Path

mode, directory = sys.argv[1:3]
root = Path(directory)
keyfile = root / "private-key.json"
columns = ["case", "korean", "reference", "candidate", "meaning_ok", "critical_error"]
if mode == "blind":
    manifest = json.loads(
        (
            Path("benchmarks/audience")
            / ("frozen5k.json" if "--5k" in sys.argv else "freeze.json")
        ).read_text()
    )
    for item in ["src", "ref"]:
        assert (
            hashlib.sha256((root / item).read_bytes()).hexdigest()
            == manifest[item + "_sha256"]
        )
    k, r = [(root / f).read_text().splitlines() for f in ("src", "ref")]
    rows = json.loads((root / "routes.json").read_text())
    assert [row["id"] for row in rows] == list(range(manifest["n"]))
    systems = ["opus", "m2m", "hybrid"]
    entries = [(i, s) for i in range(len(rows)) for s in systems]
    random.Random(17122026).shuffle(entries)
    key = {}
    with (root / "blind.csv").open("x", encoding="utf-8-sig", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(columns)
        for case, (i, s) in enumerate(entries, 1):
            key[str(case)] = [s, i]

            def cell(text):
                return (
                    "'" + text
                    if text.lstrip().startswith(("=", "+", "-", "@"))
                    else text
                )

            writer.writerow([case, cell(k[i]), cell(r[i]), cell(rows[i][s]), "", ""])
    keyfile.write_text(json.dumps(key))
    print(len(key), "blinded candidates")
elif mode == "score":
    key = json.loads(keyfile.read_text())

    def read(name):
        with (root / name).open(encoding="utf-8-sig", newline="") as stream:
            rows = list(csv.DictReader(stream))
        data = {row["case"]: row for row in rows}
        if len(data) != len(rows) or data.keys() != key.keys():
            raise ValueError("Missing or duplicate case")
        return data

    original = read("blind.csv")
    reviews = [read(f) for f in ("review-a.csv", "review-b.csv")]
    result = {}
    for case, (system, _) in key.items():
        group = result.setdefault(
            system, {"n": 0, "both_ok": 0, "any_critical_error": 0, "disagreements": 0}
        )
        scores = []
        for review in reviews:
            row = review[case]
            if any(row[col] != original[case][col] for col in columns[:4]):
                raise ValueError("Modified input")
            pair = (row["meaning_ok"], row["critical_error"])
            if pair not in [("1", "0"), ("0", "0"), ("0", "1")] or (
                not row["candidate"] and pair[0] == "1"
            ):
                raise ValueError("Missing or invalid rating at " + case)
            scores.append(pair)
        group["n"] += 1
        group["both_ok"] += int(all(a == "1" for a, b in scores))
        group["any_critical_error"] += int(any(b == "1" for a, b in scores))
        group["disagreements"] += int(scores[0] != scores[1])
    print(json.dumps(result, indent=2))
else:
    raise ValueError("Use blind or score")
