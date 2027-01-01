"""Local diagnostic inference on verified PCM; invoked by asr-specialized.mjs."""
import hashlib
import json
import sys
import time
from pathlib import Path
import numpy as np
import torch
from transformers import WhisperForConditionalGeneration, WhisperFeatureExtractor, PreTrainedTokenizerFast

model_dir, manifest_path, output_path = map(Path, sys.argv[1:])
manifest = json.loads(manifest_path.read_text())
torch.set_num_threads(4)
torch.set_num_interop_threads(1)
model = WhisperForConditionalGeneration.from_pretrained(
    model_dir, local_files_only=True, attn_implementation="sdpa"
).eval()
fe = WhisperFeatureExtractor(**json.loads((model_dir / "processor_config.json").read_text())["feature_extractor"])
tok = PreTrainedTokenizerFast(tokenizer_file=str(model_dir / "tokenizer.json"))

@torch.inference_mode()
def transcribe(row):
    file = manifest_path.parent / row["file"]
    if file.parent != manifest_path.parent or not file.name.endswith(".f32"):
        raise ValueError("Invalid PCM file")
    data = file.read_bytes()
    if hashlib.sha256(data).hexdigest() != row["pcmSha256"]:
        raise ValueError("PCM hash mismatch")
    samples = np.frombuffer(data, dtype="<f4").copy()
    if not np.isfinite(samples).all() or len(samples) == 0 or len(samples) > 480000:
        raise ValueError("Invalid audio")
    start = time.monotonic()
    if row["vad"]["voice"]:
        inp = fe(samples, sampling_rate=16000, return_tensors="pt", return_attention_mask=True)
        ids = model.generate(
            inp.input_features, attention_mask=inp.attention_mask,
            language="mn", task="transcribe", num_beams=1, max_new_tokens=384,
            do_sample=False, use_cache=True, return_timestamps=False
        )[0].tolist()
        text = tok.decode(ids, skip_special_tokens=True).strip()
    else:
        # The decision is based solely on waveform VAD. A false negative is
        # still scored as an empty transcript, so no difficult row disappears.
        ids, text = [], ""
    print(row["condition"], row.get("index", row["file"]), row["vad"]["voice"], flush=True)
    return {**row, "output": text, "tokenIds": ids, "ms": round((time.monotonic()-start)*1000)}

result = {"conditions": {}, "controls": []}
for condition, rows in manifest["conditions"].items():
    result["conditions"][condition] = []
    for row in rows:
        result["conditions"][condition].append(transcribe(row))
        output_path.write_text(json.dumps(result, ensure_ascii=False))
for row in manifest["controls"]:
    result["controls"].append(transcribe(row))
output_path.write_text(json.dumps(result, ensure_ascii=False))
