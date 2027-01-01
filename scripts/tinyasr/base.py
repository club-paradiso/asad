"""Matched CPU baseline. Reuse the exact ASAD Base model and settings, explicitly setting language."""
import json, sys, time, hashlib
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "audience"))
import speech
import numpy as np
root = Path(sys.argv[1])
model = speech.load(sys.argv[2])
for lang in sys.argv[3:]:
    data = root / lang
    rows = json.loads((data / "rows.json").read_text())
    with (data / "base.jsonl").open("w") as output:
        for r in rows[:32]:
            b = (data / r["path"]).read_bytes()
            assert hashlib.sha256(b).hexdigest() == r["sha"]
            pos = b.index(b"data") + 4
            samples = np.frombuffer(b, dtype="<f4", offset=pos+4, count=r["n"])
            assert len(samples)==r["n"] and np.isfinite(samples).all() and np.max(np.abs(samples)) <= 1.001
            t = time.perf_counter()
            segs, _ = model.transcribe(samples,language=lang,beam_size=1,temperature=0,
                condition_on_previous_text=False,without_timestamps=True,vad_filter=False,max_new_tokens=96)
            text = "".join(seg.text for seg in segs).strip()
            print(json.dumps(dict(sha=r["sha"], ms=round((time.perf_counter()-t)*1000),text=text)),file=output,flush=True)
