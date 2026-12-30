<p align="center">
  <img src="assets/banner.svg" alt="YT Adjust Banner" width="100%">
</p>

<p align="center">
  <a href="https://github.com/Yeamin-Sheikh/yt-adjust/releases/tag/v2.6.0"><img src="https://img.shields.io/badge/version-2.6.0-FF0000?style=for-the-badge&logo=youtube&logoColor=white" alt="Version 2.6.0"></a>
  <a href="https://developer.chrome.com/docs/extensions/mv3/intro/"><img src="https://img.shields.io/badge/Manifest-V3-10b981?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Manifest V3"></a>
  <img src="https://img.shields.io/badge/tests-124%20passing-38bdf8?style=for-the-badge&logo=checkmarx&logoColor=white" alt="124 Passing Tests">
  <img src="https://img.shields.io/badge/Chromium-Supported-f59e0b?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Chromium Supported">
  <img src="https://img.shields.io/badge/license-MIT-8b5cf6?style=for-the-badge&logoColor=white" alt="MIT License">
</p>

<p align="center">
  <strong>Lightweight, privacy-focused YouTube enhancer for Helium and Chromium browsers.</strong><br>
  Replaces heavy multi-extension setups with one modular, fast, zero-telemetry tool.
</p>

<p align="center">
  <a href="https://github.com/Yeamin-Sheikh/yt-adjust/releases/download/v2.6.0/yt-adjust-v2.6.0.zip">
    <img src="https://img.shields.io/badge/Download_Extension_ZIP-v2.6.0-d90429?style=for-the-badge&logo=zip&logoColor=white" alt="Download ZIP">
  </a>
</p>

<p align="center">
  <a href="#features">Features</a> •
  <a href="#quick-shortcuts">Shortcuts</a> •
  <a href="#installation">Installation</a> •
  <a href="#settings-reference">Settings</a> •
  <a href="#architecture">Architecture</a> •
  <a href="#performance-benchmarks">Benchmarks</a>
</p>

---

## Features

