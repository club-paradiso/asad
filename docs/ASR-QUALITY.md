# Offline ASR evaluation and release checks

The application keeps the existing optional, hash-checked Whisper installation. A user must prepare it while online. Counter only restores an existing cache. An unavailable model, a failed local attempt and a session that has explicitly allowed remote recognition are separate cases. A local attempt never retries over the network. Explicitly selected Live Korean Tiny remains available. Its 12-clip CER was 20.70%, above the provisional 15% ceiling for automatic use. The lab OmniASR model is intentionally absent from the application download list. No model, raw audio or credential belongs in a patch.

## Reproduce the checks

Use the repository lockfile and a Linux machine with libseccomp, Node 22 or 24, and Python 3.12. The commands below use a fresh, private working directory. Public asset preparation needs internet. The inference commands deny creation of IPv4/IPv6 sockets. A failed language, missing evidence or incomplete run returns a nonzero status. Inspect the saved report even on failure.

```sh
npm ci
npm run lint
npm run typecheck
npm test
node --test scripts/whisper*.test.mjs scripts/asr-gate.test.mjs
work=$(mktemp -d)
node scripts/bench-whisper-turbo.mjs "$work" "$work/turbo.json" --prepare-only
ASR_LOCAL_FIXTURES=1 python3 scripts/run-asr-no-network.py node scripts/bench-whisper-turbo.mjs "$work" "$work/turbo.json"
node scripts/asr-report.mjs "$work/turbo.json" "$work/turbo-metrics.json" scripts/asr-turbo-baseline.json
```

The raw report contains per-clip outputs. Compare the unrounded metrics. The CI job must surface a failing language even if it is disabled in the product. CPU timing cannot predict performance on a WebGPU device. For new models or decoders, review the new scores, language tags, decoder settings, hashes and evidence before editing the baseline and the allowlist in src/providers/offline/asr-qualification.json. No benchmark writes either file. The application rejects unqualified locales, including zh-TW when only zh-CN has evidence.

## Candidate conversion and evaluation

Use a separate Python environment. Allow sufficient disk for the 1.3 GB original and each requested conversion. Weights are converted locally. The quantizer checks the input and ONNX graph. The evaluator checks the output against scripts/asr-weights.json and validates the vocabulary.

```sh
python3 -m venv "$work/venv"
. "$work/venv/bin/activate"
python -m pip install onnx==1.24.0 numpy==2.5.5 onnxruntime==1.32.0
node scripts/asr-prepare-omni.mjs "$work"
node scripts/bench-whisper-mn-ab.mjs "$work" --prepare
node scripts/bench-whisper-mn-ab.mjs "$work" --prepare-24
python scripts/run-asr-no-network.py python scripts/asr-quantize.py "$work" dynamic
python scripts/run-asr-no-network.py node scripts/asr-compare.mjs "$work" dynamic paired
node scripts/asr-report.mjs "$work/dynamic-paired.json" "$work/mn-metrics.json" scripts/asr-mn-baseline.json
python scripts/run-asr-no-network.py node scripts/asr-compare.mjs "$work" dynamic all
python scripts/run-asr-no-network.py node scripts/asr-compare.mjs "$work" dynamic stress
CHROMIUM_PATH=/usr/bin/chromium ORT_THREADS=4 node scripts/asr-browser.mjs "$work" dynamic wasm --all > "$work/worker.json"
```

The browser harness uses loopback only to stage assets. It disables networking before sending PCM to its dedicated worker. The worker verifies the model and vocabulary, decodes logits and releases the session. Four threads require the lab server's cross-origin isolation headers. Use ORT_THREADS=1 to test without those headers. WebGPU requires a compatible adapter. This harness does not certify the shipped app or any phone.

The CLI also accepts q8, q4, fp16 and mixed after converting that variant, or fp32 without conversion. Q8 and FP16 are weight-only. Mixed uses INT4 for encoder feed-forward layers and Q8 elsewhere. Dynamic uses per-output-channel INT8 weights with dynamically quantized uint8 activations at matrix products and Q8 convolution weights. Stress adds deterministic white noise to paired clips at 10 dB SNR and checks six non-speech controls. Source hashes identify the original clean audio. One cannot use stress or pilot reports as a release baseline.

For exploratory coverage, stage the three-row pilot with `node scripts/asr-fleurs.mjs "$work/pilot" pilot`. Where the rows endpoint refuses large splits, install pyarrow and run `node scripts/asr-pilot-parquet.mjs "$work/pilot"` for the five listed public validation exports. Then run `python scripts/run-asr-no-network.py node scripts/asr-compare.mjs "$work" dynamic pilot`. Pilots always exit nonzero and confer no release status.

## Scoring and limitations

