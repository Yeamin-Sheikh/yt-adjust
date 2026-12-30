// =============================================================================
// YT Adjust — Quantitative Before/After Benchmark Suite (v2.5.1 vs v2.6.0)
// =============================================================================
// Measures production dist/ payload size, V8 parse/compile latency, cold boot
// on non-watch and /watch pages, O(1) scroll handler cost, settings updates,
// SponsorBlock SW IPC payload reduction, and popup first-paint latency.
// Compares every metric against the recorded v2.5.1 baseline so regressions
// or missing speedups show up immediately with concrete ratios.
// =============================================================================

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { performance } from "node:perf_hooks";

const rootDir = path.resolve(".");

// Recorded v2.5.1 baseline from Phase 1 read-only measurements on this workstation.
// Keeping these frozen allows accurate comparisons even after legacy monoliths are removed.
export const BASELINE_V251 = {
  version: "2.5.1",
  payloadBytes: {
    "manifest.json": 1592,
    "background.js": 10407,
    "isolated.js": 34765,
    "main.js": 202159,
    "popup.js": 29577,
    "popup.css": 15436,
    "popup.html": 10598,
    "icons": 12878,
    totalJs: 276908,
    totalExtension: 317412,
  },
  parseMedianMs: {
    main: 1.264,
    isolated: 0.213,
    background: 0.083,
    popup: 0.171,
  },
  runtime: {
    nonWatchBootMs: 2.298,
    nonWatchDomQueries: 6,
    nonWatchListeners: 26,
    watchBootMs: 3.230,
    watchDomQueries: 41,
    watchListeners: 26,
    scrollUsPerCall: 2.10,
    scrollDomQueriesPerCall: 3,
    scrollRectCallsPerCall: 1,
    handleSettingsUpdateUs: 94.78,
    handleSettingsUpdateDomQueries: 18,
    popupBootMs: 1.125,
    sbIpcBucketBytes: 42000, // Typical 4-char prefix bucket with ~60 videos returned raw in v2.5.1
  },
};

/**
 * Safely returns byte length of a file if it exists, otherwise 0.
 * @param {string} relPath
 * @returns {number}
 */
function fileBytes(relPath) {
  const full = path.join(rootDir, relPath);
  return fs.existsSync(full) ? fs.statSync(full).size : 0;
}

/**
 * Recursively sums bytes of all files inside a directory.
 * @param {string} relDir
 * @returns {number}
 */
function dirBytes(relDir) {
  const full = path.join(rootDir, relDir);
  if (!fs.existsSync(full)) return 0;
  let total = 0;
  for (const entry of fs.readdirSync(full, { withFileTypes: true })) {
    const p = path.join(relDir, entry.name);
    total += entry.isDirectory() ? dirBytes(p) : fileBytes(p);
  }
  return total;
}

/**
 * Measures cold, median, mean, and p95 V8 parse/compile times using vm.Script.
 * Appending a tiny unique comment per iteration avoids V8 compilation cache reuse.
 * @param {string} relPath
 * @param {number} [runs=50]
 */
function measureParse(relPath, runs = 50) {
  const src = fs.readFileSync(path.join(rootDir, relPath), "utf8");
  const t0 = performance.now();
  new vm.Script(src, { filename: relPath });
  const cold = performance.now() - t0;

  const samples = [];
  for (let i = 0; i < runs; i++) {
    const a = performance.now();
    new vm.Script(`${src}\n//# bench=${i}`, { filename: `${relPath}#${i}` });
    samples.push(performance.now() - a);
  }
  samples.sort((a, b) => a - b);
  const mean = samples.reduce((sum, v) => sum + v, 0) / samples.length;
  return {
    bytes: Buffer.byteLength(src, "utf8"),
    cold,
    median: samples[Math.floor(samples.length / 2)],
    mean,
    p95: samples[Math.floor(samples.length * 0.95)],
  };
}

