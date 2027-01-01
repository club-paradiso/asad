"""Audit one exported native or browser lab report. No received-text timestamps are inferred."""
import json, sys, statistics, math
from pathlib import Path
from collections import Counter
from hashlib import sha256

def summary(report, folder):
    raw = (folder/"rows.json").read_bytes()
    pins = json.loads((Path(__file__).resolve().parents[3]/"benchmarks/audience/tinyasr-inputs.json").read_bytes())
    if sha256(raw).hexdigest()!=report["manifest"] or report["manifest"]!=pins[report["language"][:2]]["manifest"]:
        raise ValueError("unknown manifest")
    rows = json.loads(raw)
    variants = [False] if report.get("mode")=="base" else [False,True]
    n = report["planned"]//len(variants)
    if n<1 or n>len(rows) or report["planned"]!=n*len(variants):
        raise ValueError("invalid planned count")
    observed = report["trials"]
    def check(t,i):
        expected = rows[(i//len(variants))%len(rows)]
        low = len(variants)==2 and i%4 in (1,2)
        if t["sha"]!=expected["sha"] or t["low"]!=low or abs(t["seconds"]-expected["n"]/16000)>.001:
            raise ValueError("unexpected order or mismatch")
        if t["ok"] and (t["errors"]<0 or t["chars"]<=0 or (report["paced"] and not 0<=t["tailMS"]<math.inf)):
            raise ValueError("missing measures")
    for i,t in enumerate(observed):
        check(t,i)
    result = dict(platform=report["platform"],engine=report.get("mode","rust"),load=report["load"],
                  status=report["status"],planned=report["planned"],observed=len(observed),
                  comparable=len(observed)==report["planned"] and report["status"]=="finished" and not report.get("soak",False),
                  audience2s=None)
    for low in variants:
        trials = [t for t in observed if t["low"]==low]
        ok = [t for t in trials if t["ok"]]
        def pct(key):
            data=sorted(t[key] for t in ok if t.get(key) is not None)
            return {p: round(statistics.median(data) if p==50 else data[math.ceil(len(data)*p/100)-1],3)
                    for p in [50,90,95,99]} if data else None
        result["low" if low else "default"] = dict(
            ok=len(ok),attempted=len(trials),failed=len(trials)-len(ok),
            validCER=sum(t["errors"] for t in ok)/sum(t["chars"] for t in ok) if ok else None,
            rtf=pct("rtf"),finalize=pct("finishMS"),asrTail=pct("tailMS"),
            within2sASROnly=sum(t["tailMS"]<=2000 for t in ok) if report["paced"] else None,
            thermal=dict(Counter(t.get("thermal") for t in trials)))
    return result

if __name__=="__main__":
    data=summary(json.loads(Path(sys.argv[1]).read_bytes()), Path(sys.argv[2]))
    print(json.dumps(data,indent=2))
    if not data["comparable"]:
        sys.exit(1)
