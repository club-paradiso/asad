# Public listening at /listen

On the public Vercel deployment, the existing free-only OpenRouter policy enables a separate short-conversation interface. Check `/api/earbud/status` → `publicTranslation.available` for configuration. This flag does not guarantee provider uptime or quota. The older private Gemini, Index and ensemble flags below remain independent.

- Pair the earphones in system settings. Pick a source and Korean or English output. For mic input, consent and start the recognizer, then tap **이어폰 소리 확인**. Speech during this check is discarded by the app. The browser vendor can still process mic audio. The check uses the same voice settings and play-and-record mode as the translation. Only tap **이어폰에서 들렸어요 · 통역 시작** if the test was heard in the earphones. Choose captions for silent output. The unconfirmed mic stops after one minute.
- Verify on an iPhone with AirPods in Safari. After selecting the output in Control Center, start the mic, test, then speak a new sentence. Check the original, translated caption, actual destination of the spoken reply, and a second turn. Repeat with reversed languages. A browser devicechange event after the test begins stops the session. iOS may change the route without a browser event. The page cannot select or certify the physical output. Stop manually before removing AirPods. Browser mocks cannot establish Bluetooth routing.
- Obtain permission from the speaker. Browser speech recognition may transmit microphone audio to the browser vendor. Without a pack, ASAD matches fixed phrases, then tries an installed browser translator (two-second support check). English ↔ Korean uses ASAD server inference if needed. Other language pairs may send a single utterance to OpenRouter and its upstream with data collection denied and are subject to the provider’s free quota. A device voice may use system services. No session transcript is saved. Avoid personal, sensitive and official case data.
- Only final speech results are submitted automatically. If the browser never finalizes an utterance, switch to typing and check the draft. Stopping or hiding the page ends capture and clears results. Active devices, voice languages, routing and simultaneous input/output require actual hardware verification.
- The server enforces session, origin, body, rate and language checks. No paid recovery provider is enabled. A quota or failure is displayed instead of reading the original aloud. Numbers and negations still require human review.

### iPhone built-in input and AirPods output

