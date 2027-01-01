"""CPU qualification of pinned TinyASR sessions, using its official Rust C ABI. No network."""
import ctypes as c
import gzip
import hashlib
import json
from pathlib import Path
import sys
import time

root = Path(sys.argv[1]).resolve()
spec = json.loads((Path(__file__).resolve().parents[2] / "src/audience/tinyasr/assets.json").read_text())
lib = c.CDLL(str(root / "libtinyasr.so"))
P, N, S, I = c.c_void_p, c.c_size_t, c.c_char_p, c.c_uint32

def bind(name, ret, *args):
    f = getattr(lib, "tinyasr_" + name)
    f.argtypes, f.restype = args, ret
    return f

load = bind("load", P, S, N, S, N, S, N)
free = bind("free", None, P)
session = bind("session_new", P, P, S, P, I, c.c_int, S, N)
push = bind("session_push", S, P, P, N)
finish = bind("session_finish", S, P)
release = bind("session_free", None, P)

def asset(name):
    raw = (root / name).read_bytes()
    if hashlib.sha256(raw).hexdigest() != spec["assets"][name]["sha256"]:
        raise ValueError(name)
    return gzip.decompress(raw)

def transcribe(model, code, raw):
    err = c.create_string_buffer(512)
    s = session(model, code.encode(), None, 1, 0, err, 512)
    if not s:
        raise ValueError(err.value)
    words = []
    def collect(events):
        for e in json.loads(events):
            if e["type"] == "replace":
                words.clear()
            if e["type"] in ("replace", "commit"):
                words.extend(e["words"])
    try:
        pcm = c.create_string_buffer(raw)
        for pos in range(0, len(raw), 3200):
            collect(push(s, c.byref(pcm, pos), min(3200, len(raw)-pos)//4))
        collect(finish(s))
        return "".join(("" if w.get("join") else " ") + w["text"] for w in words).strip()
    finally:
        release(s)

vad = asset("silero_vad.onnx.gz")
for cohort in sys.argv[2:]:
    folder = root / cohort
    rows = json.loads((folder/"rows.json").read_text())
    language = "ko" if cohort == "extra" else cohort
    code, pack = next(v for k,v in spec["packs"].items() if k.startswith(language+"-"))
    weights = asset(pack)
    error = c.create_string_buffer(512)
    model = load(weights, len(weights), vad, len(vad), error, 512)
    if not model:
        raise ValueError(error.value)
    del weights
    with (folder/"native.jsonl").open("w") as out:
        for r in rows:
            b = (folder/r["path"]).read_bytes()
            assert hashlib.sha256(b).hexdigest() == r["sha"]
            i = b.index(b"data") + 4
            assert int.from_bytes(b[i:i+4],"little")==4*r["n"]
            raw = b[i+4:i+4+4*r["n"]]
            t = time.perf_counter()
            text = transcribe(model, code, raw)
            print(json.dumps(dict(sha=r["sha"], ms=round((time.perf_counter()-t)*1000),text=text)),file=out,flush=True)
    free(model)
