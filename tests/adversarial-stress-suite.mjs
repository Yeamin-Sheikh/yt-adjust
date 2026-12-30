// =============================================================================
// YT Adjust — Empirical Adversarial Stress Test Suite (v2.6.0)
// =============================================================================
// Tests modular src/ bundles via buildTestBundle() AND validates production
// dist/ bundles (CSP, version parity, payload hygiene, zero test-hook leakage)
// across background, isolated, main, and popup against adversarial inputs,
// corrupted storage, network faults, timeouts, DOM null states, and spoofing.
// =============================================================================

import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { buildTestBundle } from "../scripts/build.mjs";

const rootDir = path.resolve(".");
const backgroundCode = buildTestBundle("src/background/index.js");
const isolatedCode = buildTestBundle("src/content/isolated/index.js");
const mainCode = buildTestBundle("src/content/main/index.js");
const popupCode = buildTestBundle("src/popup/index.js");

let totalTests = 0;
let passedTests = 0;
let failedTests = 0;
const failures = [];

function test(name, fn) {
  totalTests++;
  try {
    fn();
    passedTests++;
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    failedTests++;
    failures.push({ name, err });
    console.error(`  [FAIL] ${name}:`, err.message);
  }
}

async function testAsync(name, fn) {
  totalTests++;
  try {
    await fn();
    passedTests++;
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    failedTests++;
    failures.push({ name, err });
    console.error(`  [FAIL] ${name}:`, err.message);
  }
}

function createIsolatedSandbox(custom = {}) {
  const mockWindow = {
    location: { origin: "https://www.youtube.com", search: "?v=testVideo123", pathname: "/watch" },
    addEventListener: () => {},
    postMessage: () => {},
  };
  mockWindow.window = mockWindow;

  const mockDoc = {
    addEventListener: () => {},
    readyState: "loading",
  };

  return {
    window: mockWindow,
    document: mockDoc,
    console: { warn: () => {}, error: () => {}, log: () => {} },
    crypto: globalThis.crypto,
    TextEncoder: globalThis.TextEncoder,
    AbortController: globalThis.AbortController,
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    URLSearchParams: globalThis.URLSearchParams,
    Map,
    Array,
    Object,
    Set,
    Error,
    Promise,
    DOMException: globalThis.DOMException,
    ...custom,
  };
}

function runIsolated(sandbox) {
  vm.createContext(sandbox);
  vm.runInContext(isolatedCode, sandbox);
  return sandbox.__ytAdjustExports;
}

function runPopup(sandbox) {
  vm.createContext(sandbox);
  vm.runInContext(popupCode, sandbox);
  return sandbox.__ytAdjustExports;
}

function runBackground(sandbox) {
  vm.createContext(sandbox);
  vm.runInContext(backgroundCode, sandbox);
  return sandbox.__ytAdjustExports;
}

function createPopupBaseSandbox(overrides = {}) {
  return {
    document: {
      getElementById: () => null,
      querySelectorAll: () => [],
      querySelector: () => null,
      addEventListener: () => {},
      readyState: "loading",
    },
    window: { addEventListener: () => {} },
    console: { warn: () => {}, error: () => {}, log: () => {} },
    setTimeout: () => 1,
    clearTimeout: () => {},
    Number,
    Boolean,
    String,
    Array,
    Object,
    Set,
    JSON,
    Date,
    parseInt,
    parseFloat,
    ...overrides,
  };
}

console.log("\n=======================================================");
console.log("SUITE 1: src/content/isolated — Storage Failure Resilience");
console.log("=======================================================");

await testAsync("getSettings: falls back to local when sync throws synchronously", async () => {
  const sandbox = createIsolatedSandbox({
    chrome: {
      storage: {
        sync: {
          get: () => {
            throw new Error("Extension context invalidated (sync)");
          },
        },
        local: {
          get: async () => ({ quality: "hd720", volumeStep: 10 }),
        },
      },
    },
  });
  const exp = runIsolated(sandbox);

  const res = await exp.getSettings();
  assert.equal(res.quality, "hd720");
  assert.equal(res.volumeStep, 10);
  assert.equal(res.qualityEnabled, true, "merges missing fields from DEFAULTS");
});

await testAsync("getSettings: falls back to local when sync returns rejected Promise", async () => {
  const sandbox = createIsolatedSandbox({
    chrome: {
      storage: {
        sync: {
          get: async () => {
            throw new Error("Async network sync error");
          },
        },
        local: {
          get: async () => ({ speedStep: 0.5 }),
        },
      },
    },
  });
  const exp = runIsolated(sandbox);

  const res = await exp.getSettings();
  assert.equal(res.speedStep, 0.5);
  assert.equal(res.quality, "hd1080");
});

await testAsync("getSettings: falls back to DEFAULTS when sync and local both throw", async () => {
  const sandbox = createIsolatedSandbox({
    chrome: {
      storage: {
        sync: {
          get: async () => {
            throw new Error("Sync failure");
          },
        },
        local: {
          get: async () => {
            throw new Error("Local failure");
          },
        },
      },
    },
  });
  const exp = runIsolated(sandbox);

  const res = await exp.getSettings();
  assert.deepEqual(res, exp.DEFAULTS);
});

await testAsync("getSettings: handles sync returning undefined", async () => {
  const sandbox = createIsolatedSandbox({
    chrome: {
      storage: {
        sync: { get: async () => undefined },
        local: { get: async () => undefined },
      },
    },
  });
  const exp = runIsolated(sandbox);

  const res = await exp.getSettings();
  assert.deepEqual(res, exp.DEFAULTS);
});

await testAsync("getSettings: handles completely missing chrome global", async () => {
  const sandbox = createIsolatedSandbox();
  delete sandbox.chrome;
  const exp = runIsolated(sandbox);

  const res = await exp.getSettings();
  assert.deepEqual(res, exp.DEFAULTS);
});

console.log("\n=======================================================");
console.log("SUITE 2: src/content/isolated — fetchSegments Network Resilience");
console.log("=======================================================");

await testAsync("fetchSegments: returns [] immediately on invalid input arguments", async () => {
  const exp = runIsolated(createIsolatedSandbox());

  assert.equal((await exp.fetchSegments("", ["sponsor"])).length, 0);
  assert.equal((await exp.fetchSegments(null, ["sponsor"])).length, 0);
  assert.equal((await exp.fetchSegments(12345, ["sponsor"])).length, 0);
  assert.equal((await exp.fetchSegments("testId", [])).length, 0);
  assert.equal((await exp.fetchSegments("testId", null)).length, 0);
  assert.equal((await exp.fetchSegments("testId", "not-array")).length, 0);
});

await testAsync("fetchSegments: handles AbortError (network timeout) cleanly without throw", async () => {
  let warnCalled = false;
  const exp = runIsolated(
    createIsolatedSandbox({
      console: {
        warn: (msg) => {
          if (typeof msg === "string" && msg.includes("timed out")) warnCalled = true;
        },
        error: () => {},
        log: () => {},
      },
      fetch: async () => {
        const err = new Error("The operation was aborted");
        err.name = "AbortError";
        throw err;
      },
    })
  );

  const res = await exp.fetchSegments("timeoutVid", ["sponsor"]);
  assert.equal(res.length, 0);
  assert.equal(warnCalled, true, "should log timeout warning");
});

