---
name: ASAD
description: AI interpretation assist for counters and live interpreting, in the international-airmail world
colors:
  airmail: "#1d44a6"
  airmail-deep: "#14317c"
  airmail-red: "#cf2a26"
  customs-green: "#1d6a45"
  postal-ink: "#101b3a"
  ink-muted: "#3b4766"
  ink-dim: "#56627f"
  envelope: "#f2f5fb"
  tissue: "#e4eaf5"
  paper: "#ffffff"
  rule: "#d3dcec"
  rule-strong: "#a7b6d2"
  night-mail: "#0a1330"
  night-raised: "#101c42"
  night-fg: "#f2f5fc"
  night-accent: "#8fb3ff"
  night-red: "#ff7066"
typography:
  title:
    fontFamily: "Public Sans Variable, Pretendard Variable, Apple SD Gothic Neo, sans-serif"
    fontSize: "3rem"
    fontWeight: 780
    lineHeight: 1.12
    letterSpacing: "-0.03em"
  heading:
    fontFamily: "Public Sans Variable, Pretendard Variable, sans-serif"
    fontSize: "1.4375rem"
    fontWeight: 760
    lineHeight: 1.25
    letterSpacing: "-0.02em"
  body:
    fontFamily: "Public Sans Variable, Pretendard Variable, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.7
    letterSpacing: "0em"
  caption:
    fontFamily: "Public Sans Variable, Pretendard Variable, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: "0em"
  wordmark:
    fontFamily: "Public Sans Variable, sans-serif"
    fontSize: "1.0625rem"
    fontWeight: 820
    lineHeight: 0.95
    letterSpacing: "-0.035em"
rounded:
  field: "2px"
  panel: "6px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "16px"
  lg: "24px"
  xl: "40px"
components:
  button-primary:
    backgroundColor: "{colors.airmail}"
    textColor: "{colors.paper}"
    rounded: "{rounded.field}"
    padding: "0 24px"
    height: "56px"
  button-primary-hover:
    backgroundColor: "{colors.airmail-deep}"
  button-outline:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.airmail}"
    rounded: "{rounded.field}"
    height: "48px"
  declared-field:
    textColor: "{colors.postal-ink}"
    rounded: "{rounded.field}"
    padding: "0 0.36em"
  header-band:
    backgroundColor: "{colors.airmail}"
    textColor: "{colors.paper}"
    height: "68px"
---

# Design System: ASAD

## Overview

ASAD treats a message that crosses a language border the way international airmail is handled: it is labelled in two languages, its risky contents are declared on a customs form so a person checks them, and its transit state is visible on the outside. The product is an Operate surface first. On working screens the world shows up in four places only: the palette, the type, square customs-form geometry, and one status device (the airmail chevron).

Two surfaces, locked to their scene: airmail paper (light) for the launcher, counter, kiosk, prep and review, used in lit offices and bright counters; night mail (dark navy) for the live interpreter console, read in a dark auditorium.

### Launcher voice

The home page opens with “아무튼 서로 알아들었으면 된 거 아닌가요?” and offers three actions for two devices, a shared screen or a talk. Keep preparation, history and experimental features in the expandable tools list. The postal pigeon 구 대리 changes its call on tap. Keep that joke in the introduction. Prompts, replies, permission requests, critical values and error recovery use literal language. Express uses one device with a visitor area that can rotate independently of the Korean result.

## Colors

### Primary
Airmail blue `#1d44a6` is the shell and the action colour: the launcher header band, primary buttons, selection, focus. Airmail deep `#14317c` is its hover and press state.

### Secondary
Airmail red `#cf2a26` means only "this went wrong" or appears inside the chevron. It is never a button fill, so a red control always signals a problem. Customs green `#1d6a45` means connected, confirmed or delivered.

### Neutral
Envelope `#f2f5fb` is onion-skin airmail paper, pale blue-white rather than cream. Postal ink `#101b3a` carries text; `#3b4766` and `#56627f` carry secondary and caption text. Rules are `#d3dcec` and `#a7b6d2`. Night mail `#0a1330` grounds the console, with `#8fb3ff` as its live accent.

### Named Rules
- Red is never an action. A red button means something is wrong.
- Colour carries state, not decoration. Every saturated pixel has a job.

## Typography

Public Sans (the US public-service forms face) for Latin and Vietnamese; Pretendard Variable for Hangul. Both are self-hosted (`@fontsource-variable/public-sans`, `/fonts/pretendard`, `/fonts/public-sans` for the kiosk). Every number a person must check uses tabular figures.

### Hierarchy
Title 3rem/780, heading 1.4375rem/760, body 1rem/400 at 1.7 line height, caption 0.8125rem/600. The wordmark is "ASAD." in the 820 cut with the period. Captions are sentence case and never tracked-out capitals.

## Layout

Left-aligned, max content width 1200px on the launcher. Doors and tool lists are ruled rows, not card grids. Pickers are customs grids: cells share 1px hairlines (`.ruled-grid`). The console keeps its fixed row grid; nothing may add a row to it.

## Elevation & Depth

Flat. Depth comes from rules and tints, not shadows. The only shadow-like device is the inset 2px selection ring on a ruled cell.

## Shapes

Customs-form geometry: fields and buttons 2px, panels 6px. Tailwind's radius scale is pulled in globally (`--radius-md` 2px through `--radius-3xl` 6px). No pills, except status dots and the round microphone button.

## Components

### Buttons
Primary: airmail blue fill, white text, 2px corners, 56px tall at the primary action. Outline: 1.5px airmail border on paper. Danger: red text and border only.

### Inputs / Fields
White field, 1.5px `#a7b6d2` border, 2px corners, airmail border on hover and focus.

### Navigation
Launcher: the airmail-blue header band with the mark, "ASAD." and a white primary action. Working screens: the back link and the compact wordmark.

### Declared field (signature)
`.declared`: a risky value (time, date, money, name, number) set inside a square ruled box with tabular figures, in the text colour. Counter messages render detected risk spans this way, in both languages.

### Airmail band (signature)
`.airmail-band` / `<AirmailBand>`: a full-width red-white-blue chevron strip. It is a status device only: under a counter session header while connected, inside the console header while live, under the kiosk header while a request is sending. Grey when idle, solid red when the connection is lost. Never decoration, never on the launcher.

### In transit (signature)
`.in-transit`: a chevron border around a message until its translation is delivered.

## Do's and Don'ts

### Do:
- Show both languages as a label pair, own language first.
- Box risky values as declared fields and keep their figures tabular.
- Use the chevron only to show that something is in transit.

### Don't:
- Don't put labels or kickers above headings.
- Don't use glyphs (✓ × ▸) as icons; use `src/components/ui/icons.tsx`.
- Don't use violet or lavender anywhere.
- Don't use a third-party organisation's logo or name in ASAD's own chrome. ASAD is not affiliated with any office.
