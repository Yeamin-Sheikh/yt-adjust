# Development progress log

**Project:** YT Adjust
**Started:** 2026-11-04
**Last updated:** 2026-12-30 18:05 BDT (UTC+6)

---

## Current status

- **Phase:** Active development and hardening
- **Progress:** 57/57 tasks complete (100%)
- **Active task:** v2.6.0 modular architecture, performance overhaul, Carbon Studio 3-tab popup with live controls, and dependency upgrades complete
- **Blockers:** None

---

## Task checklist

### Phase 1: Manifest, build, and type-check hygiene
- [x] Add `minimum_chrome_version`, `exclude_matches`, and `action.default_title` to `manifest.json`
- [x] Fix `npm run lint:syntax` in `package.json` for cross-shell execution
- [x] Enable `strictNullChecks` in `tsconfig.json` and update `types/extension.d.ts`
- [x] Move root `.zip` release archives to `releases/` and update `.gitignore`

### Phase 2: Isolated world (`content/isolated.js`)
- [x] Deduplicate concurrent `fetchSegments()` requests via `inFlightRequests` map
- [x] Fix `setInSegmentCache()` LRU refresh on existing key updates
- [x] Scope `getVideoId()` to `/watch` (`?v=`) to match `content/main.js`
- [x] Validate `category` and `UUID` fields in `fetchSegments()` and use `console.warn`
- [x] Dispatch `SETTINGS_UPDATE` on non-watch pages and guard stale async `videoId` responses

### Phase 3: Main world (`content/main.js`)
- [x] Add `isAdPlaying()` guard across Auto Quality, SponsorBlock, Speed Control, and Auto-PiP
- [x] Fix `setQualityViaMenu` mutex, `"Auto"` fallback guard, and `video.videoHeight` verification
- [x] Scope `dismissPremiumModal()` strictly to YouTube Premium upsell dialogs
- [x] Track `_segmentMonitorVideo` and prune `skippedSegments` on backward `seeked` events
- [x] Reset `isRightMouseDown` on `blur` and verify `e.buttons & 2` in `setupVolumeGesture()`
- [x] Gate speed button scroll by `speedControlEnabled` and remove dead bubble-phase wheel listener
- [x] Re-bind Web Audio pipeline in `ensureAudioPipeline()` when `<video>` element is replaced
- [x] Guard `onMiniPlayerWindowResize()` against internal synthetic resize events and handle `fullscreenchange`
- [x] Deduplicate staggered `forceExitYouTubePipState()` timers and guard `setSizeStyle` during mini-player
- [x] Clear stale SponsorBlock segments and timers immediately in `onNavigate()` and validate `videoId` in `handleSegmentsUpdate()`

### Phase 4: Popup UI & accessibility (`popup/`)
- [x] Fix `.toggle-switch.mini input:checked + .slider:before` CSS selector in `popup.css`
- [x] Replace `display: none` with `.visually-hidden` clip-path rules and add `:focus-visible` rings
- [x] Add `<label for="...">`, `aria-label`, `aria-hidden="true"`, and `music_offtopic` chip in `popup.html`
- [x] Add `inert`, storage fallback, and value validation in `popup.js`

