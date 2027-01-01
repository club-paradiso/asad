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

## Follow-up: noise resilience and locale decoder A/B (2026-12-19 KST)

Local CPU inference with IPv4/IPv6 socket creation denied, verified existing public model assets and fixture hashes. The 8 development utterances and 16 held-out utterances were fixed by the order of the paired Mongolian conversion set. No test/reference text enters the audio filter or the beam decoder. The separate 24-clip release set shares three sentence IDs with the paired set, one with development. It is not wholly independent. All stress inputs are deterministic 10 dB SNR synthetic white noise or colored rumble/hum, not real recordings from a counter. The table uses mean CER and corpus WER; the existing absolute ceilings and regression tolerances are unchanged.

| Mongolian experiment | Clips | Baseline greedy CER / WER | Normal suppression + prefix beam CER / WER | Candidate status |
| --- | ---: | ---: | ---: | --- |
| Paired development, white noise | 8 | 23.92% / 75.78% | 21.35% / 67.70% | development only |
| Paired held-out, clean | 16 | not rerun | 18.05% / 62.57% | control fails |
| Paired held-out, white noise | 16 | not rerun | 26.47% / 73.05% | WER fails |
| Release fixture, clean | 24 | 15.73% / 60.05% | 15.68% / 60.28% | control fails |
| Release fixture, white noise | 24 | 23.93% / 74.94% | 23.43% / 74.00% | WER fails |
| Release fixture, colored noise | 24 | 21.02% / 70.45% | 20.20% / 67.85% | WER fails |

The normal setting was chosen on the eight development clips, then frozen. Every held-out/24-clip noise evaluation failed the 65% WER ceiling. Raw beam without denoising emitted text on three of the six non-speech controls. Normal suppression plus beam still emitted an "n" on 12 seconds of digital silence. Greedy decoded all six controls as empty in these runs. Do not activate the beam decoder or filter in the app. Candidate CI now independently checks all three pinned stress scopes, rejects missing/changed fixtures, incomplete metrics, invalid model pins, any nonempty silence/noise control, and the existing per-language quality ceilings; its locally reproduced exit status was 1 (expected failing quality). Diagnostic reports cannot qualify an app engine.

| Whisper locale A/B, 12 identical pinned clips each | Prior mean CER / corpus CER / WER | Candidate mean CER / corpus CER / WER | Worst CER prior → candidate |
| --- | --- | --- | --- |
| hi, 160 → 384 output tokens | 17.82% / 24.16% / 39.40% | 13.44% / 16.71% / 33.11% | 57.27% → 39.55% |
| zh, repetition penalty 1.1, no-repeat 4-gram | 9.14% / 6.27% / 8.19% | 8.90% / 6.27% / 10.34% | 82.35% → 76.47% |

Hindi no longer emits the replacement character in this run; its 12-clip candidate passes all thresholds and the previous baseline regression tolerances. Adopt the bounded 384-token candidate in the shared locale decoder so quality CI measures it, but do not add Hindi to the automatic routing allowlist until independently recorded audio and physical-device tests validate it. Mandarin passes the numerical candidate thresholds, but its corpus CER is unchanged and WER rises. Retain the prior Mandarin decoder and its blocked routing. Same-fixture A/B results are not independent generalization evidence. Mean per-clip CPU latency for Hindi was 35.35 s versus 23.78 s previously, measured during different concurrent workloads; this is not a controlled speed comparison or a device latency estimate. No model weights or paid services were introduced.

The browser local Whisper guard and existing remote HF guard now reject U+FFFD even if it appears alone, without invalidating an otherwise verified model or pretending the utterance succeeded. Numeric identifiers are preserved. The five previously qualified language routes remain unchanged.

Reproduction after staging public assets and dynamic INT8 model as above:

