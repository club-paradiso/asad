"""Corpus-level scores for frozen rows. Keep the references out of routing."""

import hashlib
import json
import re
import sys
from pathlib import Path

from sacrebleu.metrics import BLEU, CHRF

root = Path(sys.argv[1])
manifest = json.loads(Path("benchmarks/audience/freeze.json").read_text())
for key in ["src", "ref"]:
    assert hashlib.sha256((root / key).read_bytes()).hexdigest() == manifest[key + "_sha256"]
rows = json.loads((root / "routes.json").read_text())
ref = (root / "ref").read_text().splitlines()
src = (root / "src").read_text().splitlines()
assert [r["id"] for r in rows] == list(range(len(ref))) and len(rows) == len(src) == 1000
metrics = [BLEU(), CHRF(word_order=2)]
report = {}


def digits(s):
    # Exploratory, only compare identical source/reference ASCII digit runs.
    # Spelled numbers, conversions and semantic equivalence are not adjudicated.
    return sorted(re.findall(r"[0-9]+", re.sub(r"(?<=\d),(?=\d{3}\b)", "", s)))


subset = [i for i, s in enumerate(src) if digits(s) and digits(s) == digits(ref[i])]
for key in ["opus", "m2m", "checkedOpus", "checkedM2m", "hybrid"]:
    hyp = [r[key] for r in rows]
    report[key] = dict(
        nonempty=sum(bool(t) for t in hyp),
        **{m.__class__.__name__: round(m.corpus_score(hyp, [ref]).score, 3) for m in metrics},
        digit_subset={
            "total": len(subset),
            "nonempty": sum(bool(hyp[i]) for i in subset),
            "matching": sum(digits(hyp[i]) == digits(src[i]) for i in subset),
        },
        output_sha256=hashlib.sha256(("\n".join(hyp) + "\n").encode()).hexdigest(),
    )
report["signatures"] = [str(m.get_signature()) for m in metrics]
report["fallback_recovered"] = sum(1 for r in rows if not r["checkedOpus"] and r["hybrid"])
report["note"] = (
    "Blanks included. Automatic draft metrics do not measure human adequacy or comprehension. Digit subset is exploratory."
)
print(json.dumps(report, indent=2))
