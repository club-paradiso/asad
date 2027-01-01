"""Read-only trusted-LAN lab. No user uploads, directory listing, remote ASR or request logging."""
from pathlib import Path
from http.server import BaseHTTPRequestHandler, HTTPServer
import hashlib, gzip, ipaddress, json, secrets, sys

repo = Path(__file__).resolve().parents[3]
root = Path(sys.argv[1]).resolve()
host = sys.argv[2] if len(sys.argv)>2 else "127.0.0.1"
if not ipaddress.IPv4Address(host).is_private or host == "0.0.0.0":
    raise ValueError("Choose one local private IP")
key = "/"+secrets.token_urlsafe(24)+"/"
pin = json.loads((repo/"src/audience/tinyasr/assets.json").read_bytes())
manifest = json.loads((repo/"benchmarks/audience/tinyasr-inputs.json").read_bytes())["ko"]["manifest"]
def checked(path, sha):
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest()!=sha:
        raise ValueError("hash")
    return data
rows = json.loads(checked(root/"new-ko/rows.json", manifest))
public = repo/"apps/ios/Safari"
static = {"":(public/"index.html","text/html; charset=utf-8"),"lab.mjs":(public/"lab.mjs","text/javascript"),
          "engine.mjs":(repo/"public/tinyasr/engine.mjs","text/javascript")}
models = {"ko":"ko.tzf.gz","vad":"silero_vad.onnx.gz",**{k:k for k in pin["assets"] if k.endswith(".wasm")}}
base = None
if len(sys.argv)>3:
    sys.path.insert(0,str(repo/"scripts/audience"))
    import speech
    base = speech.load(sys.argv[3])

def read(path):
    if path in static:
        file, kind = static[path]
        return file.read_bytes(),kind
    if path=="manifest":
        return json.dumps(dict(rows=rows,manifest=manifest)).encode(),"application/json"
    if path in models:
        name = models[path]
        data = checked(root/name,pin["assets"][name]["sha256"])
        return (gzip.decompress(data) if name.endswith(".gz") else data),"application/octet-stream"
    index = path.removeprefix("base/")
    if not index.isdecimal() or len(index)>3 or int(index)>=len(rows):
        raise ValueError()
    r = rows[int(index)]
    b = checked(root/"new-ko"/r["path"],r["sha"])
    p = b.index(b"data")+8
    raw = b[p:p+4*r["n"]]
    if path.startswith("base/"):
        if base is None:
            raise ValueError()
        return speech.recognize(base,raw).encode(),"text/plain; charset=utf-8"
    return raw,"application/octet-stream"

class Lab(BaseHTTPRequestHandler):
    def log_message(self,*args):
        pass
    def do_GET(self):
        if self.headers.get("Host")!=host+":8734" or not self.path.startswith(key):
            return self.send_error(404)
        try:
            data, kind = read(self.path[len(key):])
        except Exception:
            return self.send_error(400)
        self.send_response(200)
        self.send_header("Content-Type",kind)
        self.send_header("Content-Length",str(len(data)))
        self.send_header("Cache-Control","no-store")
        self.send_header("Referrer-Policy","no-referrer")
        self.send_header("Content-Security-Policy","default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; frame-ancestors 'none'")
        self.end_headers()
        self.wfile.write(data)

with HTTPServer((host,8734),Lab) as server:
    print("http://"+host+":8734"+key,flush=True)
    server.serve_forever()
