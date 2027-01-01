"""Stage public FLEURS + official TinyASR files outside the repository."""
import hashlib
import json
import subprocess
import sys
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor

root=Path(sys.argv[1]).resolve()
root.mkdir(parents=True,exist_ok=True)
spec=json.loads((Path(__file__).resolve().parents[2]/"src/audience/tinyasr/assets.json").read_text())
only=sys.argv[2] if len(sys.argv)>2 else None
if only:
    config=json.loads((Path(__file__).resolve().parents[2]/"benchmarks/audience/tinyasr-plan.json").read_text())["cohorts"][only][0]
    weight=next(v[1] for k,v in spec["packs"].items() if k.startswith(only+"-"))
jobs=[]
for name,record in spec["assets"].items():
    if only and name.endswith(".tzf.gz") and name!=weight: continue
    prefix=("https://raw.githubusercontent.com/dkaraush/tinyasr/"+spec["code"]+"/web/"
            if name.endswith(".wasm") else
            "https://huggingface.co/TelegramMessenger/TinyASR/resolve/"+spec["revision"]+"/models/")
    jobs.append((name,prefix+name,record["bytes"],record["sha256"]))
for name,size in [
    ("ko_kr-validation",170237617), ("ko_kr-test",291159866), ("ko_kr-train",1814793938),
    ("en_us-validation",236549523), ("ja_jp-validation",215814170),
    ("vi_vn-validation",274630187), ("cmn_hans_cn-validation",287985961),
]:
    if only and not name.startswith(config+"-"): continue
    url="https://huggingface.co/datasets/google/fleurs/resolve/refs%2Fconvert%2Fparquet/"+name.replace("-","/")+"/0000.parquet"
    jobs.append((name+".parquet",url,size,None))

def stage(job):
    name,url,size,pin=job
    path=root/name
    if not path.exists():
        part=root/(name+".download")
        subprocess.run(["curl","-fsSL","--retry","3","--max-time","1200","--proto","=https",
                        "--proto-redir","=https",url,"-o",str(part)],check=True)
        if part.stat().st_size!=size:
            raise ValueError(name)
        part.rename(path)
    if path.stat().st_size!=size or (pin and hashlib.sha256(path.read_bytes()).hexdigest()!=pin):
        raise ValueError(name)
    print("Ready",name,flush=True)

with ThreadPoolExecutor(4) as pool:
    list(pool.map(stage,jobs))