### Phase 5: Test suite expansion & v2.3.11 release parity
- [x] Fix class token matching and comment stripping in `tests/empirical-challenger.js`
- [x] Bump version to `2.4.0` across all files (`manifest.json`, `package.json`, `package-lock.json`, `background.js`, `popup/popup.html`, `popup/popup.js`, `content/isolated.js`, `content/main.js`, `README.md`) and build `releases/yt-adjust-v2.4.0.zip`
- [x] Ensure Chrome and Helium storage and Auto-PiP parity (`saveSetting` dual sync+local write mirror, `sanitizeSettings` in `isolated.js`, and Helium `onPipWindowBlur` compatibility)
- [x] Optimize capture-phase `wheel` and `mousemove` listeners and `isAdPlaying()` for minimal CPU overhead
- [x] Fix Theater Mode ("Creator Mode") vs. Standard Mode mini-player scroll round-trip blowout (`activateMiniPlayer`, `onMiniPlayerWindowResize`, `deactivateMiniPlayer`, `enforcePlayerContainment`)
- [x] Route cross-origin SponsorBlock `fetch` requests through a stateless Manifest V3 Service Worker (`background.js`) via `chrome.runtime.sendMessage` to eliminate frame-origin security errors in `chrome://extensions`
- [x] Halt 60fps `startSegmentMonitor` frame callback loop once all segments are passed or skipped, resuming automatically on backward `seeked` events
- [x] Add O(1) `window.scrollY` fast-path bounds checks to `onMiniPlayerScroll` and attach PiP `mousemove` listener dynamically only while in PiP
- [x] Add `isLiveStream()` guard to prevent sticky `customPlaybackRate > 1.0x` from stalling live broadcasts and skip seekbar overlays on live streams
- [x] Add `syncMiniPlayerTheaterToggle()` to handle toggling Theater Mode (`t`) while the mini-player is active
- [x] Add color-coded SponsorBlock seekbar markers (`CATEGORY_COLORS`) and category chip color dots
- [x] Add configurable Volume Boost levels (`150%`, `200%`, `300%`) and a one-click `Reset` button in `popup/`
- [x] Fix Auto-PiP tab return `"Playing in picture-in-picture"` stuck interstitial via `pipNeedsSurfaceRestore`, Blink `LayoutVideo` re-attachment, and `pipExitedTime` blur cooldown
- [x] Add Cross-Tab Playback Sync (`pauseOtherTabsEnabled`, off by default) to automatically pause other playing YouTube tabs via `BroadcastChannel` and `background.js`
- [x] Eliminate Blink `AutoPictureInPictureTabHelper` vs. `PictureInPictureControllerImpl` Mojo teardown race (`pipEnteredViaMediaSession`, removal of HTML `autopictureinpicture` attribute when MediaSession is supported, and `recoverOrphanedBlinkPipState`)
- [x] Add pre-hydration autoplay detection (`_pendingPlayAnnouncement` + `timeupdate` capture listener) and 4-channel cross-tab sync (`BroadcastChannel`, `localStorage`, `chrome.storage.local` `ytAdjustActivePlaySignal`, and `background.js`)
- [x] Expand test suites to 103 passing tests across `tests/adversarial-stress-suite.mjs` and `tests/empirical-challenger.js` and bump version to `2.4.1`
- [x] Replace menu-click quality selection with silent YouTube Player API (`getAvailableQualityLevels` + `setPlaybackQuality` + `setPlaybackQualityRange`) and double-stringified numeric height `localStorage["yt-player-quality"]` persistence
- [x] Add `.ytp-speedmaster-overlay` ("Hold for 2x") compatibility and `video.defaultPlaybackRate` synchronization in `bindSpeedVideo`
- [x] Guard `Shift + wheel` speed adjustments when `.ytp-settings-shown` / `.ytp-menu-shown` is open and persist volume adjustments to `yt-player-volume`
- [x] Intercept same-video timestamp links (`?t=...`) while the mini-player is active to seek in-place without scrolling to the top
- [x] Fix SponsorBlock `< 0.5s` backward-seek re-arming, chain contiguous/overlapping segments into a single seek, clamp end-of-video skips, add `minWidth: "2px"` seekbar markers, append `&trimUUIDs=5` to `skipSegments` API requests, and expand test suites to 107 passing tests (`v2.4.2`)

### Phase 6: v2.5.0 Professional UI Overhaul & Helium Performance Engine
- [x] Upgrade `background.js` to async/await with bounded Cache API SponsorBlock caching (15-min TTL, 60 entries), cross-tab in-flight deduplication, and `tab.discarded` skipping for Helium tab hibernation
- [x] Optimize `content/isolated.js` with shared `TextEncoder`, partial-byte SHA-256 hex conversion, and in-memory `chrome.storage.onChanged` delta merging + deduplication to eliminate dual `local`+`sync` IPC storms
- [x] Replace continuous 60fps SponsorBlock frame polling in `content/main.js` with a hybrid precision sleep-timer + `requestVideoFrameCallback` approach scheduler and pre-normalized segment cache
- [x] Scope non-passive `wheel`/gesture listeners strictly to `#movie_player` on `/watch` pages, debounce `yt-player-volume` storage writes, auto-teardown idle multi-tab sync & lazy PiP return listeners, track `MutationObserver` lifecycles, and eliminate per-frame `isAdPlaying()` regex splits and redundant scroll DOM queries
- [x] Redesign popup UI (`popup/popup.html`, `popup/popup.css`, `popup/popup.js`) and consolidated on-page player overlays/toasts/controls with dark studio cards, live module counter, 4-column semantic chip matrix, `base-select` dropdowns, live-fill range slider, and CSS containment
- [x] Expand test suite to 114 passing tests, run visual QA at 125% DPI, bump version to `2.5.0`, and package `releases/yt-adjust-v2.5.0.zip`
- [x] Fix right-click + scroll volume gesture regression by using dynamic document-capture `wheel` attachment on `mousedown(2)` / `Shift` while keeping zero idle non-passive `wheel` listeners
- [x] Realign popup and on-page YouTube OSD bezels, snackbar toast, and borderless player buttons with YouTube's native `#0f0f0f` dark design principles (`v2.5.1`)