/**
 * Builds a minimal instrumented DOM environment to count DOM queries, layout reads
 * (getBoundingClientRect), and attached listeners for main-world content scripts.
 * @param {string} pathname
 * @param {string} search
 */
function createInstrumentedDom(pathname, search) {
  let domQueryCount = 0;
  let rectQueryCount = 0;
  const elements = new Map();
  const listeners = new Map();

  class MockNode {
    constructor(tag = "div") {
      this.tagName = tag.toUpperCase();
      this.nodeName = this.tagName;
      this.nodeType = 1;
      this.children = [];
      this.childNodes = this.children;
      this.parentElement = null;
      this.parentNode = null;
      this.style = { setProperty() {} };
      this.dataset = {};
      this.attributes = new Map();
      this.id = "";
      this.className = "";
      this.listeners = new Map();
      this.isConnected = true;
      this._text = "";
      this.title = "";
      this.offsetHeight = 563;
      this.offsetWidth = 1000;
      this.clientHeight = 563;
      this.clientWidth = 1000;
      this.classList = {
        add: (...cls) => {
          const cur = this.className.split(/\s+/).filter(Boolean);
          for (const c of cls) if (!cur.includes(c)) cur.push(c);
          this.className = cur.join(" ");
        },
        remove: (...cls) => {
          this.className = this.className.split(/\s+/).filter(Boolean).filter((c) => !cls.includes(c)).join(" ");
        },
        contains: (c) => this.className.split(/\s+/).includes(c),
        toggle: (c, force) => {
          const has = this.classList.contains(c);
          const next = force !== undefined ? Boolean(force) : !has;
          if (next) this.classList.add(c);
          else this.classList.remove(c);
          return next;
        },
      };
    }
    get textContent() { return this._text; }
    set textContent(v) { this._text = String(v); }
    appendChild(c) {
      if (c.parentElement) c.parentElement.removeChild(c);
      c.parentElement = this;
      c.parentNode = this;
      this.children.push(c);
      if (c.id) elements.set(c.id, c);
      return c;
    }
    insertBefore(n, r) {
      if (!r) return this.appendChild(n);
      const i = this.children.indexOf(r);
      if (n.parentElement) n.parentElement.removeChild(n);
      n.parentElement = this;
      n.parentNode = this;
      this.children.splice(i < 0 ? this.children.length : i, 0, n);
      if (n.id) elements.set(n.id, n);
      return n;
    }
    removeChild(c) {
      const i = this.children.indexOf(c);
      if (i !== -1) this.children.splice(i, 1);
      c.parentElement = null;
      c.parentNode = null;
      return c;
    }
    remove() { if (this.parentElement) this.parentElement.removeChild(this); }
    setAttribute(k, v) {
      this.attributes.set(k, String(v));
      if (k === "id") { this.id = String(v); elements.set(this.id, this); }
      if (k === "class") this.className = String(v);
    }
    getAttribute(k) { return this.attributes.get(k) || null; }
    removeAttribute(k) {
      this.attributes.delete(k);
      if (k === "id") this.id = "";
      if (k === "class") this.className = "";
    }
    addEventListener(t, fn, o) {
      if (!this.listeners.has(t)) this.listeners.set(t, []);
      this.listeners.get(t).push({ fn, o });
    }
    removeEventListener(t, fn) {
      const l = this.listeners.get(t);
      if (!l) return;
      const i = l.findIndex((x) => x.fn === fn);
      if (i !== -1) l.splice(i, 1);
    }
    dispatchEvent(e) {
      for (const x of (this.listeners.get(e.type) || [])) x.fn(e);
    }
    querySelector(sel) {
      domQueryCount++;
      const parts = sel.split(",").map((s) => s.trim());
      const search = (n) => {
        for (const c of n.children) {
          const hit = parts.some((p) => {
            if (p.startsWith("#")) return c.id === p.slice(1);
            if (p.startsWith(".")) return c.className.split(/\s+/).includes(p.slice(1));
            return c.tagName.toLowerCase() === p.toLowerCase();
          });
          if (hit) return c;
          const sub = search(c);
          if (sub) return sub;
        }
        return null;
      };
      return search(this);
    }
    querySelectorAll(sel) {
      domQueryCount++;
      const out = [];
      const parts = sel.split(",").map((s) => s.trim());
      const search = (n) => {
        for (const c of n.children) {
          const hit = parts.some((p) => {
            if (p.startsWith("#")) return c.id === p.slice(1);
            if (p.startsWith(".")) return c.className.split(/\s+/).includes(p.slice(1));
            return c.tagName.toLowerCase() === p.toLowerCase();
          });
          if (hit) out.push(c);
          search(c);
        }
      };
      search(this);
      return out;
    }
    closest(sel) {
      domQueryCount++;
      const parts = sel.split(",").map((s) => s.trim());
      let cur = this;
      while (cur) {
        const hit = parts.some((p) => {
          if (p.startsWith("#")) return cur.id === p.slice(1);
          if (p.startsWith(".")) return cur.className.split(/\s+/).includes(p.slice(1));
          return cur.tagName.toLowerCase() === p.toLowerCase();
        });
        if (hit) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    contains(node) {
      let c = node;
      while (c) {
        if (c === this) return true;
        c = c.parentElement;
      }
      return false;
    }
    getBoundingClientRect() {
      rectQueryCount++;
      return { top: -10, bottom: 500, left: 0, right: 1280, width: 1280, height: 720 };
    }
  }

  const html = new MockNode("html");
  const head = new MockNode("head");
  const body = new MockNode("body");
  html.appendChild(head);
  html.appendChild(body);

  if (pathname === "/watch") {
    const player = new MockNode("div"); player.id = "player"; body.appendChild(player);
    const pOuter = new MockNode("div"); pOuter.id = "player-container-outer"; player.appendChild(pOuter);
    const pCont = new MockNode("div"); pCont.id = "player-container"; pOuter.appendChild(pCont);
    const ytdP = new MockNode("ytd-player"); ytdP.id = "ytd-player"; pCont.appendChild(ytdP);
    const movieP = new MockNode("div"); movieP.id = "movie_player"; movieP.className = "html5-video-player"; ytdP.appendChild(movieP);
    const vCont = new MockNode("div"); vCont.className = "html5-video-container"; movieP.appendChild(vCont);
    const video = new MockNode("video"); video.className = "html5-main-video";
    video.duration = 1800; video.currentTime = 50; video.playbackRate = 1; video.paused = false; video.seeking = false; video.readyState = 4;
    vCont.appendChild(video);
    const chap = new MockNode("div"); chap.className = "ytp-chapters-container"; movieP.appendChild(chap);
    const rc = new MockNode("div"); rc.className = "ytp-right-controls-left"; movieP.appendChild(rc);
    const sb = new MockNode("button"); sb.className = "ytp-settings-button"; rc.appendChild(sb);
    const va = new MockNode("div"); va.className = "ytp-volume-area"; movieP.appendChild(va);
  }

  const doc = {
    head,
    body,
    documentElement: html,
    activeElement: null,
    fullscreenElement: null,
    visibilityState: "visible",
    hidden: false,
    pictureInPictureEnabled: true,
    pictureInPictureElement: null,
    title: "Benchmark Video - YouTube",
    createElement: (t) => new MockNode(t),
    createElementNS: (_ns, t) => new MockNode(t),
    getElementById: (id) => {
      domQueryCount++;
      const e = elements.get(id);
      return e && e.parentElement ? e : null;
    },
    querySelector: (s) => {
      domQueryCount++;
      return s[0] === "#" ? (elements.get(s.slice(1)) || null) : body.querySelector(s);
    },
    querySelectorAll: (s) => {
      domQueryCount++;
      return body.querySelectorAll(s);
    },
    addEventListener: (t, fn, o) => {
      if (!listeners.has(t)) listeners.set(t, []);
      listeners.get(t).push({ fn, o });
    },
    removeEventListener: (t, fn) => {
      const l = listeners.get(t);
      if (!l) return;
      const i = l.findIndex((x) => x.fn === fn);
      if (i !== -1) l.splice(i, 1);
    },
    dispatchEvent: (e) => {
      for (const x of (listeners.get(e.type) || [])) x.fn(e);
    },
  };

  let observerCount = 0;
  const win = {
    document: doc,
    location: { pathname, search, origin: "https://www.youtube.com", href: `https://www.youtube.com${pathname}${search}` },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    innerWidth: 1536,
    innerHeight: 864,
    scrollY: 120,
    pageYOffset: 120,
    getComputedStyle: () => ({ display: "block", visibility: "visible", position: "relative" }),
    addEventListener: doc.addEventListener,
    removeEventListener: doc.removeEventListener,
    dispatchEvent: doc.dispatchEvent,
    postMessage: () => {},
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    setTimeout: () => 1,
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    MutationObserver: class {
      constructor() { observerCount++; }
      observe() {}
      disconnect() {}
    },
    Node: MockNode,
    Element: MockNode,
    HTMLElement: MockNode,
    HTMLVideoElement: MockNode,
    Event: class { constructor(t) { this.type = t; } },
    URLSearchParams,
    console: { log: () => {}, warn: () => {}, error: () => {} },
  };
  win.window = win;

  return {
    win,
    doc,
    listeners,
    resetCounters: () => { domQueryCount = 0; rectQueryCount = 0; },
    getCounters: () => ({
      domQueries: domQueryCount,
      rectQueries: rectQueryCount,
      observers: observerCount,
      totalListeners: [...listeners.values()].reduce((acc, arr) => acc + arr.length, 0),
    }),
  };
}

function fmtDelta(oldVal, newVal, unit = "", lowerIsBetter = true) {
  if (!oldVal || !Number.isFinite(newVal)) return `${newVal}${unit}`;
  const ratio = newVal === 0 ? Infinity : oldVal / newVal;
  const pct = ((newVal - oldVal) / oldVal) * 100;
  const sign = pct > 0 ? "+" : "";
  if (lowerIsBetter && newVal === 0) return `0${unit} (was ${oldVal}${unit}, infinite reduction)`;
  const factor = ratio >= 1 ? `${ratio.toFixed(1)}x faster/smaller` : `${(1 / ratio).toFixed(2)}x slower/larger`;
  return `${newVal.toFixed ? newVal.toFixed(3).replace(/\.000$/, "") : newVal}${unit} vs ${oldVal}${unit} (${sign}${pct.toFixed(1)}%, ${factor})`;
}

async function runBenchmarks() {
  const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, "manifest.json"), "utf8"));
  const distExists = fs.existsSync(path.join(rootDir, "dist/main.js"));
  if (!distExists) {
    console.error("dist/main.js not found. Run `npm.cmd run build` before benchmarking.");
    process.exit(1);
  }

  console.log("=================================================================");
  console.log(`YT Adjust Performance Benchmark — v${BASELINE_V251.version} vs v${manifest.version}`);
  console.log("=================================================================\n");

  // 1. Payload comparison
  const sizes = {
    "manifest.json": fileBytes("manifest.json"),
    "background.js": fileBytes("dist/background.js"),
    "isolated.js": fileBytes("dist/isolated.js"),
    "main.js": fileBytes("dist/main.js"),
    "popup.js": fileBytes("dist/popup.js"),
    "popup.css": fileBytes("dist/popup.css"),
    "popup.html": fileBytes("popup/popup.html"),
    "icons": dirBytes("icons"),
  };
  const totalJs = sizes["background.js"] + sizes["isolated.js"] + sizes["main.js"] + sizes["popup.js"];
  const totalExt = Object.values(sizes).reduce((a, b) => a + b, 0);

  console.log("1. EXTENSION PAYLOAD SIZE");
  for (const [label, cur] of Object.entries(sizes)) {
    const base = BASELINE_V251.payloadBytes[label];
    const ratio = cur > 0 ? (base / cur).toFixed(2) : "inf";
    console.log(`  ${label.padEnd(16)} ${(cur / 1024).toFixed(2).padStart(7)} KB  (v2.5.1: ${(base / 1024).toFixed(2).padStart(7)} KB | ${ratio}x smaller)`);
  }
  console.log(`  ${"TOTAL JS".padEnd(16)} ${(totalJs / 1024).toFixed(2).padStart(7)} KB  (v2.5.1: ${(BASELINE_V251.payloadBytes.totalJs / 1024).toFixed(2).padStart(7)} KB | ${(BASELINE_V251.payloadBytes.totalJs / totalJs).toFixed(2)}x smaller)`);
  console.log(`  ${"TOTAL EXT".padEnd(16)} ${(totalExt / 1024).toFixed(2).padStart(7)} KB  (v2.5.1: ${(BASELINE_V251.payloadBytes.totalExtension / 1024).toFixed(2).padStart(7)} KB | ${(BASELINE_V251.payloadBytes.totalExtension / totalExt).toFixed(2)}x smaller)\n`);

  // 2. Parse / compile time
  console.log("2. V8 PARSE / COMPILE TIME (new vm.Script, 50 runs)");
  const parseTargets = [
    ["main", "dist/main.js"],
    ["isolated", "dist/isolated.js"],
    ["background", "dist/background.js"],
    ["popup", "dist/popup.js"],
  ];
  for (const [key, rel] of parseTargets) {
    const r = measureParse(rel, 50);
    const base = BASELINE_V251.parseMedianMs[key];
    console.log(`  ${rel.padEnd(20)} cold=${r.cold.toFixed(3)}ms  median=${r.median.toFixed(3)}ms  p95=${r.p95.toFixed(3)}ms  (v2.5.1 median=${base.toFixed(3)}ms | ${(base / r.median).toFixed(2)}x faster)`);
  }

  // 3. Non-watch vs Watch boot (using dist/main.js directly)
  console.log("\n3. MAIN-WORLD BOOT & HOT PATHS (dist/main.js)");
  const distMainSrc = fs.readFileSync(path.join(rootDir, "dist/main.js"), "utf8");

  // Non-watch (Home page /)
  const homeEnv = createInstrumentedDom("/", "");
  const homeCtx = vm.createContext({ ...homeEnv.win, window: homeEnv.win, document: homeEnv.doc, location: homeEnv.win.location, localStorage: homeEnv.win.localStorage });
  const tHome0 = performance.now();
  vm.runInContext(distMainSrc, homeCtx);
  const homeBootMs = performance.now() - tHome0;
  const homeCounts = homeEnv.getCounters();
  console.log(`  Non-watch (/) boot:   ${homeBootMs.toFixed(3)} ms (v2.5.1: ${BASELINE_V251.runtime.nonWatchBootMs} ms | ${(BASELINE_V251.runtime.nonWatchBootMs / Math.max(homeBootMs, 0.001)).toFixed(1)}x)`);
  console.log(`    DOM queries:        ${homeCounts.domQueries} (v2.5.1: ${BASELINE_V251.runtime.nonWatchDomQueries}) | Listeners: ${homeCounts.totalListeners} (v2.5.1: ${BASELINE_V251.runtime.nonWatchListeners})`);

  // Watch page (/watch)
  const watchEnv = createInstrumentedDom("/watch", "?v=dQw4w9WgXcQ");
  const watchCtx = vm.createContext({ ...watchEnv.win, window: watchEnv.win, document: watchEnv.doc, location: watchEnv.win.location, localStorage: watchEnv.win.localStorage });
  const tWatch0 = performance.now();
  vm.runInContext(distMainSrc, watchCtx);
  const watchBootMs = performance.now() - tWatch0;
  const watchCounts = watchEnv.getCounters();
  console.log(`  Watch (/watch) boot:  ${watchBootMs.toFixed(3)} ms (v2.5.1: ${BASELINE_V251.runtime.watchBootMs} ms | ${(BASELINE_V251.runtime.watchBootMs / Math.max(watchBootMs, 0.001)).toFixed(1)}x)`);
  console.log(`    DOM queries:        ${watchCounts.domQueries} (v2.5.1: ${BASELINE_V251.runtime.watchDomQueries}) | Listeners: ${watchCounts.totalListeners} (v2.5.1: ${BASELINE_V251.runtime.watchListeners})`);

  // Scroll hot path (dispatch 1000 scroll events on watch page)
  const scrollList = watchEnv.listeners.get("scroll") || [];
  watchEnv.resetCounters();
  const N_SCROLL = 1000;
  const tScr0 = performance.now();
  for (let i = 0; i < N_SCROLL; i++) {
    watchEnv.win.scrollY = 100 + (i % 200);
    for (const s of scrollList) s.fn({ type: "scroll" });
  }
  const scrollUs = ((performance.now() - tScr0) * 1000) / N_SCROLL;
  const scrCounts = watchEnv.getCounters();
  console.log(`  Scroll (1000 ticks):  ${scrollUs.toFixed(3)} us/call (v2.5.1: ${BASELINE_V251.runtime.scrollUsPerCall} us/call | ${(BASELINE_V251.runtime.scrollUsPerCall / Math.max(scrollUs, 0.001)).toFixed(1)}x)`);
  console.log(`    DOM queries/tick:   ${(scrCounts.domQueries / N_SCROLL).toFixed(2)} (v2.5.1: ${BASELINE_V251.runtime.scrollDomQueriesPerCall}) | getBoundingClientRect/tick: ${(scrCounts.rectQueries / N_SCROLL).toFixed(2)} (v2.5.1: ${BASELINE_V251.runtime.scrollRectCallsPerCall})`);

  // handleSettingsUpdate via window message on watch page
  const msgList = watchEnv.listeners.get("message") || [];
  watchEnv.resetCounters();
  const N_UPD = 500;
  const tUpd0 = performance.now();
  for (let i = 0; i < N_UPD; i++) {
    for (const m of msgList) {
      m.fn({
        source: watchEnv.win,
        origin: "https://www.youtube.com",
        data: { source: "yt-adjust-isolated", type: "SETTINGS_UPDATE", payload: { quality: "hd1080", volumeStep: 5, speedStep: 0.25 } },
      });
    }
  }
  const updUs = ((performance.now() - tUpd0) * 1000) / N_UPD;
  const updCounts = watchEnv.getCounters();
  console.log(`  SETTINGS_UPDATE 500x: ${updUs.toFixed(2)} us/call (v2.5.1: ${BASELINE_V251.runtime.handleSettingsUpdateUs} us/call | ${(BASELINE_V251.runtime.handleSettingsUpdateUs / Math.max(updUs, 0.001)).toFixed(1)}x)`);
  console.log(`    DOM queries/call:   ${(updCounts.domQueries / N_UPD).toFixed(2)} (v2.5.1: ${BASELINE_V251.runtime.handleSettingsUpdateDomQueries})`);

  // 4. SponsorBlock SW IPC payload reduction (60-video bucket filtered to 1 video)
  console.log("\n4. SPONSORBLOCK SW IPC PAYLOAD (60-video 4-char hash prefix bucket)");
  const bucket = Array.from({ length: 60 }, (_, idx) => ({
    videoID: idx === 17 ? "dQw4w9WgXcQ" : `otherVid_${String(idx).padStart(2, "0")}`,
    segments: [
      { UUID: `u-${idx}-1`, category: "sponsor", actionType: "skip", segment: [12.5, 48.2], videoDuration: 600 },
      { UUID: `u-${idx}-2`, category: "selfpromo", actionType: "skip", segment: [310.0, 345.5], videoDuration: 600 },
    ],
  }));
  const fullBucketBytes = Buffer.byteLength(JSON.stringify(bucket), "utf8");
  let bgListener = null;
  const bgSrc = fs.readFileSync(path.join(rootDir, "dist/background.js"), "utf8");
  const bgBox = {
    chrome: { runtime: { onMessage: { addListener: (fn) => { bgListener = fn; } } } },
    fetch: async () => ({ ok: true, status: 200, json: async () => bucket }),
    AbortController: globalThis.AbortController,
    setTimeout, clearTimeout, Boolean, String, Map, Promise,
  };
  vm.createContext(bgBox);
  vm.runInContext(bgSrc, bgBox);
  if (typeof bgListener === "function") {
    const swRes = await new Promise((resolve) => {
      bgListener(
        { type: "FETCH_SPONSORBLOCK", url: "https://sponsor.ajay.app/api/skipSegments/abcd?categories=%5B%22sponsor%22%5D", videoId: "dQw4w9WgXcQ" },
        {},
        resolve
      );
    });
    const filteredBytes = Buffer.byteLength(JSON.stringify(swRes?.data || []), "utf8");
    console.log(`  Full prefix bucket:   ${fullBucketBytes} B -> Filtered IPC: ${filteredBytes} B (${(fullBucketBytes / Math.max(filteredBytes, 1)).toFixed(1)}x smaller IPC)`);
  }

  // 5. Popup first-paint boot timing
  console.log("\n5. POPUP BOOT & FIRST-PAINT TIMING (dist/popup.js)");
  const distPopupSrc = fs.readFileSync(path.join(rootDir, "dist/popup.js"), "utf8");
  const popEls = {};
  const popDoc = {
    getElementById: (id) => {
      if (!popEls[id]) {
        popEls[id] = {
          id, value: "", checked: false, textContent: "", inert: false, hidden: false,
          dataset: {},
          style: { setProperty: () => {} },
          classList: { add: () => {}, remove: () => {}, toggle: () => {}, contains: () => false },
          setAttribute: () => {}, getAttribute: () => null, removeAttribute: () => {},
          addEventListener: () => {}, querySelectorAll: () => [], querySelector: () => null,
        };
      }
      return popEls[id];
    },
    querySelectorAll: () => [],
    querySelector: () => null,
    addEventListener: () => {},
    readyState: "complete",
  };
  const popBox = {
    document: popDoc,
    window: { addEventListener: () => {} },
    chrome: {
      storage: {
        sync: { get: (d, cb) => cb?.(d), set: (_i, cb) => cb?.() },
        local: { get: (d, cb) => cb?.(d), set: (_i, cb) => cb?.() },
      },
      tabs: { query: (_q, cb) => cb?.([]), sendMessage: (_id, _m, cb) => cb?.(null), create: () => {} },
      runtime: { lastError: undefined },
    },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    console: { log: () => {}, warn: () => {}, error: () => {} },
    setTimeout: () => 1, clearTimeout: () => {},
    Number, Boolean, String, Array, Object, JSON, Date, parseInt, parseFloat,
  };
  vm.createContext(popBox);
  const tPop0 = performance.now();
  vm.runInContext(distPopupSrc, popBox);
  const popBootMs = performance.now() - tPop0;
  console.log(`  popup.js boot+paint:  ${popBootMs.toFixed(3)} ms (v2.5.1: ${BASELINE_V251.runtime.popupBootMs} ms | ${(BASELINE_V251.runtime.popupBootMs / Math.max(popBootMs, 0.001)).toFixed(2)}x | target <10ms: ${popBootMs < 10 ? "PASS" : "FAIL"})`);
}

runBenchmarks().catch((err) => {
  console.error(err);
  process.exit(1);
});
