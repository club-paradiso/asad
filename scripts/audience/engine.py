"""Local-only CPU engine. Never fetch weights or forward audio/text."""

import hashlib
import hmac
import json
import os
import sys
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import ctranslate2 as ct
import sentencepiece as sp


class Engine:
    def __init__(self, directory):
        folder = Path(directory)
        for key, digest in [
            ("config.json", "4244772990e30069563e3ddfb4ad6dc95bdfd2ac3de667ea8858c9b0a8433fa8"),
            (
                "shared_vocabulary.json",
                "7eb5d0ff184c6095c7c10f9911c0aea492250abd12854f9c3d787c64b1c6397e",
            ),
            ("model.bin", "d6703dd9f920ff896e45c3d97b490761bed5944937b90bbe6a7245f5652542d4"),
            (
                "sentencepiece.bpe.model",
                "d8f7c76ed2a5e0822be39f0a4f95a55eb19c78f4593ce609e2edbc2aea4d380a",
            ),
        ]:
            with (folder / key).open("rb") as f:
                if hashlib.file_digest(f, "sha256").hexdigest() != digest:
                    raise ValueError(key)
        self.encoder = sp.SentencePieceProcessor(model_file=str(folder / "sentencepiece.bpe.model"))
        self.model = ct.Translator(
            str(folder), device="cpu", compute_type="int8", intra_threads=1, inter_threads=1
        )
        self.langs = set(json.loads((folder / "shared_vocabulary.json").read_text()))

    def run(self, sentences, source="ko", target="en"):
        src, dst = f"__{source}__", f"__{target}__"
        if src not in self.langs or dst not in self.langs:
            raise ValueError("Unsupported language")
        batch = [[src, *self.encoder.encode(t, out_type=str), "</s>"] for t in sentences]
        if any(len(row) > 512 for row in batch):
            raise ValueError("Too long")
        parts = self.model.translate_batch(
            batch,
            target_prefix=[[dst] for _ in batch],
            beam_size=1,
            max_input_length=512,
            max_decoding_length=160,
        )
        return [self.encoder.decode(piece.hypotheses[0][1:]) for piece in parts]


def serve(engine):
    token = os.environ["ASAD_FIELD_TOKEN"]
    if len(token) < 32:
        raise ValueError("Set a private ASAD_FIELD_TOKEN (32+ chars)")

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_POST(self):
            if self.path != "/translate" or not hmac.compare_digest(
                self.headers.get("Authorization", ""), "Bearer " + token
            ):
                return self.send_error(403)
            try:
                size = int(self.headers["Content-Length"])
                if not 0 < size <= 8192:
                    raise ValueError()
                data = json.loads(self.rfile.read(size))
                value = data["text"]
                if not isinstance(value, str) or not 0 < len(value) <= 1200:
                    raise ValueError()
                result = engine.run([value], data["source"], data["target"])[0]
                raw = json.dumps({"result": result}).encode()
            except (ValueError, KeyError, TypeError, RuntimeError, OverflowError, IndexError):
                return self.send_error(400)
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

    print("Ready on loopback", flush=True)
    HTTPServer(("127.0.0.1", 18731), Handler).serve_forever()


if __name__ == "__main__":
    engine = Engine(sys.argv[1])
    if len(sys.argv) == 2:
        serve(engine)
    else:
        rows = Path(sys.argv[2]).read_text().splitlines()
        with open(sys.argv[3], "x") as out:
            for i in range(0, len(rows), 16):
                t = time.perf_counter()
                batch = engine.run(rows[i : i + 16])
                elapsed = round((time.perf_counter() - t) * 1000)
                for j, text in enumerate(batch):
                    print(json.dumps({"id": i + j, "text": text, "batch_ms": elapsed}), file=out)
                out.flush()