```sh
node --input-type=module -e 'import {samples} from "./scripts/asr-fleurs.mjs"; import {LANGUAGES} from "./scripts/whisper-turbo-quality.mjs"; await samples(LANGUAGES.find(p => p.code === "mn"), process.argv[1]+"/fleurs");' "$work"
for scope in paired-holdout all colored; do
  python scripts/run-asr-no-network.py node scripts/asr-noise-ab.mjs "$work" "$scope" normal beam
done
node scripts/asr-noise-gate.mjs "$work" "$work/stress-metrics.json"
# For a same-fixture unfiltered comparison use profile raw instead of normal.
# For zh/hi Turbo candidates, first stage their pinned Turbo model and fixtures.
python scripts/run-asr-no-network.py node scripts/asr-whisper-locale-ab.mjs "$work" hi hi-long
python scripts/run-asr-no-network.py node scripts/asr-whisper-locale-ab.mjs "$work" zh zh-repeat
```

Local verification: 27 Node quality/DSP regression tests passed, 2,128 Vitest tests passed (2 skipped) after the transcript guard; 47 targeted Vitest tests passed after the final Hindi decoder edit. Typecheck, lint, production build and isolated offline runtime asset verification passed. Full eight-language Turbo inference was not rerun with the new Hindi option; remote CI must run it. No physical iPhone/Safari/WebGPU or field-audio validation was performed in this follow-up. Keep the PR in draft; do not merge or deploy even if unit tests are green.

Additional 12-clip Hindi OmniASR diagnostic: constraining prefix-beam tokens to Devanagari/Latin letters, marks and identifiers (without transcript rewriting) lowered mean CER from greedy 25.90% to 16.55%, corpus CER from 22.43% to 16.24%, and WER from 42.05% to 36.42%. It removed the Arabic-script substitutions in the measured rows and nominally passed, but the worst row was exactly 80% CER and remained very poorly recognized. No selection change. Reproduce with `python scripts/run-asr-no-network.py node scripts/asr-noise-ab.mjs "$work" hi raw beam` after staging Hindi fixtures. This is not independent data, and no field accuracy, speed or compatibility claim follows from it.

## Further follow-up: separate evaluation cohorts and a specialized Mongolian model (2026-12-19 KST)

The new locked FLEURS validation cohorts add 24 mn, 12 zh and 12 hi recordings. Within each language, their sentence IDs, normalized references and WAV hashes are disjoint from the prior release (and mn paired) sets. They are not proven disjoint from model training; the FLEURS test split could not be staged. All claims below refer to actual local CPU runs with IPv4/IPv6 socket creation denied, not field or device estimates. Mean CER and corpus WER are distinct metrics.

| Actual experiment | n | Mean CER | Corpus CER | WER | Result |
| --- | ---: | ---: | ---: | ---: | --- |
| zh, shared no-repeat candidate, new validation cohort | 12 | 4.41% | 4.06% | 6.27% | numeric pass; worst 10.71% |
| hi, shared 384-token decoder, new validation cohort | 12 | 9.61% | 9.46% | 24.41% | numeric pass; worst 22.67% |
| mn, Whisper-small-mn-v3 source, white-noise development | 8 | 14.15% | — | 28.57% | numeric pass |
| mn, same source, white-noise paired holdout | 16 | 9.21% | 11.46% | 25.15% | numeric pass; worst 28.14%; raw controls fail |
| mn, same source + Silero VAD, new white-noise validation cohort | 24 | 13.66% | 15.43% | 34.83% | numeric and control pass; worst 34.55% |
| mn, local INT8 ONNX + VAD, white-noise development | 8 | 14.86% | 14.95% | 32.30% | numeric pass; worst 35.48% |

In contrast, 8 development clips at 10 dB white-noise SNR yielded 76.94% CER/96.27% WER with Moonshine-MN; RNNoise preprocessing of Omni yielded 27.43%/77.64%; Omni dynamic INT8 with normal suppression/greedy yielded 22.17%/68.94%, FP32 21.84%/68.32%; another Omni v2 Q4 candidate yielded 28.78%/83.85% without preprocessing. None clears the unchanged 65% WER ceiling. These are diagnostic comparisons, not product candidates. No thresholds or tests were removed.