On iPhone, connect AirPods and open the mic after consent. In Control Center, use the browser control at the top, then Input → iPhone Microphone if offered. Choose AirPods as the playback destination. [Apple input instructions](https://support.apple.com/ko-kr/guide/iphone/iph8dc8a5c3c/ios). Safari chooses the input for Web Speech. The page cannot force an audio track or know which microphone it used.

Before playing the test, ask the other speaker to say a short sentence near the phone. The input indicator comes from the same recognition instance used for translation. It indicates speech recognition only. The test never displays or submits those words to translation. A device change while checking on iPhone resets both checks. If the page is hidden, microphone capture stops and must be restarted manually. After confirmation a reported device change ends the session. If an output switch is not reported, the browser may still play through the phone speaker. Stop before disconnecting.

### No-install English ↔ Korean

The sound check can warm the selected server model without sending a transcript. The first request per server instance fetches the immutable OPUS-MT files from Hugging Face, checks SHA-256 and size, and loads the local CPU graph. Only model files are requested from the registry. The server removes temporary files after loading and shares the model across requests. Incoming utterances and translations are never cached by this path. Model or validation failures never forward a turn to OpenRouter. The public configuration guard, session checks, request limits and hosting resource limits remain in force. The first sentence may take longer on a cold instance.

Test with a fresh profile, no browser Translator and no installed pack. Select the default pair and verify that a novel sentence reports **ASAD 서버 번역**, then change direction and repeat. Check there are no model downloads in the browser. Run the local synthetic tests below without real cloud keys.

### Optional device translation packs

On supported browsers, open **인터넷 없이 번역하려면 (선택)** and select **기기 번역팩 설치** before starting. Each direction is optional. Wi-Fi and sufficient available memory are recommended. First-use estimates include the shared ASAD runtime. Files come directly from Hugging Face at fixed revisions. Only complete, size- and SHA-256-verified assets are published to browser storage. A sample translation checks the vocabulary before the pack is enabled. Cancel or retry an interrupted download. The browser may evict unused data.

| Direction | First use | Model |
| --- | --- | --- |
| English to Korean | ~313 MB | [bjkang12104/opus-mt-en-ko](https://huggingface.co/bjkang12104/opus-mt-en-ko/tree/490ec7f05f217827b0eea2678104f4b0f19d1139) with separate English source.spm and Korean decoder vocabulary |
| Korean to English | ~151 MB | [Xenova/opus-mt-ko-en](https://huggingface.co/Xenova/opus-mt-ko-en/tree/d9fa1ac6008242100fecb4fff9b0a5917a1be81f) shared with Live |

Once **✓ 이 기기에서 번역 중** appears, fixed phrases and device inference are the only translation paths. A failure never forwards that turn to a server. On the public deployment, let the service worker finish installing online. Offline, reopen the home page in the same browser and select **글로 번역하기**. Choose from 30 prepared English/Korean sentences in either direction or type new sentences with an installed pack. The offline session remains local after reconnecting until you stop it. Offline speech recognition and earphone playback are disabled here. Browser storage eviction requires another online visit and possibly another download.

Run `node scripts/e2e-listen-offline.mjs http://localhost:3000` against the production build with public listening enabled to exercise both real models. Add `--phrases-only` to skip model downloads.
Deleting the selected pack also removes that direction from shared browser storage. Do not rely on machine translations for consequential decisions.

To check a real installation, install each direction in turn, verify the ready label, translate a new sentence such as “Where can I buy a bus ticket?” or “오늘은 바다를 보러 가고 싶어요.” and check there are no requests to `/api/earbud/translate`. Reload to check restoration, then remove the selected pack.

- Local browser regression after `npm run build`, using a fake key and intercepted speech and translation responses

```sh
VERCEL=1 LLM_ROUTING_MODE=reliable LLM_PROVIDER=openrouter OPENROUTER_API_KEY=mock_key_for_tests_only OPENROUTER_PRIMARY_MODEL=nex-agi/nex-n2.5-mini:free OPENROUTER_DATA_COLLECTION=deny npm start
# In another shell
node scripts/e2e-earbud-public.mjs http://localhost:3000
```

## Historical private preview notes

# Earbud Mode — Phase 1 MVP

Route: `/listen` (home page links to it)

## Scope shipped

- Listen to **one selected source language** and produce **Korean** translations.
- Reuse the existing Live Interpretation STT providers, session engine, LLM translator, and language registry.
- Read **committed**, non-provisional, sufficiently confident translations using browser `speechSynthesis`, with `ko-KR` locale.
- Do not voice anticipation, unsettled/current translations, low-confidence chunks, or retrospective correction chunks.
- Deduplicate by chunk ID to prevent a committed chunk being read twice after rerenders.
- Drop stale audio waiting behind three queued sentences; show a visible warning.
- Explicit test sound, output-confirmation checkbox, synthetic/non-identifying-data checkbox, optional mic input selector for raw audio providers, and live transcript/translation.
- Reuse the Live cloud privacy consent gate. An acknowledgement is separate from the next physical Start tap so iOS Safari can use its microphone user activation.
- Honor access-key-gated deployments; reject demo-only or no-real-LLM configurations for this mode.
- Do not store a session transcript from the new surface.

## How to test without personal data

1. Run `npm install && npm run dev`; open `/listen` using HTTPS or localhost.
2. Configure a working STT provider (e.g. Deepgram) **and a real translation model**. The UI refuses to treat rule-based local assistance as a real translation.
3. Connect one AirPods Pro 2 earbud. Select a source language and tap **음성 테스트**. Confirm that Korean is audible **in that earbud**, not from the iPhone speaker.
4. Check both required acknowledgements, review any cloud-provider disclosure, and tap **통역 시작** on a separate user gesture.
5. Speak *fictional* statements from a second speaker. Confirm STT source text and settled Korean translation. Listen for one utterance per committed chunk.
6. Toggle TTS off; verify that live transcription continues and no old voice backlog plays after turning TTS back on.
7. End the session and verify that the microphone and output stop.
8. Run `npm run typecheck && npm test && npm run build` before merge.

## iPhone 15 + AirPods Pro 2 limitations (not verified)

- Apple's built-in AirPods live translation still cannot run on a standard iPhone 15 / 15 Plus. This mode performs its **own** interpretation.
- On iOS Safari, speech synthesis uses the **system-selected output**. The web app cannot guarantee left or right AirPod, force Bluetooth routing, or assert that audio was actually heard.
- `getUserMedia` may receive AirPods microphone input when Bluetooth is active. The web app **cannot guarantee** independent iPhone microphone capture and Bluetooth earbud playback. Input device enumeration and selection depend on iOS/permissions.
- Browser audio may be blocked or suspended in the background and with a locked screen. Leave the page open and awake.
- Safari may require an explicit user gesture to unlock speech output. Use the test button first.
- Browser speech recognition may be sent to the browser vendor's cloud even when ASAD STT is configured as `webspeech`.
- Browser TTS Korean voice quality and launch latency vary by iOS version and selected voice.
- STT accuracy, translation accuracy, end-to-end speech latency, and full-duplex feedback/echo remain **unmeasured**. No performance SLA or official public-service readiness is asserted.

## Release gates

- [ ] CI typecheck, lint, unit tests and build complete.
- [ ] iPhone 15 / 15 Plus + one AirPods Pro 2: actual Korean voice output verified.
- [ ] Bluetooth output and *iPhone-built-in* mic simultaneously verified. If unsupported, provide an honest alternative input setup.
- [ ] Safari permissions, external calls and tab-lock interruptions observed in person.
- [ ] Test 10+ fictional utterances for duplicate/skipped audio and delayed playback.
- [ ] Evaluate iOS output quality for 2+ languages and noisy-room STT on non-sensitive test recordings.
- [ ] Institutional authorization, security assessment and data protection controls completed **before any real case data** is processed.

## Important privacy boundary

Do **not** use this MVP on real immigration-counter visitors or process identifiable immigration, visa, enforcement or refugee statements. This is an experimental aid, not an authorized agency translation platform. For future public-service use, redesign access controls, sensitive-case provider routing, consent, data retention, logging, audit, and legal/procedural terminology verification.

## Future work

- Streaming Korean TTS with cancellable output and measurable per-chunk latency.
- iOS native proof-of-concept if dual routing or background audio proves impossible in Safari/PWA.
- Guard against feedback loops through voice activity detection and acoustic echo cancellation tests.
- Explicitly validated multilingual STT matrix, accuracy/latency benchmark, jurisdiction-specific terminology, access policies.

---

## Phase 2: audio routing, output quality, and free-model strategy (2026-10-19)

The original browser-only speech synthesis did **not** check whether an iPhone was
actually outputting to AirPods. Merely calling `speechSynthesis.speak()` is no
proof of audible sound. iOS WebKit can also change Bluetooth output on
`getUserMedia` activation, or stall browser speech recognition during TTS.

### New diagnostic sequence

1. Open the new PR **preview**, connect a single AirPods Pro 2, and select
   the AirPods in iOS Control Center output selection.
2. Press **출력 경로 테스트**. This plays a locally generated 200ms WAV tone from
   an HTML audio element: **no microphone, no TTS model, no paid API**.
3. Press **한국어 음성 테스트**. This tests browser `speechSynthesis`
   separately; a callback indicating "started"/"ended" is **not** proof sound
   reached an earbud.
4. If the tone is audible but the speech is silent, the failure is more likely
   browser TTS rather than all system audio. Try the optional Gemini audio-file
   playback only after the deployment owner confirms an unbilled free-tier key.
5. If both are silent, verify Safari vs home-screen web app, Control Center
   output, media volume, Silent Mode, Bluetooth pairing and iOS version. Do not
   assume a software fix has successfully routed to AirPods.
6. Start only a fictional-language test after the audio test works. iOS may
   **change the output route when microphone capture starts**, so retest while
   translating. Keep Safari foregrounded. A clean status code is not a
   successful earbud test.

The web app can set a best-effort `navigator.audioSession.type` hint
(`playback` for isolated tests, `play-and-record` before mic capture).
This is not device selection or a cure for WebKit audio routing bugs.
If simultaneous input and output still cannot be maintained, ship a native
`AVAudioSession` proof of concept rather than promising Web/PWA full-duplex.

### Strict free-first backend (new isolated endpoints)

- **Speech-to-text**: browser Web Speech only in `/listen`. No Deepgram or
  OpenAI streaming STT automatic charge/fallback. Web Speech can still route
  audio to the browser's cloud service, with vendor privacy limitations.
- **Translation model**: `gemini-3.1-flash-lite`, pinned **only** for
  `/api/earbud/interpret`. Google documents a free API tier and labels this
  model suitable for translation, with rate limits; its free tier can use input
  to improve products. The translation route reuses schema validation, bounds
  prompts/output, caps the request budget, and never uses premium recovery.
- **Korean voice**: `speechSynthesis` first, local with no API charge.
  Alternative `gemini-2.5-flash-preview-tts` uses Korean PCM audio returned
  by a gated `/api/earbud/tts` route, then played using an HTML audio element.
  Gemini's pricing lists free-tier TTS. This is **optional, not automatically on**.
- **Additional environment requirements**: `APP_ACCESS_KEY` and
  `GEMINI_API_KEY` on a Google project verified to have **billing disabled**.
  To enable optional Gemini TTS, set `ASAD_EARBUD_GEMINI_TTS=1` in the protected
  preview environment, after verifying the account is free-tier only. ASAD
  cannot read Google's billing account and therefore cannot itself guarantee
  no charges if a paid project or billing upgrade is configured.
- **Volume limits**: client voice queues drop stale lines at 8s and limit
  backlog to 3. The TTS route has per-session/per-address per-minute throttles.
  A global/free-provider account limit may still end a session early; **fail
  closed on quota errors**, do not buy more capacity.
- **Confidence**: only engine-committed, non-provisional, non-low-confidence
  translation chunks are eligible for speech. Exact duplicate text is skipped.
  A simple client-observed delay sample is shown, **not a measured end-to-end
  SLA**.

### Security/consent caveat

Google's **free** API tier may use submitted text or audio to improve its
products; do not submit real immigration, enforcement, asylum or identifiable
statements. Processing raw live conversations at a public agency requires
separate authorization, verified DPA/retention, and secure architecture.
The `ASAD_EARBUD_GEMINI_TTS` flag is deliberately off until the owner
accepts these limitations. No secrets are stored in source code.

### Additional release checks

- [ ] Confirm unbilled Google AI Studio free-tier API project and any free
      quota caps before enabling Gemini TTS.
- [ ] Verify `/api/earbud/status` reports expected preview capabilities.
- [ ] iPhone 15 Safari: tone before mic, voice before mic, tone/voice after mic.
- [ ] Confirm real output destination by listening: AirPods vs speaker.
- [ ] Demonstrate a short mock multilingual conversation without speech echo
      or STT stalling; if impossible, leave the mode in Draft.
- [ ] Confirm no automatic calls to paid STT, OpenRouter, fallback gateways or
      premium translation models.


---

## Phase 3 · Smart Ensemble (draft preview, 2026-10-19)

### Workflow

```
Web Speech STT (one recognized source utterance)
   |-- in parallel --> Index-Translate-35B-A3B (public API)
   +-- in parallel --> Azure Translator Text F0 (subscription key)
       |
       v
 deterministic gate: Korean present + token/code/amount + negative meaning
       |
  strong lexical agreement -------------------> approved selected candidate
       |
  mismatch --> optional Gemini 3.5 Flash-Lite judge
                    |   only selects "index"/"azure"/"abstain"
                    |   cannot generate an alternative translation
                    +-- verified choice ------> approved selected candidate
                    +-- uncertain/no quota ---> abstain; do NOT speak
       |
 engine committed translation -> existing guarded AirPods TTS queue
```

The ensemble is an **experimental assistant**, not a proof of semantic
correctness, nor a certified legal interpreter. It cannot repair hallucinated
STT source text, correlated model errors or Safari's Bluetooth-routing bugs.
The lexical similarity threshold is conservative and cannot validate semantic
equivalence. The optional judge may be incorrect. A missing provider or quota
error leads to **no spoken translation** instead of a silent paid fallback.

Both Index and Azure receive the same fictional source text. When explicitly
enabled, Gemini receives the source and two translations on disagreement.
Neither provider nor transcripts are logged intentionally by ASAD.

### Required private preview configuration

```dotenv
# Required: existing protected/private ASAD preview access gate.
APP_ACCESS_KEY=<your existing key>

# Turn on the endpoint: all three switches are required.
ASAD_EARBUD_ENSEMBLE=1
ASAD_INDEX_TRANSLATE_PUBLIC=1
ASAD_AZURE_F0_CONFIRMED=1
AZURE_TRANSLATOR_KEY=<key for a genuine Azure Translator F0 resource>

# Optional if using a regional resource rather than global.
AZURE_TRANSLATOR_REGION=koreacentral

# Optional: only after you confirm Google API free-tier and no paid billing.
ASAD_EARBUD_GEMINI_JUDGE=1
GEMINI_API_KEY=<existing key on an unbilled free-tier project>
```

**Do not commit real credentials.** These values are NOT set automatically
because that would require provider sign-up and confirmation of the user's own
quota/billing status. A boolean operator flag cannot technically prevent an
Azure/Gemini account being converted to paid billing; resource tier limits and
provider dashboards must be checked. For multi-instance deployments, requests
and Azure character usage require a shared quota budget (e.g. Redis); the
ASAD now also requires Upstash Redis shared credentials to activate the
ensemble. An atomic monthly reservation guards ASAD's own Azure calls, but it
cannot see other projects calling the same Azure account. Leave it disabled
until credentials, F0 resource tier, and usage limits are confirmed.

Official integration references:
- Index-Translate public chat completion:
  https://github.com/bilibili/Index-Translate
- Azure Translator v3 translate:
  https://learn.microsoft.com/en-us/rest/api/translator/translator/translate
- Azure authentication:
  https://learn.microsoft.com/en-us/azure/ai-services/translator/text-translation/reference/authentication

### UI and fallback behavior

- `/listen` allows explicit **Smart Ensemble** or **Gemini-only** selection
  before a new session. Changing the selected mode resets the cached cloud
  lane on the next Start. It cannot silently switch providers mid-session.
- A separate explicit consent checkbox is mandatory for the selected providers,
  in addition to the synthetic-only and audio tests.
- `GET /api/earbud/status` exposes only booleans and model labels.
- `POST /api/earbud/ensemble` reuses `interpretRequestSchema`, cookie/session
  guards, bounded body and rate checks. All inference happens on the server.
- Two candidates run in parallel with 2.7s per-provider deadline and an
  optional 1.25s judge window. Outer turn deadline: 4.2s. Fast/other live
  profile and network overhead may still cut a result short.
- Low-confidence or no-consensus output is **not read aloud**. The UI explains
  why it withheld speech; **no fabricated fallback translation** is voiced.
- The optional judge can only choose an existing candidate or abstain.
- Regression tests cover code/amount omission, lost English negation,
  independent agreement, disagreement, a missing provider and failed judge.

### Acceptance criteria

- [ ] CI lint, TypeScript, unit tests, build and E2E pass
- [ ] Live Index public endpoint response verified from a protected preview
- [ ] Azure Translator F0 key and region verified on owner's free-tier account
- [ ] Real Korean/English/Chinese/Indonesian/Vietnamese synthetic dialogue set:
      at least 100 labeled turns; accuracy, critical entity retention, P50/P95
      delay, no-consensus frequency and no unintended audio evaluated
- [ ] Third-party privacy, terms and retention assessed before non-synthetic
      data, and service-policy approval before any agency use
- [ ] AirPods test audio before/after microphone activation on iPhone 15

---

## Phase 4A · Provider Activation & Benchmark Infrastructure (2026-10-19)

**Implemented, not yet activated on the linked Vercel project**: the preview
is missing `AZURE_TRANSLATOR_KEY` and `APP_ACCESS_KEY`. No operator-owned F0
subscription can be created or confirmed from this repository, and the Index
public API may still be inaccessible due to upstream WAF/region restrictions.

### Provider contract repairs

- Extracted transport adapters into `src/features/earbud/ensemble/providers.ts`.
- Index-Translate public `/v1/chat/completions` sets the official documented
  `chat_template_kwargs: {enable_thinking:false}` alongside model, user
  instruction, max output tokens, low temperature and the published User-Agent.
- Azure Translator v3 REST uses `from=<language>&to=ko` with the documented
  subscription and optional region headers; all credentials are server-only.
- Enforced **hard** per-provider deadlines even when a mocked/stalled upstream
  ignores `AbortSignal`. A 4.2s outer budget still bounds the real endpoint.
- Production `/listen` defaults to the existing single translation model
  until Smart Ensemble is configured and explicitly selected.

### Monthly Azure F0 reservation

- The production endpoint reserves UTF-16 source character count through an
  atomic Upstash Redis Lua script **before starting** either provider. If
  Redis is absent/offline, the budget has been used up, or the shared
  reservation fails, the endpoint rejects the request (503) without calling
  Azure, Index or Gemini.
- The bucket is per UTC calendar month with a per-month shared Redis key and
  a TTL beyond the month-end boundary. A rejected reservation is rolled back
  atomically, so concurrent requests cannot overshoot the ASAD cap.
- Default safety cap: **1,500,000 characters/month** per ASAD deployment,
  below Azure F0's advertised 2,000,000-character free allocation. Set a lower
  bound with `ASAD_AZURE_F0_MONTHLY_CAP=200000` if desired. Values exceeding
  1,500,000 are rejected in favor of the conservative default.
- The counter is a **reservation**, not the Azure provider's authoritative
  actual billing balance. Retries, cancellations, other applications,
  billing-cycle boundaries, or resource/region changes can produce differences.
  Do not enable billing upgrades. The account owner must periodically compare
  portal usage to the application ledger. It prevents ASAD-originated overspend
  only within the configured shared Redis namespace.

### Deterministic, privacy-safe benchmark

```bash
# Offline, no credentials, no external API calls. CI runs this.
npm run bench:earbud

# Real public Index API, only invented examples; requires explicit consent.
npm run bench:earbud -- --index-live --confirm-synthetic-only --limit 3
```

The fixture suite lives in `benchmarks/earbud/synthetic-ko.json` and contains
**38 invented sample utterances** in 8 source languages: English, simplified
Chinese, Japanese, Vietnamese, Indonesian, Mongolian, Uzbek and Russian.
Every entry includes one human-authored Korean reference; these are not legal
opinions or official translations.

The CLI prints only aggregate metadata and per-case IDs/metrics, **not the
source texts or candidate outputs**. It reports P50/P95 *execution* latency,
reference lexical overlap (a weak proxy, **not COMET/semantic accuracy**),
identifier/numeric retention, hard-check pass count, failures and abstentions.

**Do not interpret the mock 100% accuracy or latency as a real benchmark.**
Mock replies simply echo each synthetic reference and validate the evaluation
pipeline, input checks and output contract. For a true live comparison, first
verify Index public API accessibility and the Azure owner's genuine F0 tier.
Then run matched synthetic cases through all three real adapters (including the
protected quota-enforcing ASAD ensemble endpoint), add human labels for meaning
fidelity, and measure latency distribution and refusal rates. That quality
evaluation is still a release blocker.

### Revised activation checklist

- [x] No-billing default and provider-specific opt-in switches
- [x] Published Index and Azure protocol reviewed and covered by mocked wire tests
- [x] Atomic cross-instance monthly Azure F0 reservation and Redis fail-closed
- [x] Deterministic mock benchmark suite and CI command
- [ ] `APP_ACCESS_KEY` in branch-scoped protected Preview environment
- [ ] `AZURE_TRANSLATOR_KEY` from verified free-only F0 resource
- [ ] `ASAD_EARBUD_ENSEMBLE=1`, `ASAD_INDEX_TRANSLATE_PUBLIC=1`,
      `ASAD_AZURE_F0_CONFIRMED=1` explicitly activated
- [ ] Official public Index API live smoke (not only mocked)
- [ ] Independent human-rated 100–200 case multilingual benchmark
- [ ] iPhone/AirPods audio concurrency QA