### Phase 7: v2.6.0 Modular Architecture, Performance Engine & Carbon Studio UX
- [x] Upgrade devDependencies (`typescript` 7.1.2, `@types/chrome` 0.3.10, `esbuild` 0.28.2), add `"types": ["chrome"]` in `tsconfig.json`, and remove redundant manual `declare namespace chrome` definitions from `types/extension.d.ts`
- [x] Split monolithic scripts into modular ES files under `src/` (`src/shared/constants.js`, `src/background/*`, `src/content/isolated/*`, 11 modules under `src/content/main/*`, and `src/popup/*`) compiled by `scripts/build.mjs` into minified `dist/` bundles with `scripts/pack.mjs` and `scripts/check-syntax.mjs`
- [x] Optimize `src/background/*`, `src/content/isolated/*`, and `manifest.json`: `document_start` isolated bootstrap, synchronous fast-exit `window.message` filter, sorted SponsorBlock categories, two-tier L1+L2 non-blocking SW cache with single-`videoId` IPC filtering, local-only `ytAdjustStats` tracking, and `GET_TAB_STATE`/`TAB_ACTION` live relay
- [x] Optimize `src/content/main/*`: lazy non-watch bootstrap with 2 listeners and 0 DOM queries, O(1) cached-threshold mini-player scroll with 0 reflows per tick, CSS-driven `:is()` mini-player styling, coalesced single-pass PiP exit restore, deduplicated quality/settings paths, and full `extensionEnabled` master pause/resume
- [x] Upgrade on-page YouTube UX: right-click speed button 1x toggle, GPU `scaleX()` volume HUD showing effective boosted percent, guarded `DynamicsCompressorNode` soft limiter with boost level cycling, color-coded SponsorBlock seekbar markers, category-accented countdown Undo toast, and hover/focus-revealed mini-player Back-to-video control
- [x] Author `DESIGN.md` and rebuild `popup/popup.html` + `src/popup/*` as a zero-scroll 360px 3-tab Carbon Studio interface with live Now Playing controls, Master Power switch, SponsorBlock stats and presets, Shortcuts cheat-sheet, JSON Export/Import, and 5-second Reset Undo toast
- [x] Expand test suites to 124 passing tests, add `tests/benchmark.mjs`, verify Chrome 125% DPI visual and WCAG 2.5.8 accessibility QA, and remove obsolete root monoliths
- [x] Update `README.md`, `PROGRESS.md`, `assets/banner.svg`, and package `releases/yt-adjust-v2.6.0.zip`

---

## Session log

### Session 1 - 2026-11-04 (08:15 - 10:10 BDT)

#### Summary
Conducted a full review of the `YT Adjust` v2.3.10 codebase across `manifest.json`, `content/isolated.js`, `content/main.js`, `popup/`, `types/extension.d.ts`, and `tests/`. Implemented all 24 approved fixes covering race conditions, ad-playback interference, quality menu fallbacks, SponsorBlock backward seeks, Web Audio node re-binding, mini-player resize/fullscreen edge cases, popup keyboard accessibility, strict TypeScript null checking, Theater Mode vs. Standard Mode mini-player restoration, and a Manifest V3 background Service Worker (`background.js`) for cross-origin SponsorBlock requests.