await testAsync("fetchSegments: handles HTTP 404 response cleanly and caches []", async () => {
  let fetchCallCount = 0;
  const exp = runIsolated(
    createIsolatedSandbox({
      fetch: async () => {
        fetchCallCount++;
        return { status: 404, ok: false };
      },
    })
  );

  const res1 = await exp.fetchSegments("notFoundVid", ["sponsor"]);
  assert.equal(res1.length, 0);
  assert.equal(fetchCallCount, 1);

  const res2 = await exp.fetchSegments("notFoundVid", ["sponsor"]);
  assert.equal(res2.length, 0);
  assert.equal(fetchCallCount, 1, "second call should be served from segmentCache");
});

await testAsync("fetchSegments: handles HTTP 500 server error cleanly", async () => {
  const exp = runIsolated(
    createIsolatedSandbox({
      fetch: async () => ({ status: 500, ok: false }),
    })
  );

  const res = await exp.fetchSegments("serverErrVid", ["sponsor"]);
  assert.equal(res.length, 0);
});

await testAsync("fetchSegments: handles non-array JSON payload safely", async () => {
  let warnCalled = false;
  const exp = runIsolated(
    createIsolatedSandbox({
      console: {
        warn: (msg) => {
          if (typeof msg === "string" && msg.includes("not an array")) warnCalled = true;
        },
        error: () => {},
        log: () => {},
      },
      fetch: async () => ({
        status: 200,
        ok: true,
        json: async () => ({ message: "No segments found object instead of array" }),
      }),
    })
  );

  const res = await exp.fetchSegments("nonArrayVid", ["sponsor"]);
  assert.equal(res.length, 0);
  assert.equal(warnCalled, true, "warns when payload is not an array");
});

await testAsync("fetchSegments: handles malformed JSON parsing syntax error", async () => {
  const exp = runIsolated(
    createIsolatedSandbox({
      fetch: async () => ({
        status: 200,
        ok: true,
        json: async () => {
          throw new SyntaxError("Unexpected token < in JSON at position 0");
        },
      }),
    })
  );

  const res = await exp.fetchSegments("badJsonVid", ["sponsor"]);
  assert.equal(res.length, 0);
});

await testAsync("fetchSegments: correctly filters target videoID and sorts segments defensively", async () => {
  const testVid = "targetVideo1";
  const exp = runIsolated(
    createIsolatedSandbox({
      fetch: async () => ({
        status: 200,
        ok: true,
        json: async () => [
          null,
          { videoID: "otherVideo", segments: [{ segment: [1, 2] }] },
          {
            videoID: testVid,
            segments: [
              { UUID: "seg-3", segment: [45.2, 60.1], category: "sponsor" },
              { UUID: "seg-1", segment: [10.0, 25.5], category: "sponsor" },
              { UUID: "seg-2", segment: [30.0, 40.0], category: "sponsor" },
              null,
              { segment: null },
              { segment: "not-array" },
            ],
          },
        ],
      }),
    })
  );

  const res = await exp.fetchSegments(testVid, ["sponsor"]);
  assert.equal(res.length, 3);
  assert.equal(res[0].UUID, "seg-1");
  assert.equal(res[1].UUID, "seg-2");
  assert.equal(res[2].UUID, "seg-3");
});

await testAsync("fetchSegments: sorts categories in API URL and normalizes cache key order", async () => {
  let fetchCount = 0;
  let capturedUrl = "";
  const exp = runIsolated(
    createIsolatedSandbox({
      fetch: async (url) => {
        fetchCount++;
        capturedUrl = url;
        return {
          status: 200,
          ok: true,
          json: async () => [{ videoID: "normVid", segments: [{ UUID: "1", segment: [0, 5], category: "sponsor" }] }],
        };
      },
    })
  );

  await exp.fetchSegments("normVid", ["selfpromo", "sponsor", "interaction"]);
  assert.equal(fetchCount, 1);
  assert.ok(
    capturedUrl.includes(encodeURIComponent(JSON.stringify(["interaction", "selfpromo", "sponsor"]))),
    "API URL uses deterministically sorted categories for SW/HTTP cache hits"
  );

  const res2 = await exp.fetchSegments("normVid", ["interaction", "sponsor", "selfpromo"]);
  assert.equal(fetchCount, 1, "different category order should match sorted cacheKey");
  assert.equal(res2.length, 1);
});

await testAsync("fetchSegments: deduplicates concurrent in-flight requests for the same cacheKey", async () => {
  let fetchCount = 0;
  const exp = runIsolated(
    createIsolatedSandbox({
      fetch: async () => {
        fetchCount++;
        await new Promise((r) => setTimeout(r, 10));
        return {
          status: 200,
          ok: true,
          json: async () => [{ videoID: "dedupVid", segments: [{ UUID: "u1", segment: [1, 10], category: "sponsor" }] }],
        };
      },
    })
  );

  const [r1, r2] = await Promise.all([
    exp.fetchSegments("dedupVid", ["sponsor"]),
    exp.fetchSegments("dedupVid", ["sponsor"]),
  ]);
  assert.equal(fetchCount, 1, "concurrent calls must share a single network fetch");
  assert.equal(r1.length, 1);
  assert.equal(r2.length, 1);
  assert.equal(r1[0].UUID, "u1");
});

test("setInSegmentCache: updating an existing key at capacity refreshes order without evicting another entry", () => {
  const exp = runIsolated(createIsolatedSandbox());

  for (let i = 0; i < 50; i++) {
    exp.setInSegmentCache(`key-${i}`, []);
  }
  assert.equal(exp.segmentCache.size, 50);

  exp.setInSegmentCache("key-25", [{ segment: [1, 2], UUID: "u", category: "sponsor" }]);
  assert.equal(exp.segmentCache.size, 50);
  assert.equal(exp.segmentCache.has("key-0"), true, "oldest key must not be evicted when updating an existing key");
});

console.log("\n=======================================================");
console.log("SUITE 3: src/popup — DOM Null Safety, Validation & New UX");
console.log("=======================================================");

test("popup: executes without throwing when all DOM elements are null", () => {
  const mockChrome = {
    storage: {
      sync: { get: (defaults, cb) => cb(defaults), set: (_i, cb) => cb?.() },
      local: { get: (defaults, cb) => cb(defaults), set: (_i, cb) => cb?.() },
    },
    runtime: { lastError: undefined },
  };
  runPopup(
    createPopupBaseSandbox({
      document: {
        getElementById: () => null,
        querySelectorAll: () => [],
        querySelector: () => null,
        addEventListener: () => {},
        readyState: "complete",
      },
      chrome: mockChrome,
    })
  );
  assert.ok(true, "initialized cleanly with all null DOM elements");
});

test("popup: loadSettings handles corrupted storage values safely", () => {
  const testCases = [
    { desc: "null stored", data: null },
    { desc: "undefined stored", data: undefined },
    { desc: "empty object stored", data: {} },
    { desc: "corrupted non-number volumeStep", data: { volumeStep: "NaN_string" } },
    { desc: "corrupted negative volumeStep", data: { volumeStep: -50 } },
    { desc: "corrupted non-number speedStep", data: { speedStep: "fast" } },
    { desc: "corrupted non-array sponsorblockCategories", data: { sponsorblockCategories: "all" } },
    { desc: "null sponsorblockCategories", data: { sponsorblockCategories: null } },
    { desc: "corrupted non-boolean pipEnabled", data: { pipEnabled: "invalid_bool" } },
    { desc: "corrupted non-boolean pipAutoOnTabSwitch", data: { pipAutoOnTabSwitch: 9999 } },
  ];

  for (const tc of testCases) {
    const exp = runPopup(
      createPopupBaseSandbox({
        document: {
          getElementById: (id) => ({
            id,
            value: "",
            checked: false,
            textContent: "",
            style: {},
            addEventListener: () => {},
          }),
          querySelectorAll: () => [{ value: "sponsor", checked: false, addEventListener: () => {} }],
          querySelector: () => null,
          addEventListener: () => {},
          readyState: "loading",
        },
        chrome: {
          storage: { sync: { get: (_d, cb) => cb(tc.data) } },
          runtime: { lastError: undefined },
        },
      })
    );

    exp.cacheElements();
    assert.doesNotThrow(() => {
      exp.loadSettings();
    }, `Failed on ${tc.desc}`);
  }
});