| Feature | Description | Interface details |
|---|---|---|
| Live popup remote | Shows active video title and quality with 1-click speed presets, live Boost toggle, live PiP toggle, and a Master Power pause switch in a zero-scroll 3-tab popup. | 360px Carbon Studio popup with roving-tabindex navigation |
| Auto quality | Forces your preferred resolution up to 4K silently via YouTube's internal player API (`getAvailableQualityLevels` and `setPlaybackQualityRange`) without opening the settings gear. | Silent player API with menu fallback |
| SponsorBlock | Auto-skips sponsored segments, self-promotions, intros, outros, previews, filler, non-music sections, and interaction reminders via the hash-prefix [SponsorBlock API](https://sponsor.ajay.app/). | Category color-coded seekbar markers, countdown undo toast, lifetime skip and time-saved stats, and quick category presets |
| Volume gesture | Hold right-click on the video player and scroll up or down to adjust volume while keeping normal page scrolling 100% GPU compositor-accelerated. | GPU `scaleX()` bezel HUD showing muted, normal, and effective boosted percent |
| Speed control | Hold <kbd>Shift</kbd> and scroll over the video, scroll over the speed button, click to cycle, or right-click to toggle between 1x and your last custom rate. | Injected tabular speed pill in player controls |
| Volume boost | Configurable 150%, 200%, or 300% Web Audio GainNode amplification with a guarded `DynamicsCompressorNode` soft limiter at 200% and 300% to prevent harsh clipping. | Boost toggle button in player bar with wheel and right-click level cycling |
| Scroll mini-player | Floats the video in a 480x270 top-right corner box when scrolling down to comments with O(1) zero-reflow scroll checks and dark-mode border contrast. | Hover and focus-revealed Back to video and Close buttons |
| Picture-in-Picture | Native HTML5 Picture-in-Picture toggle via shortcut, plus automatic PiP on tab switch with coalesced single-pass return restoration. | <kbd>Alt</kbd> + <kbd>P</kbd>, popup remote button, or tab switch |
| Pause other tabs | Automatically pauses other active YouTube watch tabs when a video starts playing while skipping hibernated or discarded tabs. | Popup toggle, off by default |
| Backup and Undo | One-click JSON export and import for moving settings between Chrome and Helium, plus a 5-second Undo toast after Reset. | Shortcuts and Backup tab plus persistent footer |

---

## Quick shortcuts

| Shortcut | Action |
|---|---|
| <kbd>Alt</kbd> + <kbd>P</kbd> | Toggle native Picture-in-Picture on active video |
| Right-click + Scroll | Adjust volume by configured step, default 5% per tick |
| <kbd>Shift</kbd> + Scroll | Adjust playback speed from 0.25x to 4.0x |
| Hover speed button + Scroll | Scroll over player speed button to change speed |
| Click speed button | Cycle playback rate in +0.25x steps up to 3.0x, then reset to 1.0x |
| Right-click speed button | Instantly toggle between 1.0x and last custom speed |
| Click boost button | Toggle Web Audio amplification at configured level |
| Scroll or right-click boost button | Cycle boost amplification across 150%, 200%, and 300% |
| <kbd>Enter</kbd> during skip toast | Undo SponsorBlock skip and jump back |

---

## Installation

### Option 1: Load pre-built release ZIP

1. Download **[yt-adjust-v2.6.0.zip](https://github.com/Yeamin-Sheikh/yt-adjust/releases/download/v2.6.0/yt-adjust-v2.6.0.zip)** from the releases page.
2. Extract the archive into a folder on your computer.
3. Open Chrome, Helium, Brave, Edge, or another Chromium browser and navigate to `chrome://extensions`.
4. Enable **Developer mode** in the top-right corner.
5. Click **Load unpacked** and select the extracted folder.

### Option 2: Clone and build from source

```bash
git clone https://github.com/Yeamin-Sheikh/yt-adjust.git
cd yt-adjust
npm install
npm run build
npm test
```

Load the `yt-adjust` root directory directly into `chrome://extensions` using **Load unpacked**. Prebuilt production bundles in `dist/` are committed so unpacked loading works immediately.

---

## Settings reference

Click the extension icon in your browser toolbar to open the popup. All 16 settings persist across `chrome.storage.sync` and `chrome.storage.local` with 100% lossless compatibility from v2.5.1 and apply immediately to open YouTube tabs without reloading.

| Setting | Default | Description |
|---|---|---|
| Master power (`extensionEnabled`) | Enabled | Pause or resume all YT Adjust features without losing module settings |
| Auto quality (`qualityEnabled`) | Enabled | Force preferred video resolution automatically |
| Preferred quality (`quality`) | 1080p | `highres` 4K, `hd1440` 1440p, `hd1080` 1080p, `hd720` 720p, `large` 480p, or `auto` |
| SponsorBlock (`sponsorblockEnabled`) | Enabled | Skip community-reported video segments |
| Skip categories (`sponsorblockCategories`) | Sponsor, Self-promo, Interaction | 8 selectable categories with Recommended, All, and Minimal presets |
| Skip notifications (`sponsorblockNotify`) | Enabled | Show category-accented toast with countdown bar and Undo button |
| Volume gesture (`volumeGestureEnabled`) | Enabled | Right-click and scroll wheel volume adjustment |
| Volume step (`volumeStep`) | 5% | Volume delta per scroll tick from 1% to 10% |
| Speed control (`speedControlEnabled`) | Enabled | Shift and scroll plus player button speed controls |
| Speed step (`speedStep`) | 0.25x | Playback rate delta per scroll tick across 0.1x, 0.25x, or 0.5x |
| Volume boost (`volumeBoostEnabled`) | Enabled | Inject Web Audio boost button in player controls |
| Boost level (`volumeBoostLevel`) | 1.5 | Gain multiplier for 150%, 200%, or 300% boost |
| Mini player (`miniPlayerEnabled`) | Enabled | Float video in top-right corner when scrolling down to comments |
| Picture-in-Picture (`pipEnabled`) | Enabled | Native HTML5 PiP shortcut and popup remote toggle |
| Auto-PiP on tab switch (`pipAutoOnTabSwitch`) | Enabled | Automatically enter PiP when switching away from a playing video tab |
| Pause other tabs (`pauseOtherTabsEnabled`) | Disabled | Pause other active YouTube watch tabs when a video begins playing |

---

## Architecture

YT Adjust is authored as modular ES files under `src/` with one shared schema in `src/shared/constants.js` and compiled by `esbuild` into minified, zero-dependency IIFE bundles under `dist/`.

```text
+---------------------------------------------------------------+
|  Browser Popup: popup/popup.html + dist/popup.{css,js}        |
|  - Sync localStorage first paint (<2ms), 3-tab Carbon UI      |
|  - Live Now Playing remote via GET_TAB_STATE / TAB_ACTION     |
|  - Persisted settings sync, JSON Export/Import, Reset Undo    |
+---------------------------------------------------------------+
                               | chrome.storage + tabs.sendMessage
+------------------------------v--------------------------------+
|  Isolated World: dist/isolated.js (run_at: document_start)    |
|  - Pre-warms settings and SponsorBlock lookup before DOM idle |
|  - Sync fast-exit window.message filter before chrome.runtime |
|  - Relays GET_PLAYER_STATE / PLAYER_ACTION and ytAdjustStats  |
+---------------------------------------------------------------+
                               | origin-locked window.postMessage
+------------------------------v--------------------------------+
|  Main World: dist/main.js (world: MAIN, 11 source modules)    |
|  - Lazy watch-only bootstrap: 2 listeners on non-watch pages  |
|  - Quality, SponsorBlock, Gestures, Boost, Mini-Player, PiP   |
+---------------------------------------------------------------+
                               | chrome.runtime.sendMessage
+------------------------------v--------------------------------+
|  MV3 Service Worker: dist/background.js                       |
|  - L1 Map (30) + L2 Cache API (60, 15m TTL) non-blocking cache|
|  - Filters hash-prefix buckets to 1 videoId before IPC return |
|  - Cross-tab pause relay skipping discarded and non-watch tabs|
+---------------------------------------------------------------+
```

---

## Performance benchmarks

Measured by `node tests/benchmark.mjs` comparing v2.5.1 against v2.6.0:

| Metric | v2.5.1 | v2.6.0 | Improvement |
|---|---|---|---|
| Total extension payload | 309.97 KB | 160.44 KB | 1.93x smaller |
| Total JavaScript bundles | 270.42 KB | 116.85 KB | 2.31x smaller |
| Main world script (`dist/main.js`) | 197.42 KB | 80.56 KB | 2.45x smaller |
| Isolated script (`dist/isolated.js`) | 33.95 KB | 11.47 KB | 2.96x smaller |
| Service worker (`dist/background.js`) | 10.16 KB | 3.81 KB | 2.67x smaller |
| `SETTINGS_UPDATE` hot path | 94.78 us, 18 DOM queries | 1.32 us, 0 DOM queries | 71.6x faster |
| SponsorBlock SW IPC for 60-video bucket | 14,561 B | 244 B | 59.7x smaller |
| Non-watch page startup listeners | 26 listeners, 6 DOM queries | 2 listeners, 0 DOM queries | 13x fewer listeners |
| Mini-player 144Hz scroll tick | 3 DOM queries, 1 reflow | 0 DOM queries, 0 reflows | Zero layout thrash |
| Popup boot and first paint | 1.13 ms | 1.15 ms | Under 10 ms budget |

---

## Development and testing

Dev dependencies are kept up to date with zero runtime dependencies: `typescript` 7.1.2, `@types/chrome` 0.3.10, and `esbuild` 0.28.2.

```bash
# Compile modular src/ into minified dist/ bundles (~60ms)
npm run build

# Build production bundles and package releases/yt-adjust-v2.6.0.zip
npm run pack

# Strict TypeScript JSDoc check across src/ and types/
npm run typecheck

# Dynamic syntax verification across src/, dist/, and scripts/
npm run lint:syntax

# Run full adversarial and empirical test suites (124 tests)
npm test

# Run before/after payload, startup, and hot-path benchmarks
node tests/benchmark.mjs
```

---

## File structure

```text
yt-adjust/
+-- assets/
|   +-- banner.svg                     # Repository vector banner
+-- dist/                              # Committed minified production bundles
|   +-- background.js                  # MV3 service worker bundle
|   +-- isolated.js                    # Isolated world content script bundle
|   +-- main.js                        # Main world player engine bundle
|   +-- popup.css                      # Minified popup stylesheet
|   +-- popup.js                       # Minified popup controller bundle
+-- icons/
|   +-- icon16.png
|   +-- icon48.png
|   +-- icon128.png
+-- popup/
|   +-- popup.html                     # Popup shell with inline critical styles
+-- scripts/
|   +-- build.mjs                      # esbuild bundler and buildTestBundle helper
|   +-- check-syntax.mjs               # Dynamic JS/MJS syntax validator
|   +-- pack.mjs                       # Zero-dependency release ZIP packer
+-- src/
|   +-- background/                    # index.js, sponsorblock-cache.js, tabs.js
|   +-- content/
|   |   +-- isolated/                  # index.js, sponsorblock.js, storage.js
|   |   +-- main/                      # 11 modular player engine files
|   +-- popup/                         # index.js, live-bar.js, tabs.js, backup.js, popup.css
|   +-- shared/
|       +-- constants.js               # Single source of truth for schema and sanitizers
+-- tests/
|   +-- adversarial-stress-suite.mjs   # 36 storage, network, IPC, and popup tests
|   +-- benchmark.mjs                  # Quantitative v2.5.1 vs v2.6.0 benchmarks
|   +-- empirical-challenger.js        # 88 player, audio, CSP, mini-player, and PiP tests
+-- types/
|   +-- extension.d.ts                 # YouTube player, SponsorBlock, and live state types
+-- DESIGN.md                          # Carbon Studio UI design system specification
+-- manifest.json                      # Manifest V3 configuration (v2.6.0)
+-- package.json
+-- tsconfig.json
+-- PROGRESS.md
+-- README.md
```

---

## Credits

Developed and maintained by **Sheikh Technology LLC**.

SponsorBlock segment data provided by [sponsor.ajay.app](https://sponsor.ajay.app/), licensed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