#### Changes made
- `manifest.json`, `background.js` - Added `minimum_chrome_version: "111"`, `default_title: "YT Adjust"`, `exclude_matches` for non-watch YouTube subdomains, and `background.service_worker: "background.js"` to proxy cross-origin SponsorBlock requests from the extension origin rather than the `https://www.youtube.com` content script frame.
- `package.json`, `tsconfig.json`, `types/extension.d.ts`, `.gitignore` - Fixed `lint:syntax`, enabled `strictNullChecks: true`, updated Chrome runtime type definitions (`sendMessage`, `onMessage`), and moved 9 `.zip` archives into `releases/`.
- `content/isolated.js` - Added `inFlightRequests` deduplication, routed `fetchSegments` via `chrome.runtime.sendMessage({ type: "FETCH_SPONSORBLOCK", url })`, fixed `setInSegmentCache` LRU update behavior, aligned `getVideoId()` with `/watch`, normalized `category`/`UUID` fields, and guarded against stale `videoId` race conditions.
- `content/main.js` - Added `isAdPlaying()` guards, `QUALITY_TO_HEIGHT` checks, `setQualityViaMenu` concurrency lock and `"Auto"` fallback guard, backward-seek `skippedSegments` pruning, `_boostBoundVideo` tracking, `isInternalResizeDispatch` guard, `fullscreenchange` handling, `_pipCleanupTimers` deduplication, `onNavigate` cleanup, and Theater Mode + Standard Mode mini-player containment (`enforcePlayerContainment`, pre-mutation style capture, and clamped theater height).
- `popup/popup.html`, `popup/popup.css`, `popup/popup.js` - Fixed mini toggle thumb CSS selector, enabled keyboard navigation with `.visually-hidden` inputs and `:focus-visible` styles, added `music_offtopic` category chip, added `inert` on disabled sections, and added `chrome.storage.local` fallback and input range validation.
- `tests/adversarial-stress-suite.mjs`, `tests/empirical-challenger.js`, `README.md` - Fixed mock DOM class matching and comment stripping, and added 16 new tests bringing the total to 93 passing tests (27 in `adversarial-stress-suite.mjs` and 66 in `empirical-challenger.js`).

#### Decisions & notes
- Retained synchronous execution for `onMiniPlayerScroll` and `onMiniPlayerWindowResize` while short-circuiting redundant DOM queries via `state._miniPlayerAnchor` so layout updates remain immediate and compatible with synchronous test assertions.

### Session 2 - 2026-11-09 (14:10 - 14:36 BDT)

#### Summary
Reverse-engineered `Enhancer for YouTube v3.0.19` and `SponsorBlock v6.1.6` from the uploaded extension ZIP archives and integrated five upgrades into `YT Adjust v2.4.2`. Replaced DOM settings-gear clicking with silent YouTube Player API quality selection, added `.ytp-speedmaster-overlay` ("Hold for 2x") compatibility, guarded `Shift + wheel` when player menus are open, intercepted same-video timestamp links while the mini-player is active, and upgraded SponsorBlock segment chaining, backward-seek re-arming, and API query size (`&trimUUIDs=5`).

#### Changes made
- `content/main.js`, `types/extension.d.ts` - Added `resolveBestAvailableQuality()`, `persistYouTubeQualityStorage()`, `onYtPlayerUpdated()`, and `onDocumentVideoLoadedData()` to silently apply quality via `player.getAvailableQualityLevels()` and `player.setPlaybackQualityRange(q, q)` without opening `.ytp-settings-button`. Added `isSpeedmasterOverlayActive()` and `video.defaultPlaybackRate` sync in `bindSpeedVideo()`. Guarded `Shift + wheel` against `.ytp-settings-shown` / `.ytp-menu-shown`. Added `onMiniPlayerTimestampClick()` and `parseYouTubeTimeParam()` to seek in-place when clicking timestamp links while the mini-player is active. Updated `startSegmentMonitor()` to re-arm `< 0.5s` segments on rewind, chain contiguous/overlapping segments in a single seek, and clamp end-of-video skips.
- `content/isolated.js` - Appended `&trimUUIDs=5` to the SponsorBlock `skipSegments` API query URL.
- `tests/empirical-challenger.js`, `tests/adversarial-stress-suite.mjs`, `README.md`, `manifest.json`, `package.json`, `package-lock.json`, `background.js`, `popup/popup.html`, `popup/popup.js` - Added 4 new tests (107 total passing tests across both suites), bumped version to `2.4.2`, and packaged `releases/yt-adjust-v2.4.2.zip`.

### Session 3 - 2026-11-23 (03:35 - 04:05 BDT)

#### Summary
Overhauled the popup and on-page YouTube UI to a studio-grade dark aesthetic and engineered major CPU, memory, and scroll-compositor optimizations tailored for Helium Browser. Verified with strict TypeScript checking, syntax lint, 114 passing tests, and 125% DPI visual QA screenshots.

