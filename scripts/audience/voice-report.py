"""Summarise completed voice-ab runs, preserving unsuccessful trials and A/B pairing."""
from collections import Counter
import json
from math import ceil
from pathlib import Path
from statistics import median
import sys


def stats(values):
    a = sorted(values)
    if not a:
        return {"n": 0}
    return {"n": len(a), "p50": median(a), "p95": a[ceil(len(a)*.95)-1], "max": a[-1]}


def report(file):
    meta, *raw = [json.loads(line) for line in file.read_text().splitlines() if line.strip()]
    text = meta["asr"] == "text"
    rows = [r for r in raw if "i" in r]
    total = 12 if text else meta["reps"]
    assert len(rows) == total * 2
    assert set((r["i"], r["accelerated"]) for r in rows) == {
        (i, mode) for i in range(total) for mode in (True, False)
    }
    result = {"run": meta}
    key = "modelStartToDraftMs" if text else "readerMs"
    for fast in (False, True):
        sub = [r for r in rows if r["accelerated"] == fast]
        values = [r[key] for r in sub if key in r]
        stages = {s["kind"] for r in sub for s in r["steps"]}
        # Stage medians include attempts even if a later safety gate held the line.
        section = {"attempts": total, key: stats(values), "allCompletedStepsMs": {
            kind: stats([s["ms"] for r in sub for s in r["steps"]
                         if s["kind"] == kind and s.get("ms") is not None and not s.get("failed")])
            for kind in sorted(stages)
        }, "failedSteps": sum(bool(s.get("failed")) for r in sub for s in r["steps"])}
        if text:
            section.update(blocked=sum(r["blocked"] for r in sub), empty=sum(r["empty"] for r in sub))
        else:
            section.update(status=dict(Counter(r["status"] for r in sub)), within2s=sum(t<=2000 for t in values),
                           draftMs=stats([r["draftMs"] for r in sub if "draftMs" in r]))
        result["fast" if fast else "default"] = section
    savings, stable, same, faster = [], [], 0, 0
    for i in range(total):
        pair = [r for r in rows if r["i"] == i]
        a, b = sorted(pair, key=lambda r: r["accelerated"])
        if not text:
            assert a["clip"] == b["clip"]
        same += bool(pair[-1].get("sameNonEmpty" if text else "sameDraft"))
        if key in a and key in b:
            d = a[key] - b[key]
            savings.append(d)
            faster += d > 0
            if text or pair[-1]["sameSource"]:
                stable.append(d)
    result.update(pairedSavingsMs=stats(savings), fasterPairs=faster,
                  identicalSourceSavingsMs=stats(stable), equalNonemptyDrafts=same)
    return result


if __name__ == "__main__":
    print(json.dumps({p.stem: report(p) for p in map(Path, sys.argv[1:])}, indent=2))
