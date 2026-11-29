# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Volunteer and staff interpreters** (Korean church worship, lectures, meetings) who interpret live while one person keeps speaking. They read a console in a dark room, often from a laptop on a booth desk, and must keep their eyes on the speaker most of the time.
- **Front-desk and counter staff** (info desks, reception and service counters of any organisation) who serve visitors with whom they share no language, often with a queue waiting.
- **Visitors** at that counter: foreign nationals with any of 25 languages, often unfamiliar with Korean administration, sometimes stressed, sometimes with low digital literacy. They use their own phone (Counter, via QR) or a touch kiosk / second monitor at the desk (Intake).

## Product Purpose

ASAD (full name 아무튼서로알아들었으면된거아닌가요, "anyway, if we understood each other, isn't that the point?") is an AI copilot for human interpretation and counter service. It does not replace the interpreter or the clerk; it keeps context, terms, numbers, and the visitor's intent straight so the human can finish the job.

Success: the conversation worked, and the high-risk values (time, date, money, names, scripture references) arrived intact.

## Positioning

Machine translation sells correct language. ASAD sells the moment a conversation worked despite the language, and is strict exactly where an error causes real damage: it shows what is confirmed versus provisional, never silently rewrites a line the interpreter has already said, never invents scripture, and says so when translation failed instead of pretending.

## Operating Context

- `/live`: interpreter console used during a sermon or talk; dark auditorium; 40+ minute sessions; audio from laptop mic, mixer, or a phone used as remote mic.
- `/prep`, `/sessions`, `/booth-preflight`, `/diagnostics`: preparation before and review after a session, in a lit office.
- `/counter` (staff) and `/c/[code]` (visitor phone): two-device conversation over QR, both languages on both screens, quick phrases, voice with editable transcript.
- `/intake` + `/secret` and the standalone `apps/visitor-intake/index.html`: visitor purpose-of-visit kiosk (15 languages x 20 purposes, HiKorea reservation self-report, ticket-number keypad). The staff screen mirrors the visitor screen almost 1:1; the offline HTML runs on one PC with a second monitor. These kiosk files are a separate demo that lives in this repository; they are not ASAD's identity.

## Capabilities and Constraints

- Next.js 16 / React 19 / Tailwind 4 app on Vercel; Counter needs shared Redis in production.
- 25 languages from one registry (`src/lib/languages.ts`); visitors see endonyms; RTL (Arabic, Urdu, Uyghur) supported; Uyghur is typing-only; zh-TW script loss is disclosed, not hidden.
- Kiosk collects no personal identifiers, stores nothing, resets after 30 s (done) / 120 s (idle); it does not verify reservations or issue tickets.
- Chrome rule: interface chrome follows the reader's language (Korean for staff-facing launcher/prep/review; the live console reads in the target language).
- The live console is dark in every OS theme; other surfaces are light in every OS theme (docs/design/decisions.md D1). Function and copy stay; the visual world is being replaced (2026-11-30 redesign).

## Brand Commitments

- Name: ASAD stays (repo, deployments, staff already know it); the full sentence-name 아무튼서로알아들었으면된거아닌가요 remains its origin. The user released the voice for revision on 2026-11-30: the shrug humour and the tagline "정확한지는 모르겠고, 아무튼 알아들었어요." are no longer binding. Any humour stays out of places where an error matters and off visitor-facing screens.
- ASAD is an independent product with no affiliation to any government office. The visitor-intake kiosk code that already exists in this repository carries a third-party office lockup (`apps/visitor-intake/assets/jeju-office-lockup.png`, `public/jeju-office-lockup.png`); that asset belongs to that kiosk demo only and must never appear in ASAD's own brand, launcher, counter or console.
- Club Paradiso wordmark style ends with a period.

## Evidence on Hand

- Real copy in Korean and 15 kiosk languages (`apps/visitor-intake/data.json`, `src/intake/`), theological glossary (`data/`), benchmarks (`benchmarks/results/`), screenshots of previous Counter UI (`docs/counter-overhaul/screenshots/`).
- No testimonials, customer logos, or adoption figures exist; do not invent them. Kiosk translations are drafts awaiting native review.

## Product Principles

1. Risky values are visible and checkable: numbers, dates, money, names, references.
2. Never pretend: failure, provisional output and limits are stated on screen.
3. The human stays in charge: the interpreter and the clerk decide; ASAD assists.
4. The visitor reads their own language first, without having to decode Korean.
5. Works for someone who has never used a computer much: one obvious next action.

## Accessibility & Inclusion

WCAG 2.2 AA contrast and focus; touch targets 44px+ (kiosk 64px+); full RTL; reduced motion respected; large readable type at kiosk distance; no information carried by colour alone.