#### Changes made
- `background.js`, `types/extension.d.ts` - Refactored to `async/await`, added cross-tab SponsorBlock in-flight deduplication and bounded Cache API persistence (15-min TTL, max 60 entries), and skipped `tab.discarded` tabs during `PAUSE_OTHER_TABS` broadcasts to respect Helium tab hibernation.
- `content/isolated.js` - Reused a single `TextEncoder`, converted only required SHA-256 prefix bytes, and merged `chrome.storage.onChanged` deltas in memory with payload deduplication so mirrored `local` + `sync` writes fire only a single `SETTINGS_UPDATE`.
- `content/main.js` - Replaced continuous 60fps SponsorBlock polling with a hybrid wake-timer + `requestVideoFrameCallback` approach scheduler, scoped non-passive `wheel` and gesture listeners strictly to `#movie_player` (restoring GPU compositor scrolling outside the player), added connected-node DOM caches, fixed `isAdPlaying()` to use `classList.contains()` without regex allocation, debounced `yt-player-volume` storage writes, added automatic teardown for idle multi-tab sync and lazy PiP return listeners, tracked `MutationObserver` lifecycles, and consolidated all upgraded HUDs, skip toast, speed pill, boost toggle, and seekbar hover states into one `contain: layout style paint` stylesheet.
- `popup/popup.html`, `popup/popup.css`, `popup/popup.js` - Rebuilt popup at 356px width with zero vertical scroll at 125% DPI, grouped dark studio cards, live active-module status pill, 4-column SponsorBlock chip matrix with semantic dots, `appearance: base-select` branded selects, live-fill native range slider, standard `scrollbar-color`/`scrollbar-width` with `@supports` fallback, delegated chip listeners, and in-memory settings mirror.
- `tests/adversarial-stress-suite.mjs`, `tests/empirical-challenger.js`, `manifest.json`, `package.json`, `package-lock.json`, `README.md` - Added 5 new performance/UI tests (114 passing total), bumped version to `2.5.0`, and packaged `releases/yt-adjust-v2.5.0.zip`.

### Session 4 - 2026-12-30 (17:40 - 18:10 BDT)

#### Summary
Refactored YT Adjust from monolithic scripts into a modular ES architecture under `src/` compiled via `esbuild` to minified `dist/` bundles for `v2.6.0`. Upgraded all outdated devDependencies, landed large payload and runtime hot-path gains, shipped a redesigned 3-tab popup with live active-tab controls and master bypass, expanded the automated suite to 124 passing tests, verified Chrome 125% DPI visual and accessibility QA, and packaged `releases/yt-adjust-v2.6.0.zip`.

#### Changes made
- `package.json`, `package-lock.json`, `tsconfig.json`, `types/extension.d.ts`, `.gitignore` - Upgraded `typescript` to `7.1.2`, `@types/chrome` to `0.3.10`, and added `esbuild` `0.28.2`. Switched `tsconfig.json` to `src/**/*.js` with explicit `"types": ["chrome"]`, tracked `dist/` for zero-step unpacked loading, and removed manual Chrome namespace stubs.
- `src/shared/constants.js`, `scripts/build.mjs`, `scripts/pack.mjs`, `scripts/check-syntax.mjs`, `manifest.json` - Created a single source of truth preserving 100% lossless v2.5.1 storage keys plus `extensionEnabled`. Added fast production builds, synchronous `buildTestBundle`, dynamic syntax checking, zero-dep ZIP packaging, `document_start` isolated loading, and expanded `exclude_matches` for `live_chat*` and `embed/*`.
- `src/background/*`, `src/content/isolated/*` - Added two-tier L1+L2 non-blocking SponsorBlock caching with single-`videoId` SW IPC filtering cutting 60-video bucket payloads by 59.7x, sorted category URLs, synchronous fast-exit `window.message` filtering, local-only `ytAdjustStats` skip/undo counters, and `GET_TAB_STATE`/`TAB_ACTION` live popup relaying.
- `src/content/main/*` - Split the 202 KB monolith into 11 modules (`dist/main.js` 80.56 KB, 2.45x smaller). Cut non-watch startup to 2 listeners and 0 DOM queries, made mini-player scroll O(1) with 0 DOM queries and 0 reflows, cut no-op `SETTINGS_UPDATE` latency by 71.6x, coalesced PiP exit restore, and added right-click speed reset, GPU `scaleX()` volume HUD, guarded `DynamicsCompressorNode` boost limiter, color-coded seekbar markers, countdown Undo toast, and mini-player Back-to-video control.
- `DESIGN.md`, `popup/popup.html`, `src/popup/*` - Built the 360px zero-scroll 3-tab Carbon Studio popup with inline critical CSS, live Now Playing bar, Master Power toggle, SponsorBlock stats and category presets, Shortcuts guide, JSON Export/Import, and 5-second Reset Undo toast.
- `tests/adversarial-stress-suite.mjs`, `tests/empirical-challenger.js`, `tests/benchmark.mjs`, `README.md`, `assets/banner.svg` - Upgraded tests to `buildTestBundle` plus `dist/` verification with 124/124 passing tests, added quantitative benchmarks, removed obsolete legacy root files, updated docs and banner to `v2.6.0`, and packaged `releases/yt-adjust-v2.6.0.zip`.