test("popup: volumeStep input validation rejects non-finite and out-of-range numbers", () => {
  const savedSettings = {};
  const listeners = {};
  const mockVolumeStepEl = {
    value: "5",
    addEventListener: (event, handler) => {
      listeners[event] = handler;
    },
  };

  const exp = runPopup(
    createPopupBaseSandbox({
      document: {
        getElementById: (id) => (id === "volumeStep" ? mockVolumeStepEl : { style: {}, addEventListener: () => {} }),
        querySelectorAll: () => [],
        querySelector: () => null,
        addEventListener: () => {},
        readyState: "loading",
      },
      chrome: {
        storage: { sync: { set: (items, cb) => { Object.assign(savedSettings, items); cb?.(); } } },
        runtime: { lastError: undefined },
      },
    })
  );

  exp.cacheElements();
  exp.attachListeners();
  assert.ok(listeners["change"], "volumeStep change listener attached");

  listeners["change"]({ target: { value: "invalid" } });
  assert.equal(savedSettings.volumeStep, undefined, "invalid string not saved");
  listeners["change"]({ target: { value: "0" } });
  assert.equal(savedSettings.volumeStep, undefined, "0 is out of bounds [1..10]");
  listeners["change"]({ target: { value: "11" } });
  assert.equal(savedSettings.volumeStep, undefined, "11 is out of bounds [1..10]");
  listeners["change"]({ target: { value: "8" } });
  assert.equal(savedSettings.volumeStep, 8, "valid step 8 saved");
});

test("popup: speedStep input validation rejects <= 0 or non-finite values", () => {
  const savedSettings = {};
  const listeners = {};
  const mockSpeedStepEl = {
    value: "0.25",
    addEventListener: (event, handler) => {
      listeners[event] = handler;
    },
  };

  const exp = runPopup(
    createPopupBaseSandbox({
      document: {
        getElementById: (id) => (id === "speedStep" ? mockSpeedStepEl : { style: {}, addEventListener: () => {} }),
        querySelectorAll: () => [],
        querySelector: () => null,
        addEventListener: () => {},
        readyState: "loading",
      },
      chrome: {
        storage: { sync: { set: (items, cb) => { Object.assign(savedSettings, items); cb?.(); } } },
        runtime: { lastError: undefined },
      },
    })
  );

  exp.cacheElements();
  exp.attachListeners();
  assert.ok(listeners["change"], "speedStep change listener attached");

  listeners["change"]({ target: { value: "invalid" } });
  assert.equal(savedSettings.speedStep, undefined);
  listeners["change"]({ target: { value: "-0.5" } });
  assert.equal(savedSettings.speedStep, undefined);
  listeners["change"]({ target: { value: "0" } });
  assert.equal(savedSettings.speedStep, undefined);
  listeners["change"]({ target: { value: "0.5" } });
  assert.equal(savedSettings.speedStep, 0.5);
});

test("popup: pipEnabled toggle saves setting and updates pipSettings visibility", () => {
  const savedSettings = {};
  const listeners = {};
  const mockPipSettings = { style: { opacity: "1", pointerEvents: "auto" } };
  const mockPipCheckbox = {
    id: "pipEnabled",
    checked: true,
    addEventListener: (type, cb) => {
      listeners[type] = cb;
    },
  };

  const exp = runPopup(
    createPopupBaseSandbox({
      document: {
        getElementById: (id) => {
          if (id === "pipEnabled") return mockPipCheckbox;
          if (id === "pipSettings") return mockPipSettings;
          return null;
        },
        querySelectorAll: () => [],
        querySelector: () => null,
        addEventListener: () => {},
        readyState: "loading",
      },
      chrome: {
        storage: { sync: { set: (items, cb) => { Object.assign(savedSettings, items); cb?.(); } } },
        runtime: { lastError: undefined },
      },
    })
  );

  exp.cacheElements();
  exp.attachListeners();
  assert.ok(listeners["change"], "pipEnabled change listener attached");

  listeners["change"]({ target: { checked: false } });
  assert.strictEqual(savedSettings.pipEnabled, false);
  assert.strictEqual(mockPipSettings.style.opacity, "0.5");
  assert.strictEqual(mockPipSettings.style.pointerEvents, "none");

  listeners["change"]({ target: { checked: true } });
  assert.strictEqual(savedSettings.pipEnabled, true);
  assert.strictEqual(mockPipSettings.style.opacity, "1");
  assert.strictEqual(mockPipSettings.style.pointerEvents, "auto");
});

test("popup: pipAutoOnTabSwitch toggle saves setting", () => {
  const savedSettings = {};
  const listeners = {};
  const mockCheckbox = {
    id: "pipAutoOnTabSwitch",
    checked: true,
    addEventListener: (type, cb) => {
      listeners[type] = cb;
    },
  };

  const exp = runPopup(
    createPopupBaseSandbox({
      document: {
        getElementById: (id) => (id === "pipAutoOnTabSwitch" ? mockCheckbox : null),
        querySelectorAll: () => [],
        querySelector: () => null,
        addEventListener: () => {},
        readyState: "loading",
      },
      chrome: {
        storage: { sync: { set: (items, cb) => { Object.assign(savedSettings, items); cb?.(); } } },
        runtime: { lastError: undefined },
      },
    })
  );

  exp.cacheElements();
  exp.attachListeners();
  listeners["change"]({ target: { checked: false } });
  assert.strictEqual(savedSettings.pipAutoOnTabSwitch, false);
  listeners["change"]({ target: { checked: true } });
  assert.strictEqual(savedSettings.pipAutoOnTabSwitch, true);
});

test("popup: applySettings clamps out-of-range values and toggleVisibility sets inert", () => {
  const elementsMap = {};
  const exp = runPopup(
    createPopupBaseSandbox({
      document: {
        getElementById: (id) => {
          if (!elementsMap[id]) {
            elementsMap[id] = {
              id,
              value: "",
              checked: false,
              textContent: "",
              inert: false,
              attrs: {},
              style: {},
              setAttribute(k, v) {
                this.attrs[k] = v;
              },
              addEventListener: () => {},
            };
          }
          return elementsMap[id];
        },
        querySelectorAll: () => [],
        querySelector: () => null,
        addEventListener: () => {},
        readyState: "loading",
      },
      chrome: {
        storage: {
          sync: {
            get: (_d, cb) =>
              cb({
                quality: "9999p_invalid",
                volumeStep: 99,
                speedStep: 7.77,
                qualityEnabled: false,
              }),
          },
        },
        runtime: { lastError: undefined },
      },
    })
  );

  exp.cacheElements();
  exp.loadSettings();

  assert.equal(elementsMap["qualitySelect"].value, "hd1080", "invalid quality falls back to DEFAULT_SETTINGS.quality");
  assert.equal(elementsMap["volumeStep"].value, "5", "out-of-range volumeStep 99 falls back to 5");
  assert.equal(elementsMap["speedStep"].value, "0.25", "unrecognized speedStep 7.77 falls back to 0.25");
  assert.equal(elementsMap["qualitySelect"].inert, true, "disabled control sets inert = true");
  assert.equal(elementsMap["qualitySelect"].attrs["aria-disabled"], "true", "disabled control sets aria-disabled = true");
});

