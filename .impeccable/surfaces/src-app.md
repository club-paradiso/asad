---
version: 1
slug: "src-app"
primary_target: "src/app"
related_targets: ["src/features","apps/visitor-intake"]
---

# Surface brief: ASAD app surfaces (launcher, counter, kiosk, live console, prep/review)

Scope: every staff- and visitor-facing app surface; mode Operate (kiosk visitor screens lean toward Operate with kiosk-scale type). Redesign, replacing the "proof-read page" world.

Audience/job: interpreters in a dark booth; front-desk and counter staff; visitors in 25 languages with low digital literacy. Task first, world second.

Constraints: keep all functions, routes, copy meaning, tests' accessible names; live console dark in any OS theme; other surfaces light; the repository's kiosk demo keeps its own existing lockup and pilot notice, which are not ASAD branding; no personal data.

## Direction contract

THESIS: A message crossing a language border is handled like international airmail: it is labelled in two languages, its risky contents are declared on a customs form, and its transit state is visible. Refuses the category default of chat bubbles on grey or a dark SaaS dashboard.

OWN-WORLD: Onion-skin airmail ground (pale blue-white), airmail blue as the shell and action colour, blue-black postal ink for text, airmail red only for alerts and the chevron, customs-form fields with square corners and hairline rules. Public Sans (public-service forms) for Latin, Pretendard for Hangul, tabular figures everywhere a number lives. Night-mail navy for the console.

STORY: Staff and visitors see what was said, in both languages, as a label pair; numbers, dates, money and names arrive as declared fields they can check; a red-blue chevron band says a session is in transit, and a message still being translated wears a chevron border until it is delivered.

FIRST VIEWPORT: Launcher: airmail-blue header band with the ASAD. wordmark (no chevron strip: the chevron is status-only and appears only while a session or request is in transit); h1 asks which interpretation is needed; three large doors (counter conversation, live interpretation, earbud beta) as labelled form rows with their action; prep tools below. Counter host: language picker as a customs-form grid, primary "QR 코드 띄우기" at the foot. Kiosk demo: its existing lockup, one question per screen at kiosk scale, big ticket-number fields.

FORM: Airmail and international customs label (CN22) world; grounded candidate 5 of 7 (assigned by the roll); raised by: star atlas (fixed risk ramp for declared values), streaming wall (current line lifts, rest recedes), split-flap board (confirmed lines never reflow; provisional text updates in its own cell), metro tiles (real caption-to-display type ramp at kiosk scale). seed: seed:4da9150973063236

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