* Google FLEURS validation, https://huggingface.co/datasets/google/fleurs, CC BY 4.0. Audio, reference, row and order are bound by SHA-256 for both formal sets. The eight-language set uses blocks 10, 50, 90 with 24 Mongolian examples and 12 each for seven other languages. The separate 24-clip conversion set uses blocks 150, 200, 250, excluding the six earlier diagnostic references. The two 24-clip sets share three sentence IDs. Do not pool them as independent examples.
* Normalize with Unicode NFKC and lower case. Keep letters, marks and digits. Mean CER averages sentence error ratios. Corpus CER sums edits and divides by total reference characters. WER uses word segmentation in Intl.Segmenter, removing artificial spaces between Han characters in both texts. Node/ICU versions can affect segmentation. A score may exceed 100% due to insertions. No failed turn is dropped.
* Provisional mean and corpus CER ceilings are 15% for ko, en, zh, ru, 20% for vi, id, hi and 30% for mn. Corresponding WER ceilings are 45%, 50% and 65%. Worst utterance CER must be at most 80%. Reject empty or looping output, detected script mismatches, unknown tokens, missing or duplicate evidence and failed model checks. Regression tolerances are +2 percentage points for either CER and +5 points for WER against reviewed data. These are engineering cutoffs, with no claim of field adequacy.
* Counter and Live must retain typed input or recovery when a local model cannot be used. Remote consent in this patch is scoped to Counter recognition. Review other product surfaces separately. The memory cutoff of 2 GiB uses an optional browser hint. Missing device information does not prove adequate memory.
* The 50 fictional examples in benchmarks/asr/mn-field.tsv are text tests only. Review the translations with native speakers before recording. Obtain consent, split by speaker, exclude personal data, and measure critical value errors, latency, offline reload and memory on physical target devices before authorizing any new speech engine.

## Local measurements (2026-12-19 KST, draft review)

All voice clips below are public research fixtures. No user recordings, paid inference, new API credentials or deployment. The Turbo CPU run completed 108 of 108 clips with all model and fixture pins verified. The reviewed baseline records the full run, including failing languages. CI must fail until all eight language gates pass. Do not silently replace the reviewed data with a later run's scores.

| Locale | Turbo CPU mean CER | OmniASR dynamic INT8 mean CER | Turbo auto-selection |
| --- | ---: | ---: | --- |
| ko | 2.65% | 8.41% | candidate |
| en | 1.03% | 4.37% | candidate |
| zh | 9.14% | 13.38% | blocked |
| ru | 1.94% | 4.78% | candidate |
| mn | 43.51% | 15.73% | blocked |
| vi | 5.10% | 11.60% | candidate |
| id | 3.60% | 6.24% | candidate |
| hi | 17.82% | 25.90% | blocked |

Turbo passed five of the eight language gates. Mandarin failed the worst-utterance limit (82.35% versus 80%); Mongolian failed both CER ceilings and WER (93.85% versus 65%); Hindi failed corpus CER (24.16% versus 20%) and emitted an unknown/replacement character. No thresholds were relaxed.

OmniASR dynamic passed seven of eight provisional language gates on 108 clips. Hindi failed (25.90% mean CER and two Arabic-script transcripts). The model is an experimental candidate, never selected by the product. On the separate 24-clip Mongolian sample it scored 16.74% mean CER, 18.35% corpus CER, 60.40% WER versus FP32 16.66%, 18.24%, 58.99%. The dynamic file is 328,193,802 bytes versus FP32 1,302,396,166 bytes (74.8% smaller). The original PR's 78.1% is based on different samples. The new results cannot be treated as a paired percentage improvement over that number.

Chromium 158, Linux lab, WASM four threads, real worker, 24 clips, 16.65% mean CER, zero blocked network requests during the offline run. The worker processed 274.5 s of speech in 193.1 s (one slower-than-real-time clip). Concurrent workloads preclude a controlled latency comparison. WebGPU adapter unavailable here; iPhone/Safari and physical target devices untested. The 10 dB synthetic noise test scored 25.96% CER and 75.56% WER, failing the word-error ceiling. All six silence/noise-only controls returned empty text. Real counter speech and native-speaker review remain outstanding.

The release remains blocked. Resolve the failed language gates and review noisy speech, native-speaker field utterances and actual-device behavior before merger or activation. The model's public source and ONNX conversion are linked in scripts/whisper-mn-experimental-models.json; honor the applicable Apache-2.0 conditions.

The follow-up browser E2E confirms that rejecting the remote voice consent prompt leaves recognition and credential requests untouched, including during counter setup. Accepting consent preserves the editable transcript workflow. All 52 local Chromium checks passed twice. The initial remote E2E did not account for the new prompt; the regression test now exercises both decisions.