test("popup: saveSetting mirrors writes to both chrome.storage.sync and chrome.storage.local", () => {
  const syncSaved = {};
  const localSaved = {};
  const exp = runPopup(
    createPopupBaseSandbox({
      chrome: {
        storage: {
          sync: { set: (items, cb) => { Object.assign(syncSaved, items); cb?.(); } },
          local: { set: (items, cb) => { Object.assign(localSaved, items); cb?.(); } },
        },
        runtime: { lastError: undefined },
      },
    })
  );

  exp.saveSetting("quality", "highres");
  assert.equal(syncSaved.quality, "highres", "saved to chrome.storage.sync");
  assert.equal(localSaved.quality, "highres", "mirrored to chrome.storage.local for Helium parity");
});

test("popup: volumeBoostLevel validation, resetDefaults, and Undo toast snapshot recovery", () => {
  let syncSaved = {};
  let localSaved = {};
  let localStore = {};

  const elementsMap = {
    qualityEnabled: { checked: false, style: {}, addEventListener: () => {} },
    qualitySelect: { value: "large", style: {}, addEventListener: () => {} },
    volumeBoostEnabled: { checked: false, style: {}, addEventListener: () => {} },
    volumeBoostLevel: { value: "3", style: {}, addEventListener: () => {} },
    resetDefaultsBtn: { textContent: "Reset", classList: { add() {}, remove() {} }, addEventListener: () => {} },
    popupToast: { hidden: true, addEventListener: () => {} },
    popupToastText: { textContent: "" },
    popupToastUndoBtn: { hidden: true, addEventListener: () => {} },
  };

  const exp = runPopup(
    createPopupBaseSandbox({
      document: {
        getElementById: (id) => elementsMap[id] || null,
        querySelectorAll: () => [],
        querySelector: () => null,
        addEventListener: () => {},
        readyState: "loading",
      },
      localStorage: {
        getItem: (k) => localStore[k] || null,
        setItem: (k, v) => {
          localStore[k] = v;
        },
      },
      chrome: {
        storage: {
          sync: { set: (items, cb) => { Object.assign(syncSaved, items); cb?.(); } },
          local: { set: (items, cb) => { Object.assign(localSaved, items); cb?.(); } },
        },
        runtime: { lastError: undefined },
      },
    })
  );

  exp.cacheElements();
  exp.applySettings({ ...exp.DEFAULT_SETTINGS, volumeBoostLevel: 99, quality: "large" });
  assert.equal(elementsMap.volumeBoostLevel.value, "1.5", "invalid volumeBoostLevel falls back to 1.5");

  exp.applySettings({ ...exp.DEFAULT_SETTINGS, volumeBoostLevel: 3, quality: "large", qualityEnabled: false });
  assert.equal(elementsMap.volumeBoostLevel.value, "3", "valid volumeBoostLevel (300%) applied");
  assert.equal(elementsMap.qualitySelect.value, "large");

  // Reset defaults -> shows Undo toast
  exp.resetDefaults();
  assert.equal(elementsMap.qualitySelect.value, "hd1080", "resetDefaults restores qualitySelect to hd1080");
  assert.equal(elementsMap.qualityEnabled.checked, true, "resetDefaults restores qualityEnabled to true");
  assert.equal(elementsMap.volumeBoostLevel.value, "1.5", "resetDefaults restores volumeBoostLevel to 1.5");
  assert.equal(syncSaved.quality, "hd1080");
  assert.equal(localSaved.volumeBoostLevel, 1.5);
  assert.equal(elementsMap.popupToast.hidden, false, "Undo toast is visible after resetDefaults");
  assert.equal(elementsMap.popupToastUndoBtn.hidden, false, "Undo action button is shown");

  // Click Undo -> restores exact prior snapshot (quality: large, qualityEnabled: false, boost: 3)
  const undone = exp.undoLastReset();
  assert.equal(undone, true, "undoLastReset returns true when snapshot exists");
  assert.equal(elementsMap.qualitySelect.value, "large", "Undo restores prior quality");
  assert.equal(elementsMap.qualityEnabled.checked, false, "Undo restores prior qualityEnabled");
  assert.equal(elementsMap.volumeBoostLevel.value, "3", "Undo restores prior volumeBoostLevel");
  assert.equal(syncSaved.quality, "large", "Undo persists restored settings back to sync storage");
  assert.equal(exp.undoLastReset(), false, "Second undo is a no-op once snapshot is consumed");
});

test("popup: live active-module counter, master Paused state, and slider CSS custom properties", () => {
  const sliderProps = {};
  const sliderAttrs = {};
  const activeCountText = { textContent: "" };
  const activeCountPill = {
    classes: new Set(),
    classList: {
      add(c) { activeCountPill.classes.add(c); },
      remove(c) { activeCountPill.classes.delete(c); },
    },
  };
  const mainContentAttrs = {};
  const mainContent = { setAttribute: (k, v) => { mainContentAttrs[k] = v; } };
  const volumeStep = {
    min: "1",
    max: "10",
    value: "5",
    style: { setProperty: (k, v) => { sliderProps[k] = v; } },
    setAttribute: (k, v) => { sliderAttrs[k] = v; },
    addEventListener: () => {},
  };
  const volumeStepValue = { textContent: "" };
  const elementsMap = { activeCountText, activeCountPill, mainContent, volumeStep, volumeStepValue };

  const exp = runPopup(
    createPopupBaseSandbox({
      document: {
        getElementById: (id) => elementsMap[id] || null,
        querySelectorAll: () => [],
        querySelector: () => null,
        addEventListener: () => {},
        readyState: "loading",
      },
      chrome: {
        storage: {
          sync: { set: (_i, cb) => cb?.() },
          local: { set: (_i, cb) => cb?.() },
        },
        runtime: { lastError: undefined },
      },
    })
  );

  exp.cacheElements();
  exp.applySettings({ ...exp.DEFAULT_SETTINGS, volumeStep: 8 });
  assert.equal(activeCountText.textContent, "7/8 on", "default settings show 7/8 active modules");
  assert.equal(sliderProps["--control-value"], "8", "slider syncs --control-value custom property");
  assert.equal(sliderAttrs["aria-valuetext"], "8% per scroll tick", "slider syncs accessible aria-valuetext");

  exp.saveSetting("pauseOtherTabsEnabled", true);
  assert.equal(activeCountText.textContent, "8/8 on", "enabling 8th module updates telemetry pill immediately");

  // Master pause switch
  exp.saveSetting("extensionEnabled", false);
  assert.equal(activeCountText.textContent, "Paused", "master pause displays 'Paused'");
  assert.equal(activeCountPill.classes.has("is-paused"), true, "adds is-paused class");
  assert.equal(mainContentAttrs["data-paused"], "true", "marks mainContent data-paused='true'");

  exp.saveSetting("extensionEnabled", true);
  assert.equal(activeCountText.textContent, "8/8 on", "resuming master switch restores 8/8 on");
  assert.equal(activeCountPill.classes.has("is-paused"), false);
});