The specialized model is [Blgn94/whisper-small-mn-v3](https://huggingface.co/Blgn94/whisper-small-mn-v3), Apache-2.0, revision and asset sizes/digests in `scripts/asr-specialized-models.json`. The model card discloses training on FLEURS and much poorer mic-test WER (author-reported 72.51% on ten clips); the training dataset listing returned HTTP 401. We cannot establish a training-disjoint sample or guarantee field accuracy. The source model hallucinated text on all six non-speech controls before VAD. An audio-only, fixed threshold Silero VAD (MIT; pinned 2.2 MB asset) accepted all 144 tested speech conditions (48 distinct prior clips × clean, white noise, colored noise) and rejected all six 1/4/12-second digital silence and white-noise controls. In the 24 additional noisy clips it accepted all speech and rejected all six controls again. A false negative is scored as an empty transcript; no samples are discarded.

Local ONNX export used Transformers 4.57.6, Optimum 2.1.0, optimum-onnx 0.1.0, PyTorch 2.9.1, opset 17, automatic-speech-recognition-with-past, CPU, and derived `preprocessor_config.json` from the source processor's feature extractor. The exporter completed with numerical tolerance warnings (encoder max 0.000696, decoder logits max 0.0000243, requested 0.00001). ORT 1.32 dynamic INT8 per-channel quantization of MatMul/Gemm (EnableSubgraph/MatMulConstBOnly) yielded 98,490,861-byte encoder and 316,483,549-byte merged decoder: 414,974,410 bytes total weights. Exact locally generated artifact pins are recorded separately in `asr-specialized-onnx-files.json`. The conversion recipe `asr-specialized-convert.py` rejects unexpected generated hashes rather than modifying the pin; the newly packaged recipe itself has only been syntax-checked. These weights are not published or downloadable by the product. Conversion success alone is not equivalence or production qualification.

The shared Mandarin decoder now uses the bounded repetition control on both release and new validation cohorts; the original five automatic routes are unchanged. The new CI jobs stage only public data/assets, perform inference with network denied, validate the new cohorts and emit failing reports; neither the native diagnostic source nor its converted browser artifact replaces the still-failing Turbo/Omni qualification. No new paid API or runtime backend is introduced.

Reproduce source diagnostic (after staging the same pinned paired and release assets):
```sh
node scripts/asr-independent.mjs "$work" mn zh hi
node scripts/asr-specialized.mjs "$work" prepare
python scripts/run-asr-no-network.py node scripts/asr-specialized.mjs "$work" independent noisy
# CI additionally runs both independent and held-out in clean, noisy and colored conditions.
python scripts/run-asr-no-network.py node scripts/asr-whisper-locale-ab.mjs "$work" zh shared independent
python scripts/run-asr-no-network.py node scripts/asr-whisper-locale-ab.mjs "$work" hi shared independent
```
The 31 quality/DSP/fixture regression tests and 36 targeted Vitest tests passed locally. Lint, typecheck, the production build in a copied worktree with actual local node_modules, and the version-matched offline runtime verification passed. The first build attempt on the scratch symlinked node_modules failed due to Turbopack root resolution; the copied worktree resolved it. The new remote CI jobs and field/iPhone/Safari/WebGPU tests are not verified. The PR must remain unmerged while any required qualification fails.

Actual converted model browser result: Linux Headless Chromium 158, dedicated worker, WASM 4 threads. After staging exact verified files over loopback, the browser context was set offline and all further network requests were denied. On the same new 24 white-noise clips, the INT8 model with VAD scored 15.15% mean CER, 16.27% corpus CER, 37.91% WER, worst CER 38.18%, no rejected speech transcripts. All six silence/noise-only controls returned empty with VAD false. Zero blocked network requests were observed. Load took 6.9 s and 232.62 s of speech took 167.97 s to process in this lab (not a controlled device latency measurement). The initial browser run exposed missing processor discovery when using an absolute HTTP local-model locator; using the same relative local /models/ locator as the application resolved it. This validates the diagnostic worker, not the app integration. Reproduce after preparing the native independent noisy manifest and locally generating the exact pinned ONNX files:

```sh
python scripts/run-asr-no-network.py python scripts/asr-specialized-convert.py "$work"
CHROMIUM_PATH=/path/to/chromium node scripts/asr-specialized-browser.mjs "$work" --all
```

The browser conversion recipe has not been repeated from scratch. Production integration requires distribution of the exact pinned ONNX weights, full clean/white/colored validation on the converted artifact, a training-disjoint and real-microphone corpus, target-device memory and latency verification, and a release routing/qualification decision. Previous candidate and Turbo qualification checks remain in place; do not merge on a diagnostic-only pass.
