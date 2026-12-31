"""Optional host-computer Korean ASR. No model downloads, audio files or request logs."""

import hashlib
import hmac
import json
import os
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

os.environ["HF_HUB_OFFLINE"] = "1"
import numpy as np
from faster_whisper import WhisperModel

# Systran/faster-whisper-base @ ebe41f70d5b6dfa9166e2c581c45c9c0cfc57b66
PINS = {
    "config.json": "56a6d8110d311f19c8f0471e562832c7527f146b567275bfca59fcf7c184da9a",
    "model.bin": "d01c3014881c9c6f3133c182f3d2887eb6ca1c789a7538c5c007196857a0a6a9",
    "tokenizer.json": "fb7b63191e9bb045082c79fd742a3106a12c99513ab30df4a0d47fa6cb6fd0ab",
    "vocabulary.txt": "34ce3fe1c5041027b3f8d42912270993f986dbc4bb34cf27f951e34a1e453913",
}
MAX_BYTES = 14 * 16000 * 4


def load(directory):
    folder = Path(directory).resolve(strict=True)
    for name, digest in PINS.items():
        with (folder / name).open("rb") as f:
            if hashlib.file_digest(f, "sha256").hexdigest() != digest:
                raise ValueError(name)
    if (folder / "preprocessor_config.json").exists() or (
        folder / "vocabulary.json"
    ).exists():
        raise ValueError("Use only the pinned files")
    return WhisperModel(
        str(folder),
        device="cpu",
        compute_type="int8",
        cpu_threads=2,
        local_files_only=True,
    )


def recognize(model, raw):
    if not raw:
        return ""  # readiness probe
    samples = np.frombuffer(raw, dtype="<f4")
    if not np.isfinite(samples).all() or np.max(np.abs(samples)) > 1.001:
        raise ValueError()
    segments, _ = model.transcribe(
        samples,
        language="ko",
        beam_size=1,
        temperature=0,
        condition_on_previous_text=False,
        without_timestamps=True,
        vad_filter=False,
        max_new_tokens=96,
    )
    return "".join(seg.text for seg in segments).strip()


def serve(folder):
    token = os.environ["ASAD_FIELD_TOKEN"]
    if len(token) < 32:
        raise ValueError("Set a private ASAD_FIELD_TOKEN (32+ chars)")
    model = load(folder)

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def setup(self):
            super().setup()
            self.connection.settimeout(5)

        def do_POST(self):
            if (
                self.path != "/speech"
                or self.headers.get("Content-Type") != "application/octet-stream"
                or not hmac.compare_digest(
                    self.headers.get("Authorization", "").encode(),
                    b"Bearer " + token.encode(),
                )
            ):
                return self.send_error(403)
            try:
                size = int(self.headers["Content-Length"])
                if (
                    not 0 <= size <= MAX_BYTES
                    or size % 4
                    or self.headers.get("Transfer-Encoding")
                ):
                    raise ValueError()
                raw = self.rfile.read(size)
                if len(raw) != size:
                    raise ValueError()
                data = json.dumps({"text": recognize(model, raw)}).encode()
            except (
                ValueError,
                TypeError,
                RuntimeError,
                OverflowError,
                IndexError,
                TimeoutError,
            ):
                return self.send_error(400)
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

    with HTTPServer(("127.0.0.1", 18732), Handler) as server:
        print("Ready on loopback", flush=True)
        server.serve_forever()


if __name__ == "__main__":
    serve(sys.argv[1])