test("popup: 3-tab roving tabindex keyboard navigation (ArrowRight, ArrowLeft, Home, End)", () => {
  const panels = {
    "panel-controls": { hidden: false },
    "panel-sponsorblock": { hidden: true },
    "panel-shortcuts": { hidden: true },
  };
  const makeTab = (id, panel, selected) => ({
    id,
    dataset: { panel },
    attrs: { "aria-selected": String(selected), tabindex: selected ? "0" : "-1" },
    focused: false,
    setAttribute(k, v) { this.attrs[k] = v; },
    getAttribute(k) { return this.attrs[k] || null; },
    focus() { this.focused = true; },
    closest(sel) { return sel === '[role="tab"]' ? this : null; },
  });
  const tabs = [
    makeTab("tab-controls", "panel-controls", true),
    makeTab("tab-sponsorblock", "panel-sponsorblock", false),
    makeTab("tab-shortcuts", "panel-shortcuts", false),
  ];
  const listeners = {};
  const tablist = {
    querySelectorAll: () => tabs,
    addEventListener: (type, fn) => { listeners[type] = fn; },
  };

  const exp = runPopup(
    createPopupBaseSandbox({
      document: {
        getElementById: (id) => panels[id] || null,
        querySelectorAll: () => [],
        querySelector: () => null,
        addEventListener: () => {},
        readyState: "loading",
      },
    })
  );

  const ctrl = exp.initTabs(tablist);
  assert.equal(ctrl.getActiveTabId(), "tab-controls");

  // ArrowRight -> SponsorBlock
  listeners.keydown({ key: "ArrowRight", target: tabs[0], preventDefault() {} });
  assert.equal(ctrl.getActiveTabId(), "tab-sponsorblock");
  assert.equal(tabs[1].attrs["aria-selected"], "true");
  assert.equal(tabs[1].attrs["tabindex"], "0");
  assert.equal(tabs[0].attrs["tabindex"], "-1");
  assert.equal(tabs[1].focused, true);
  assert.equal(panels["panel-sponsorblock"].hidden, false);
  assert.equal(panels["panel-controls"].hidden, true);

  // End -> Shortcuts
  listeners.keydown({ key: "End", target: tabs[1], preventDefault() {} });
  assert.equal(ctrl.getActiveTabId(), "tab-shortcuts");
  assert.equal(panels["panel-shortcuts"].hidden, false);

  // ArrowRight wraps to Controls
  listeners.keydown({ key: "ArrowRight", target: tabs[2], preventDefault() {} });
  assert.equal(ctrl.getActiveTabId(), "tab-controls");
  assert.equal(panels["panel-controls"].hidden, false);

  // ArrowLeft wraps back to Shortcuts
  listeners.keydown({ key: "ArrowLeft", target: tabs[0], preventDefault() {} });
  assert.equal(ctrl.getActiveTabId(), "tab-shortcuts");

  // Home -> Controls
  listeners.keydown({ key: "Home", target: tabs[2], preventDefault() {} });
  assert.equal(ctrl.getActiveTabId(), "tab-controls");
});

test("popup: JSON Export/Import backup round-trip and adversarial payload rejection", () => {
  const exp = runPopup(createPopupBaseSandbox());

  const customSettings = {
    ...exp.DEFAULT_SETTINGS,
    quality: "hd1440",
    volumeStep: 7,
    volumeBoostLevel: 2,
    sponsorblockCategories: ["sponsor", "intro"],
    pauseOtherTabsEnabled: true,
  };
  const serialized = exp.serializeSettingsBackup(customSettings);
  const parsed = exp.parseSettingsBackup(serialized);
  assert.equal(parsed.ok, true, "valid serialized backup parses cleanly");
  assert.equal(parsed.settings.quality, "hd1440");
  assert.equal(parsed.settings.volumeStep, 7);
  assert.equal(parsed.settings.volumeBoostLevel, 2);
  assert.deepEqual(parsed.settings.sponsorblockCategories, ["sponsor", "intro"]);
  assert.equal(parsed.settings.pauseOtherTabsEnabled, true);

  // Reject malformed / hostile / unrelated JSON inputs
  assert.equal(exp.parseSettingsBackup("").ok, false);
  assert.equal(exp.parseSettingsBackup("{bad json").ok, false);
  assert.equal(exp.parseSettingsBackup("[]").ok, false);
  assert.equal(exp.parseSettingsBackup('{"unrelated":true}').ok, false);

  // Sanitizes out-of-range fields inside otherwise valid backup
  const clamped = exp.parseSettingsBackup(JSON.stringify({ quality: "9999p", volumeStep: 999, volumeBoostLevel: 42 }));
  assert.equal(clamped.ok, true);
  assert.equal(clamped.settings.quality, "hd1080");
  assert.equal(clamped.settings.volumeStep, 5);
  assert.equal(clamped.settings.volumeBoostLevel, 1.5);
});

console.log("\n=======================================================");
console.log("SUITE 4: Cross-World IPC, Live Remote, Stats & dist/ Integrity");
console.log("=======================================================");

