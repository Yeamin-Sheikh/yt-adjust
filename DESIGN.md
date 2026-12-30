---
name: YT Adjust Carbon Studio
colors:
  canvas: "#0F0F0F"
  surface: "#181818"
  surface-elevated: "#212121"
  control-fill: "#272727"
  control-hover: "#3F3F3F"
  ink-primary: "#F1F1F1"
  ink-secondary: "#AAAAAA"
  ink-muted: "#9E9E9E"
  primary: "#D90429"
  accent-red: "#FF0033"
  on-primary: "#FFFFFF"
  focus-blue: "#3EA6FF"
  border-hairline: "#2E2E2E"
typography:
  title:
    fontFamily: Roboto
    fontSize: 15px
    fontWeight: "600"
    lineHeight: 20px
    letterSpacing: -0.02em
  section:
    fontFamily: Roboto
    fontSize: 12px
    fontWeight: "600"
    lineHeight: 16px
    letterSpacing: 0.02em
  body:
    fontFamily: Roboto
    fontSize: 13px
    fontWeight: "400"
    lineHeight: 18px
  caption:
    fontFamily: Roboto
    fontSize: 11px
    fontWeight: "500"
    lineHeight: 15px
rounded:
  sm: 6px
  md: 8px
  lg: 10px
  pill: 18px
spacing:
  unit: 4px
  xs: 4px
  sm: 8px
  md: 12px
  lg: 16px
components:
  popup-shell:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink-primary}"
    typography: "{typography.body}"
    width: 360px
  header-bar:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink-primary}"
    typography: "{typography.title}"
    padding: "10px 14px"
  live-strip:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink-primary}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "8px 10px"
  surface-panel:
    backgroundColor: "{colors.surface-elevated}"
    textColor: "{colors.ink-primary}"
    rounded: "{rounded.lg}"
    padding: "{spacing.md}"
  control-pill:
    backgroundColor: "{colors.control-fill}"
    textColor: "{colors.ink-primary}"
    typography: "{typography.caption}"
    rounded: "{rounded.md}"
    padding: "6px 10px"
  control-pill-hover:
    backgroundColor: "{colors.control-hover}"
    textColor: "{colors.ink-primary}"
    typography: "{typography.caption}"
    rounded: "{rounded.md}"
    padding: "6px 10px"
  brand-badge:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    rounded: "{rounded.sm}"
    width: 24px
    height: 19px
  switch-active:
    backgroundColor: "{colors.accent-red}"
    rounded: "{rounded.pill}"
    width: 32px
    height: 18px
  secondary-label:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink-secondary}"
    typography: "{typography.caption}"
  muted-note:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink-muted}"
    typography: "{typography.caption}"
  focus-action:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.focus-blue}"
    typography: "{typography.caption}"
    rounded: "{rounded.sm}"
    padding: "4px 8px"
  divider-rule:
    backgroundColor: "{colors.border-hairline}"
    height: 1px
---

## Overview

YT Adjust Carbon Studio is an Operate-mode companion design system anchored directly in YouTube's dark theater and player settings surfaces. Both the browser popup and on-page YouTube player controls share one neutral carbon palette, crisp hairline elevation, tabular numeric typography, and zero-latency tactile interaction model so the extension feels built into YouTube rather than bolted on.

## Colors

Neutral carbon steps carry all hierarchy: `{colors.canvas}` forms the base shell, `{colors.surface}` seats the contextual live-control strip and footer, `{colors.surface-elevated}` backs floating pickers and toasts, and `{colors.control-fill}` with `{colors.control-hover}` backs interactive pills, selects, and chips. `{colors.border-hairline}` provides crisp dark-mode separation without heavy boxes.

Text uses three verified WCAG AA tiers: `{colors.ink-primary}` for primary controls and titles (17.4:1 on canvas), `{colors.ink-secondary}` for gesture hints and tab labels (8.1:1 on canvas), and `{colors.ink-muted}` as the minimum floor for attribution and secondary metadata (6.3:1 on surface). `{colors.primary}` backs high-contrast filled brand badges with `{colors.on-primary}` foregrounds (4.9:1 AA), while `{colors.accent-red}` marks non-text active switch tracks, seekbar fills, and boosted audio bars. `{colors.focus-blue}` marks keyboard `:focus-visible` rings, active live links, and Undo actions.

SponsorBlock categories share one semantic 8-color dot grammar across popup filter chips, on-page seekbar markers, and Undo toasts: Sponsor `#22c55e`, Self-promo `#eab308`, Interaction `#d946ef`, Intro `#06b6d4`, Outro `#3b82f6`, Preview `#38bdf8`, Filler `#a855f7`, Non-music `#f97316`.

## Typography

