"""Fetch only the two hash-pinned translation packs for offline replay."""
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import subprocess
import sys

root = Path(sys.argv[1]).resolve()
src = Path(__file__).resolve().parents[2] / "src"
models = [json.loads((src/"providers/offline/models.json").read_text())["translation"],
          json.loads((src/"features/earbud/en-ko.json").read_text())]

def fetch(job):
    model, file = job
    path = root / model["repo"] / model["revision"] / file["path"]
    path.resolve().relative_to(root)
    path.parent.mkdir(exist_ok=True,parents=True)
    if not path.exists():
        url = f"https://huggingface.co/{model['repo']}/resolve/{model['revision']}/{file['path']}"
        subprocess.run(["curl","-fsSL","--retry","3","--max-time","600","--proto","=https",
                        "--proto-redir","=https",url,"-o",str(path)],check=True)
    with path.open("rb") as stream:
        if hashlib.file_digest(stream,"sha256").hexdigest()!=file["sha256"]:
            raise ValueError(path.name)

with ThreadPoolExecutor(3) as pool:
    list(pool.map(fetch,[(m,f) for m in models for f in m["files"]]))