await testAsync("isolated: rejects postMessage with mismatched origin/source/data", async () => {
  let messageHandler = null;
  const messagesSent = [];
  const mockWindow = {
    location: { origin: "https://www.youtube.com", search: "?v=testVideo123", pathname: "/watch" },
    addEventListener: (type, handler) => {
      if (type === "message") messageHandler = handler;
    },
    postMessage: (data, targetOrigin) => {
      messagesSent.push({ data, targetOrigin });
    },
  };
  mockWindow.window = mockWindow;

  runIsolated(
    createIsolatedSandbox({
      window: mockWindow,
      chrome: {
        storage: {
          sync: { get: async () => ({}) },
          local: { get: async () => ({}) },
        },
      },
    })
  );

  assert.ok(messageHandler, "message handler registered");
  // Wait for document_start initialize() broadcast to flush, then reset counter
  await new Promise((r) => setTimeout(r, 10));
  messagesSent.length = 0;

  // Spoofed origin
  messageHandler({
    source: mockWindow,
    origin: "https://malicious-attacker.com",
    data: { source: "yt-adjust-main", type: "REQUEST_SETTINGS" },
  });
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(messagesSent.length, 0, "must reject mismatched origin");

  // Iframe source
  messageHandler({
    source: { not: "window" },
    origin: "https://www.youtube.com",
    data: { source: "yt-adjust-main", type: "REQUEST_SETTINGS" },
  });
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(messagesSent.length, 0, "must reject iframe/other window source");

  // Wrong source tag
  messageHandler({
    source: mockWindow,
    origin: "https://www.youtube.com",
    data: { source: "youtube-native-packet", type: "REQUEST_SETTINGS" },
  });
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(messagesSent.length, 0, "must reject non yt-adjust-main source tag");

  // Primitive data
  messageHandler({
    source: mockWindow,
    origin: "https://www.youtube.com",
    data: "malicious-string",
  });
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(messagesSent.length, 0, "must reject primitive data");

  // Legitimate request
  messageHandler({
    source: mockWindow,
    origin: "https://www.youtube.com",
    data: { source: "yt-adjust-main", type: "REQUEST_SETTINGS" },
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(messagesSent.length, 1, "accepts legitimate request");
  assert.equal(messagesSent[0].targetOrigin, "https://www.youtube.com");
  assert.equal(messagesSent[0].data.source, "yt-adjust-isolated");
  assert.equal(messagesSent[0].data.type, "SETTINGS_UPDATE");
});

test("main: message listener validates origin, source, and corrupted payload safely", () => {
  let messageHandler = null;
  const mockWindow = {
    location: { origin: "https://www.youtube.com", pathname: "/watch", search: "?v=test" },
    addEventListener: (type, handler) => {
      if (type === "message") messageHandler = handler;
    },
    removeEventListener: () => {},
    postMessage: () => {},
  };
  mockWindow.window = mockWindow;

  const mockDoc = {
    addEventListener: () => {},
    removeEventListener: () => {},
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => ({ style: {}, appendChild: () => {}, setAttribute: () => {} }),
    body: { appendChild: () => {} },
  };

  const sandbox = {
    window: mockWindow,
    location: mockWindow.location,
    document: mockDoc,
    console: { warn: () => {}, error: () => {}, log: () => {} },
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    URLSearchParams: globalThis.URLSearchParams,
    Set,
    Math,
  };
  vm.createContext(sandbox);
  vm.runInContext(mainCode, sandbox);

  assert.ok(messageHandler, "message handler registered in main");

  assert.doesNotThrow(() => {
    messageHandler({
      source: mockWindow,
      origin: "https://evil.org",
      data: { source: "yt-adjust-isolated", type: "SETTINGS_UPDATE", payload: null },
    });
    messageHandler({
      source: mockWindow,
      origin: "https://www.youtube.com",
      data: { source: "other-script", type: "SETTINGS_UPDATE", payload: null },
    });
    messageHandler({ source: mockWindow, origin: "https://www.youtube.com", data: null });
    messageHandler({ source: mockWindow, origin: "https://www.youtube.com", data: "string-packet" });
    messageHandler({
      source: mockWindow,
      origin: "https://www.youtube.com",
      data: {
        source: "yt-adjust-isolated",
        type: "SEGMENTS_UPDATE",
        payload: { videoId: 12345, segments: "not-an-array" },
      },
    });
  });
});

await testAsync("isolated <-> main <-> popup: GET_TAB_STATE and TAB_ACTION live remote relay works end-to-end", async () => {
  let isoRuntimeListener = null;
  let isoWinMsg = null;
  let mainWinMsg = null;

  // Shared mock postMessage bus between isolated and main sandboxes
  const sharedWin = {
    location: { origin: "https://www.youtube.com", pathname: "/watch", search: "?v=liveVid123" },
    addEventListener: () => {},
    removeEventListener: () => {},
    postMessage: (data) => {
      if (data && data.source === "yt-adjust-isolated" && mainWinMsg) {
        mainWinMsg({ source: mainWin, origin: "https://www.youtube.com", data });
      } else if (data && data.source === "yt-adjust-main" && isoWinMsg) {
        isoWinMsg({ source: isoWin, origin: "https://www.youtube.com", data });
      }
    },
  };
  const isoWin = {
    ...sharedWin,
    addEventListener: (t, fn) => { if (t === "message") isoWinMsg = fn; },
  };
  isoWin.window = isoWin;

  const mainWin = {
    ...sharedWin,
    addEventListener: (t, fn) => { if (t === "message") mainWinMsg = fn; },
  };
  mainWin.window = mainWin;

  // Mock watch page video + player in main sandbox
  const mockVideo = {
    tagName: "VIDEO",
    dataset: {},
    style: {},
    attributes: new Map(),
    setAttribute() {},
    removeAttribute() {},
    closest: () => null,
    playbackRate: 1.0,
    defaultPlaybackRate: 1.0,
    volume: 0.8,
    muted: false,
    paused: false,
    duration: 300,
    currentTime: 20,
    isConnected: true,
    addEventListener: () => {},
    removeEventListener: () => {},
    pause() { this.paused = true; },
    play: async () => {},
  };
  const mockPlayer = {
    id: "movie_player",
    isConnected: true,
    style: {},
    appendChild() {},
    closest: () => null,
    classList: { contains: () => false },
    getVideoData: () => ({ video_id: "liveVid123", title: "Live Test Video" }),
    getPlaybackQuality: () => "hd1080",
    getPlaybackQualityLabel: () => "1080p",
    getAvailableQualityLevels: () => ["hd1080", "hd720", "auto"],
    getVolume: () => 80,
    isMuted: () => false,
    addEventListener: () => {},
    querySelector: (sel) => (sel.includes("video") ? mockVideo : null),
  };

  const mainDoc = {
    title: "Live Test Video - YouTube",
    pictureInPictureElement: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    getElementById: (id) => (id === "movie_player" ? mockPlayer : null),
    querySelector: (sel) => (sel.includes("video") ? mockVideo : null),
    querySelectorAll: () => [],
    createElement: () => ({ style: {}, classList: { add() {}, remove() {}, toggle() {} }, appendChild: () => {}, setAttribute: () => {}, addEventListener: () => {} }),
    head: { appendChild: () => {} },
    body: { appendChild: () => {} },
  };

  const mainSandbox = {
    window: mainWin,
    location: mainWin.location,
    document: mainDoc,
    console: { warn: () => {}, error: () => {}, log: () => {} },
    setTimeout, clearTimeout, setInterval: () => 0, clearInterval: () => {},
    URLSearchParams, Set, Math, Promise, Number, Boolean, String, Array, Object, Date,
  };
  vm.createContext(mainSandbox);
  vm.runInContext(mainCode, mainSandbox);

  runIsolated(
    createIsolatedSandbox({
      window: isoWin,
      chrome: {
        runtime: {
          id: "test-ext-id",
          onMessage: { addListener: (fn) => { isoRuntimeListener = fn; } },
        },
        storage: {
          sync: { get: async () => ({}) },
          local: { get: async () => ({}) },
        },
      },
    })
  );

  assert.equal(typeof isoRuntimeListener, "function", "isolated.js registers runtime.onMessage");

  // 1. GET_TAB_STATE returns live player telemetry
  const stateResp = await new Promise((resolve) => {
    const keepOpen = isoRuntimeListener({ type: "GET_TAB_STATE" }, {}, resolve);
    assert.equal(keepOpen, true);
  });
  assert.equal(stateResp.ok, true);
  assert.equal(stateResp.state.onWatchPage, true);
  assert.equal(stateResp.state.title, "Live Test Video");
  assert.equal(stateResp.state.qualityLabel, "1080p");
  assert.equal(stateResp.state.playbackRate, 1.0);

  // 2. TAB_ACTION SET_SPEED updates playbackRate immediately and returns updated state
  const actionResp = await new Promise((resolve) => {
    const keepOpen = isoRuntimeListener({ type: "TAB_ACTION", action: "SET_SPEED", value: 1.5 }, {}, resolve);
    assert.equal(keepOpen, true);
  });
  assert.equal(actionResp.ok, true);
  assert.equal(mockVideo.playbackRate, 1.5, "TAB_ACTION SET_SPEED updates video.playbackRate");
  assert.equal(actionResp.state.playbackRate, 1.5, "TAB_ACTION returns refreshed state");
});

await testAsync("isolated: ytAdjustStats persists skip/undo deltas clamped >= 0 and never triggers SETTINGS_UPDATE", async () => {
  let isoWinMsg = null;
  let onChangedHandler = null;
  const localStore = {};
  const settingsBroadcasts = [];

  const mockWindow = {
    location: { origin: "https://www.youtube.com", search: "?v=statsVid", pathname: "/watch" },
    addEventListener: (t, fn) => { if (t === "message") isoWinMsg = fn; },
    postMessage: (data) => {
      if (data && data.type === "SETTINGS_UPDATE") settingsBroadcasts.push(data.payload);
    },
  };
  mockWindow.window = mockWindow;

  runIsolated(
    createIsolatedSandbox({
      window: mockWindow,
      chrome: {
        runtime: { id: "test-ext-id" },
        storage: {
          sync: { get: async () => ({}) },
          local: {
            get: async (key) => (typeof key === "string" ? { [key]: localStore[key] } : { ...localStore }),
            set: async (obj) => {
              Object.assign(localStore, obj);
              if (onChangedHandler) {
                const changes = {};
                for (const [k, v] of Object.entries(obj)) changes[k] = { newValue: v };
                onChangedHandler(changes, "local");
              }
            },
          },
          onChanged: { addListener: (fn) => { onChangedHandler = fn; } },
        },
      },
    })
  );

  await new Promise((r) => setTimeout(r, 15));
  settingsBroadcasts.length = 0;

  // Report skip (+1, +24.5s)
  isoWinMsg({
    source: mockWindow,
    origin: "https://www.youtube.com",
    data: { source: "yt-adjust-main", type: "STAT_SEGMENT_SKIPPED", deltaCount: 1, deltaSeconds: 24.5, category: "sponsor" },
  });
  await new Promise((r) => setTimeout(r, 15));
  assert.deepEqual(localStore.ytAdjustStats, { skipsCount: 1, secondsSaved: 24.5 });

  // Report undo (-1, -24.5s) + extra underflow check (-5, -999s) -> clamped at 0
  isoWinMsg({
    source: mockWindow,
    origin: "https://www.youtube.com",
    data: { source: "yt-adjust-main", type: "STAT_SEGMENT_SKIPPED", deltaCount: -5, deltaSeconds: -999, category: "sponsor" },
  });
  await new Promise((r) => setTimeout(r, 15));
  assert.deepEqual(localStore.ytAdjustStats, { skipsCount: 0, secondsSaved: 0 });
  assert.equal(settingsBroadcasts.length, 0, "ytAdjustStats local writes must NEVER trigger SETTINGS_UPDATE");
});

await testAsync("MV3 Cross-Origin Isolation + SW videoId filtering: fetchSegments routes via SW and returns only target video", async () => {
  let frameFetchCalled = false;
  const sentMessages = [];
  let bgMessageListener = null;

  const bgExp = runBackground({
    chrome: {
      runtime: { onMessage: { addListener: (fn) => { bgMessageListener = fn; } } },
    },
    fetch: async (url, opts) => {
      assert.ok(url.startsWith("https://sponsor.ajay.app/api/skipSegments/"), "background fetches SponsorBlock endpoint");
      assert.equal(opts.credentials, "omit", "background omits credentials");
      return {
        ok: true,
        status: 200,
        json: async () => [
          { videoID: "otherVidA", segments: [{ segment: [1, 5], category: "sponsor", UUID: "u-a" }] },
          { videoID: "6C1l1M5Q49w", segments: [{ segment: [12.5, 42.0], category: "sponsor", UUID: "sb-uuid-1" }] },
          { videoID: "otherVidB", segments: [{ segment: [20, 40], category: "sponsor", UUID: "u-b" }] },
        ],
      };
    },
    AbortController: globalThis.AbortController,
    setTimeout, clearTimeout, Boolean, String, Map, Promise,
  });
  assert.equal(typeof bgMessageListener, "function");

  // Direct test of videoId filtering on full 3-video bucket
  let lastSwResp = null;
  const isoExp = runIsolated(
    createIsolatedSandbox({
      fetch: async () => {
        frameFetchCalled = true;
        throw new Error("Frame fetch must never run");
      },
      chrome: {
        runtime: {
          id: "test-ext-id",
          sendMessage: (msg) =>
            new Promise((resolve) => {
              sentMessages.push(msg);
              const keepOpen = bgMessageListener(msg, {}, (res) => {
                lastSwResp = res;
                resolve(res);
              });
              assert.equal(keepOpen, true, "listener returns true to keep channel open");
            }),
        },
      },
    })
  );

  const segments = await isoExp.fetchSegments("6C1l1M5Q49w", ["sponsor", "selfpromo"]);
  assert.equal(frameFetchCalled, false);
  assert.equal(sentMessages.length, 1);
  assert.equal(sentMessages[0].type, "FETCH_SPONSORBLOCK");
  assert.equal(sentMessages[0].videoId, "6C1l1M5Q49w", "isolated sends videoId for SW filtering");
  assert.equal(lastSwResp.data.length, 1, "SW filters 3-video bucket down to 1 matching entry over IPC");
  assert.equal(segments.length, 1);
  assert.deepEqual(Array.from(segments[0].segment), [12.5, 42.0]);

  const blockedRes = await bgExp.handleSponsorBlockFetch("https://evil.example.com/api");
  assert.equal(blockedRes.ok, false);
  assert.equal(blockedRes.error, "InvalidUrlError");
});

await testAsync("isolated getSettings: caches in memory and refreshes when forceRefresh=true", async () => {
  let syncReadCount = 0;
  let storedQuality = "hd1080";
  const exp = runIsolated(
    createIsolatedSandbox({
      chrome: {
        storage: {
          sync: {
            get: async () => {
              syncReadCount++;
              return { quality: storedQuality, volumeBoostLevel: 2 };
            },
          },
        },
      },
    })
  );

  const first = await exp.getSettings();
  assert.equal(first.quality, "hd1080");
  assert.equal(first.volumeBoostLevel, 2);
  const readsAfterFirst = syncReadCount;

  storedQuality = "highres";
  const second = await exp.getSettings();
  assert.equal(second.quality, "hd1080", "second call returns cached settings without hitting storage");
  assert.equal(syncReadCount, readsAfterFirst);

  const refreshed = await exp.getSettings(true);
  assert.equal(refreshed.quality, "highres", "forceRefresh=true reloads updated storage value");
  assert.equal(syncReadCount, readsAfterFirst + 1);
});

await testAsync("background: deduplicates concurrent SB fetches, caches full bucket for cross-video reuse, skips discarded/non-watch tabs", async () => {
  let networkFetchCount = 0;
  const cacheStore = new Map();
  const messagedTabIds = [];
  let bgMessageListener = null;

  const mockCaches = {
    open: async () => ({
      match: async (url) => cacheStore.get(url) || null,
      put: async (url, res) => { cacheStore.set(url, res); },
      delete: async (url) => { cacheStore.delete(url); },
      keys: async () => Array.from(cacheStore.keys()),
    }),
  };

  class MockResponse {
    constructor(body, init = {}) {
      this._body = body;
      this.status = init.status || 200;
      const hdrs = init.headers || {};
      this.headers = { get: (k) => hdrs[k] || null };
    }
    async json() { return JSON.parse(this._body); }
  }

  const bgExp = runBackground({
    caches: mockCaches,
    Response: MockResponse,
    chrome: {
      runtime: {
        lastError: undefined,
        onMessage: { addListener: (fn) => { bgMessageListener = fn; } },
      },
      tabs: {
        query: async () => [
          { id: 1, discarded: false, url: "https://www.youtube.com/watch?v=aaa" },
          { id: 2, discarded: true, url: "https://www.youtube.com/watch?v=bbb" },
          { id: 3, discarded: false, url: "https://www.youtube.com/watch?v=ccc" },
          { id: 4, discarded: false, url: "https://www.youtube.com/" }, // Non-watch tab skipped!
        ],
        sendMessage: async (tabId) => {
          messagedTabIds.push(tabId);
        },
      },
    },
    fetch: async () => {
      networkFetchCount++;
      await new Promise((r) => setTimeout(r, 15));
      return {
        ok: true,
        status: 200,
        json: async () => [
          { videoID: "abc12345678", segments: [{ segment: [5, 20], category: "sponsor", UUID: "u1" }] },
          { videoID: "xyz98765432", segments: [{ segment: [30, 50], category: "sponsor", UUID: "u2" }] },
        ],
      };
    },
    AbortController: globalThis.AbortController,
    setTimeout, clearTimeout, Boolean, String, Map, Promise, JSON, Date,
  });

  const testUrl = "https://sponsor.ajay.app/api/skipSegments/abcd?categories=%5B%22sponsor%22%5D";
  const [resA, resB] = await Promise.all([
    bgExp.handleSponsorBlockFetch(testUrl, "abc12345678"),
    bgExp.handleSponsorBlockFetch(testUrl, "abc12345678"),
  ]);
  assert.equal(networkFetchCount, 1, "concurrent background requests deduplicated to 1 fetch");
  assert.equal(resA.ok, true);
  assert.equal(resA.data.length, 1);
  assert.equal(resB.ok, true);

  // Different video in SAME hash prefix bucket served from L1/L2 cache with 0 network calls!
  const resOther = await bgExp.handleSponsorBlockFetch(testUrl, "xyz98765432");
  assert.equal(networkFetchCount, 1, "sibling video in cached prefix bucket hits cache without network fetch");
  assert.equal(resOther.data.length, 1);
  assert.equal(resOther.data[0].videoID, "xyz98765432");

  // PAUSE_OTHER_TABS skips sender (1), discarded (2), and non-watch Home tab (4)
  bgMessageListener({ type: "PAUSE_OTHER_TABS", tabId: "inst-1" }, { tab: { id: 1 } }, () => {});
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(messagedTabIds, [3], "skips discarded and non-watch tabs during cross-tab pause");
});

await testAsync("isolated: deduplicates dual local+sync storage.onChanged without redundant storage IPC", async () => {
  let syncGetCount = 0;
  let onChangedHandler = null;
  const sentToMain = [];

  const mockWindow = {
    location: { origin: "https://www.youtube.com", search: "?v=vid12345678", pathname: "/watch" },
    addEventListener: () => {},
    postMessage: (data) => {
      if (data && data.type === "SETTINGS_UPDATE") sentToMain.push(data.payload);
    },
  };
  mockWindow.window = mockWindow;

  const exp = runIsolated(
    createIsolatedSandbox({
      window: mockWindow,
      chrome: {
        storage: {
          sync: {
            get: async () => {
              syncGetCount++;
              return { quality: "hd1080" };
            },
          },
          local: { get: async () => ({ quality: "hd1080" }) },
          onChanged: { addListener: (fn) => { onChangedHandler = fn; } },
        },
      },
    })
  );

  await exp.getSettings();
  await new Promise((r) => setTimeout(r, 10));
  const readsBaseline = syncGetCount;
  sentToMain.length = 0;

  onChangedHandler({ quality: { oldValue: "hd1080", newValue: "highres" } }, "local");
  onChangedHandler({ quality: { oldValue: "hd1080", newValue: "highres" } }, "sync");
  await new Promise((r) => setTimeout(r, 15));

  assert.equal(syncGetCount, readsBaseline, "onChanged merges delta in memory with 0 extra chrome.storage.sync.get calls");
  assert.equal(sentToMain.length, 1, "duplicate mirrored local+sync storage event dispatches SETTINGS_UPDATE only ONCE");
  assert.equal(sentToMain[0].quality, "highres");
});

test("Cross-file parity & production dist/ integrity (version 2.6.0, CSP, zero test-hook leakage, schema parity)", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, "manifest.json"), "utf8"));
  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8"));
  const pkgLock = JSON.parse(fs.readFileSync(path.join(rootDir, "package-lock.json"), "utf8"));
  const popupHtml = fs.readFileSync(path.join(rootDir, "popup/popup.html"), "utf8");

  assert.equal(manifest.version, "2.6.0");
  assert.equal(pkg.version, "2.6.0");
  assert.equal(pkgLock.version, "2.6.0");
  assert.equal(manifest.background?.service_worker, "dist/background.js");
  assert.equal(manifest.content_scripts[0].js[0], "dist/isolated.js");
  assert.equal(manifest.content_scripts[0].run_at, "document_start");
  assert.equal(manifest.content_scripts[1].js[0], "dist/main.js");
  assert.equal(manifest.content_scripts[1].world, "MAIN");
  assert.ok(popupHtml.includes(`>v${manifest.version}<`), "popup.html version badge matches manifest.version");
  assert.ok(popupHtml.includes("../dist/popup.css"), "popup.html loads dist/popup.css");
  assert.ok(popupHtml.includes("../dist/popup.js"), "popup.html loads dist/popup.js");

  // Validate production dist/ bundles
  const distFiles = ["dist/background.js", "dist/isolated.js", "dist/main.js", "dist/popup.js"];
  const forbiddenHtmlSink = /(innerHTML|outerHTML|insertAdjacentHTML)\s*(=|\()/;

  for (const rel of distFiles) {
    const abs = path.join(rootDir, rel);
    assert.ok(fs.existsSync(abs), `${rel} exists`);
    const code = fs.readFileSync(abs, "utf8");
    assert.ok(code.includes(`(v${manifest.version})`), `${rel} carries version banner (v${manifest.version})`);
    assert.equal(code.includes("__ytAdjustExports"), false, `${rel} must dead-code-eliminate __ytAdjustExports`);
    assert.equal(forbiddenHtmlSink.test(code), false, `${rel} must contain zero innerHTML/outerHTML/insertAdjacentHTML`);
  }

  const distIsolated = fs.readFileSync(path.join(rootDir, "dist/isolated.js"), "utf8");
  const distMain = fs.readFileSync(path.join(rootDir, "dist/main.js"), "utf8");
  assert.ok(distIsolated.includes(`Isolated world script loaded (v${manifest.version})`));
  assert.ok(distMain.includes(`Main world script loaded (v${manifest.version})`));

  // Schema parity across isolated, popup, and main
  const isoExp = runIsolated(createIsolatedSandbox());
  const popExp = runPopup(createPopupBaseSandbox());
  const mainBox = {
    __YT_ADJUST_SKIP_AUTO_INIT__: true,
    window: { location: { origin: "https://www.youtube.com", pathname: "/watch", search: "?v=test" }, addEventListener: () => {}, removeEventListener: () => {}, postMessage: () => {} },
    location: { origin: "https://www.youtube.com", pathname: "/watch", search: "?v=test" },
    document: { addEventListener: () => {}, removeEventListener: () => {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], createElement: () => ({ style: {}, appendChild: () => {}, setAttribute: () => {} }), body: { appendChild: () => {} } },
    console: { warn: () => {}, error: () => {}, log: () => {} },
    setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {},
    URLSearchParams, Set, Math,
  };
  mainBox.window.window = mainBox.window;
  vm.createContext(mainBox);
  vm.runInContext(mainCode, mainBox);

  assert.deepEqual(isoExp.DEFAULTS, popExp.DEFAULT_SETTINGS, "isolated DEFAULTS and popup DEFAULT_SETTINGS match");
  assert.deepEqual(isoExp.DEFAULTS, mainBox.__ytAdjustExports.state.settings, "isolated DEFAULTS and main state.settings match");
});

console.log("\n=======================================================");
console.log(`STRESS TEST SUMMARY: ${passedTests}/${totalTests} tests passed (${failedTests} failures)`);
console.log("=======================================================\n");

if (failedTests > 0) {
  process.exit(1);
} else {
  process.exit(0);
}