Zero webfont downloads keep cold popup render under 10ms. All UI text uses YouTube's native stack (`Roboto, "YouTube Sans", "Segoe UI", Arial, sans-serif`) with `font-variant-numeric: tabular-nums` on every speed multiplier, volume percentage, resolution badge, and time-saved readout so live updates never jitter sibling controls. Headings use sentence case with weight 600 and tight `-0.02em` tracking; body copy sits at 13px regular (`line-height: 1.35`) and captions at 11px to 12px medium.

## Layout

All padding, gaps, and control heights snap to the 4px unit (`4, 8, 12, 16`). The popup locks to `360px` width and fits inside `520px` height with zero vertical scrolling at 1080p 125% DPI on Windows 11. Settings split cleanly across three keyboard-navigable tabs (Controls, SponsorBlock, Shortcuts) underneath a compact contextual Now Playing bar so primary actions stay visible at `y = 0`. Every interactive switch, tab, and button clears the WCAG 2.5.8 AA 24px target minimum using centered `::after` hit-area expansion where visuals are compact.

## Elevation & Depth

Dark surfaces separate through tonal shifts (`#0F0F0F` -> `#181818` -> `#212121`) paired with 1px hairline borders (`rgba(255, 255, 255, 0.1)`). Only floating overlays use cast shadow: custom select pickers, popup Undo toasts, on-page SponsorBlock toasts, and the scroll mini-player (`0 12px 32px rgba(0, 0, 0, 0.6)` plus a `1px solid rgba(255, 255, 255, 0.14)` border so dark videos stay separated from YouTube's dark comment feed).

## Shapes

Controls and filter chips use `8px` radii (`{rounded.md}`), panels and toasts use `10px` (`{rounded.lg}`), badges and compact tags use `6px` (`{rounded.sm}`), and toggles or rounded action buttons use `{rounded.pill}`. Pure circles (`50%`) apply only to circular player icon buttons, switch thumbs, and 6px category status dots.

## Motion & Micro-interaction

Follows the Surgical frequency restraint gate:
- `0ms` for keyboard tab switching, roving focus, and 100+/day shortcuts.
- `120ms` to `150ms` using `cubic-bezier(0.23, 1, 0.32, 1)` for pointer hover fills, toggle thumbs, toast entry, and on-page HUD opacity fades.
- Composited properties only (`transform`, `opacity`, `background-color`). On-page volume HUD bars animate via `transform: scaleX()` instead of `width` to avoid per-tick layout recalculation.
- Never use `transition: all`. All motion collapses under `@media (prefers-reduced-motion: reduce)`.

## Voice & Content Strategy

Write short, concrete, sentence-case UI labels describing the ON state of every toggle (`Auto quality`, `Skip toast with Undo`, `Pause other tabs`). Pair gesture features with compact key/action hints (`Shift + Scroll`, `Right-click + Scroll`, `Alt + P`). Destructive or bulk resets execute immediately and present a 5-second Undo toast (`Settings restored` with `Undo`) instead of nagging confirmation dialogs. Never invent placeholder metrics; show real persisted skip counts or calm ready copy when zero.

## Components

- **Header & Master Power**: Displays brand emblem, title, manifest version, live active module badge (`7/8 on` or `Paused`), and a master power toggle (`extensionEnabled`) that pauses or resumes all modules without discarding per-feature preferences.
- **Contextual Now Playing Strip**: Queries the active YouTube watch tab non-blockingly (`GET_TAB_STATE`) to display title, resolution badge, 1-click speed presets (`1x`, `1.25x`, `1.5x`, `2x`), live Boost toggle, and live PiP toggle. On non-watch tabs, collapses to a slim status strip with real lifetime SponsorBlock savings and an `Open YouTube` button.
- **Segmented Tabs**: Three single-row tabs (`role="tablist"`) with roving tabindex, Arrow/Home/End navigation, selection-follows-focus, and a border-based bottom underline pseudo-element that remains visible in Windows High Contrast (`forced-colors: active`).
- **On-Page YouTube Controls**: Speed button supports click-to-cycle, hover-scroll, and right-click instant `1x`/last-speed toggle. Boost button supports click toggle plus wheel/right-click level cycling (`150%`/`200%`/`300%`). SponsorBlock Undo toast displays the category color dot, skipped duration, pure-CSS countdown bar, and pauses auto-dismiss on hover or `:focus-within`. Scroll mini-player reveals compact `Back to video` and `Close` buttons on hover or focus.

## Do's and Don'ts

- Do open directly into live playback controls and settings at `y = 0` with zero marketing header.
- Do keep all existing form inputs mounted inside `hidden` tab panels so state, accessibility, and automated checks stay deterministic.
- Do use `tabular-nums` on every live readout and GPU-composited `transform`/`opacity` on HUD overlays.
- Don't use `innerHTML`, `outerHTML`, `insertAdjacentHTML`, external fonts, or `transition: all`.
- Don't nest bordered cards inside bordered cards or add decorative non-interactive status pills.
- Don't obscure video content with persistent mini-player chrome when not hovered or focused.
