// =============================================================================
// YT Adjust — Isolated World Content Script Entry (v2.6.0)
// =============================================================================
// Runs at document_start in Chrome's ISOLATED world so chrome.storage reads and
// SponsorBlock SHA-256 + SW fetches overlap with YouTube's HTML/JS download.
//
// Key runtime optimizations:
// 1. Synchronous fast-exit window.message filter checks source/origin BEFORE
//    touching chrome.runtime or allocating an async Promise, eliminating per-
//    message overhead on YouTube's constant internal postMessage traffic.
// 2. Correlated GET_TAB_STATE / TAB_ACTION relay lets the popup inspect and
//    control the live active YouTube player with zero extra permissions and
//    zero background polling.
// 3. Persists local-only SponsorBlock skip stats (ytAdjustStats) cleanly
//    without waking settings listeners or consuming chrome.storage.sync quota.
// =============================================================================

import {
  DEFAULT_SETTINGS,
  EXTENSION_VERSION,
  sanitizeSettings,
  sanitizeStats,
  shallowEqualSettings,
} from "../../shared/constants.js";
import {
  fetchSegments,
  segmentCache,
  setInSegmentCache,
  sha256Prefix,
} from "./sponsorblock.js";
import {
  attachStorageListener,
  getSettings,
  isExtensionContextValid,
  markSettingsBroadcast,
  recordLastBroadcast,
  updateStats,
} from "./storage.js";

/** @type {string | null} */
let currentVideoId = null;

/** Pending correlated requests from popup -> isolated -> main -> isolated. */
let nextRequestId = 1;
/** @type {Map<string, { resolve: (state: PlayerLiveState | null) => void; timer: ReturnType<typeof setTimeout> }>} */
const pendingPlayerRequests = new Map();

/**
 * Extracts the active YouTube video ID on standard /watch pages.
 *
 * @returns {string | null}
 */
function getVideoId() {
  if (
    window.location.pathname &&
    window.location.pathname !== "/watch" &&
    !window.location.search.includes("v=")
  ) {
    return null;
  }
  const params = new URLSearchParams(window.location.search);
  return params.get("v") || null;
}

/**
 * Posts an origin-locked message to the MAIN world content script.
 *
 * @param {string} type
 * @param {Record<string, any>} [payload]
 */
function sendToMain(type, payload) {
  if (!type || typeof type !== "string") return;
  try {
    window.postMessage(
      {
        source: "yt-adjust-isolated",
        type,
        payload: payload || {},
      },
      window.location.origin
    );
  } catch (_) {}
}

/**
 * Sends a correlated GET_PLAYER_STATE or PLAYER_ACTION request to the MAIN
 * world and resolves with the PlayerLiveState snapshot (or null on timeout).
 *
 * @param {"GET_PLAYER_STATE" | "PLAYER_ACTION"} type
 * @param {Record<string, any>} extra
 * @param {number} timeoutMs
 * @returns {Promise<PlayerLiveState | null>}
 */
function requestPlayerFromMain(type, extra, timeoutMs) {
  const requestId = `yta-${nextRequestId++}`;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingPlayerRequests.delete(requestId);
      resolve(null);
    }, timeoutMs);

    pendingPlayerRequests.set(requestId, { resolve, timer });

    try {
      window.postMessage(
        {
          source: "yt-adjust-isolated",
          type,
          requestId,
          ...extra,
          payload: { requestId, ...extra },
        },
        window.location.origin
      );
    } catch (_) {
      clearTimeout(timer);
      pendingPlayerRequests.delete(requestId);
      resolve(null);
    }
  });
}

/**
 * Fetches SponsorBlock segments (if master switch & SponsorBlock are enabled)
 * and delivers SEGMENTS_UPDATE to MAIN world after checking navigation freshness.
 *
 * @param {string} videoId
 * @param {ExtensionSettings} settings
 * @returns {Promise<void>}
 */
async function syncSegmentsForVideo(videoId, settings) {
  if (
    settings.extensionEnabled &&
    settings.sponsorblockEnabled &&
    Array.isArray(settings.sponsorblockCategories) &&
    settings.sponsorblockCategories.length > 0
  ) {
    const segments = await fetchSegments(videoId, settings.sponsorblockCategories);
    const activeId = getVideoId();
    if (activeId && activeId !== videoId) return;
    sendToMain("SEGMENTS_UPDATE", { videoId, segments });
  } else {
    sendToMain("SEGMENTS_UPDATE", { videoId, segments: [] });
  }
}

/**
 * Pre-warms settings and SponsorBlock segments for the current route.
 * Safe to invoke at document_start (no DOM dependencies) and on SPA navigation.
 *
 * @returns {Promise<void>}
 */
async function initialize() {
  if (!isExtensionContextValid()) return;

  const videoId = getVideoId();
  if (videoId && videoId === currentVideoId) return;
  currentVideoId = videoId;

  const settings = await getSettings();
  if (markSettingsBroadcast(settings)) {
    sendToMain("SETTINGS_UPDATE", settings);
  }

  if (!videoId) return;
  await syncSegmentsForVideo(videoId, settings);
}

// ---------------------------------------------------------------------------
// YouTube SPA navigation listeners
// ---------------------------------------------------------------------------
document.addEventListener("yt-navigate-start", (e) => {
  if (!isExtensionContextValid()) return;
  try {
    const detail = /** @type {any} */ (e)?.detail;
    const upcomingId = detail?.endpoint?.watchEndpoint?.videoId;
    if (typeof upcomingId === "string" && upcomingId.length > 0) {
      (async () => {
        try {
          const settings = await getSettings();
          if (
            settings.extensionEnabled &&
            settings.sponsorblockEnabled &&
            settings.sponsorblockCategories.length > 0
          ) {
            await fetchSegments(upcomingId, settings.sponsorblockCategories);
          }
        } catch (_) {}
      })();
    }
  } catch (_) {}
});

document.addEventListener("yt-navigate-finish", () => {
  if (!isExtensionContextValid()) return;
  currentVideoId = null;
  initialize();
});

// Start immediately at document_start to overlap storage + SponsorBlock lookup
// with YouTube's HTML/JS parsing (zero DOM access required).
initialize();

// ---------------------------------------------------------------------------
// Live storage change listener (filtered to recognized settings keys)
// ---------------------------------------------------------------------------
attachStorageListener(
  (settings, changes) => {
    sendToMain("SETTINGS_UPDATE", settings);

    const videoId = getVideoId();
    if (
      videoId &&
      (changes.sponsorblockCategories || changes.sponsorblockEnabled || changes.extensionEnabled)
    ) {
      syncSegmentsForVideo(videoId, settings).catch(() => {});
    }
  },
  (signal) => {
    sendToMain("PAUSE_FROM_OTHER_TAB", signal);
  }
);

// ---------------------------------------------------------------------------
// Cross-world requests from MAIN world (synchronous fast-exit hot path)
// ---------------------------------------------------------------------------
/**
 * Handles validated messages strictly originating from yt-adjust-main.
 *
 * @param {Record<string, any>} data
 */
async function handleMainMessage(data) {
  const { type, payload } = data;
  const safePayload = payload && typeof payload === "object" ? payload : {};

  if (type === "PLAYER_STATE_RESPONSE") {
    const reqId = typeof data.requestId === "string" ? data.requestId : safePayload.requestId;
    const pending = typeof reqId === "string" ? pendingPlayerRequests.get(reqId) : null;
    if (pending) {
      clearTimeout(pending.timer);
      pendingPlayerRequests.delete(reqId);
      const state = data.state !== undefined ? data.state : safePayload.state;
      pending.resolve(state && typeof state === "object" ? state : null);
    }
    return;
  }

  if (type === "REQUEST_SETTINGS") {
    const settings = await getSettings();
    recordLastBroadcast(settings);
    sendToMain("SETTINGS_UPDATE", settings);
    return;
  }

  if (type === "PREFETCH_SEGMENTS") {
    const videoId = typeof safePayload.videoId === "string" ? safePayload.videoId : "";
    if (!videoId) return;
    const settings = await getSettings();
    if (
      settings.extensionEnabled &&
      settings.sponsorblockEnabled &&
      settings.sponsorblockCategories.length > 0
    ) {
      fetchSegments(videoId, settings.sponsorblockCategories).catch(() => {});
    }
    return;
  }

  if (type === "REQUEST_SEGMENTS") {
    const videoId = typeof safePayload.videoId === "string" ? safePayload.videoId : getVideoId();
    if (!videoId) return;
    const settings = await getSettings();
    await syncSegmentsForVideo(videoId, settings);
    return;
  }

  if (type === "STAT_SEGMENT_SKIPPED") {
    const deltaCount = Number(
      data.deltaCount !== undefined ? data.deltaCount : safePayload.deltaCount
    );
    const deltaSeconds = Number(
      data.deltaSeconds !== undefined ? data.deltaSeconds : safePayload.deltaSeconds
    );
    await updateStats(deltaCount, deltaSeconds);
    return;
  }

  if (type === "TAB_PLAYBACK_STARTED") {
    const tabId = typeof safePayload.tabId === "string" ? safePayload.tabId : "";
    const timestamp = typeof safePayload.timestamp === "number" ? safePayload.timestamp : Date.now();
    if (typeof chrome !== "undefined") {
      if (chrome?.storage?.local?.set) {
        try {
          const p = chrome.storage.local.set({
            ytAdjustActivePlaySignal: { tabId, timestamp },
          });
          if (p && typeof p.catch === "function") p.catch(() => {});
        } catch (_) {}
      }
      if (chrome.runtime && typeof chrome.runtime.sendMessage === "function") {
        try {
          const res = chrome.runtime.sendMessage({
            type: "PAUSE_OTHER_TABS",
            tabId,
          });
          if (res && typeof res.catch === "function") res.catch(() => {});
        } catch (_) {}
      }
    }
  }
}

// Synchronous outer listener avoids allocating a Promise or touching Chrome
// extension bindings on every unrelated YouTube window.postMessage event.
window.addEventListener("message", (event) => {
  if (event.source !== window || event.origin !== window.location.origin) return;
  const data = event.data;
  if (!data || typeof data !== "object" || data.source !== "yt-adjust-main") return;
  if (!isExtensionContextValid()) return;
  handleMainMessage(data);
});

// ---------------------------------------------------------------------------
// Background & Popup runtime messages (cross-tab pause + live tab controls)
// ---------------------------------------------------------------------------
if (typeof chrome !== "undefined" && chrome?.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!isExtensionContextValid() || !message || typeof message !== "object") {
      return false;
    }

    if (message.type === "PAUSE_TAB_VIDEO") {
      sendToMain("PAUSE_FROM_OTHER_TAB", {
        tabId: typeof message.tabId === "string" ? message.tabId : "",
      });
      return false;
    }

    if (message.type === "GET_TAB_STATE") {
      (async () => {
        const state = await requestPlayerFromMain("GET_PLAYER_STATE", {}, 180);
        sendResponse({ ok: Boolean(state), state });
      })();
      return true;
    }

    if (message.type === "TAB_ACTION") {
      const action = typeof message.action === "string" ? message.action : "";
      if (!action) {
        sendResponse({ ok: false, state: null });
        return false;
      }
      (async () => {
        const state = await requestPlayerFromMain(
          "PLAYER_ACTION",
          { action, value: message.value },
          250
        );
        sendResponse({ ok: Boolean(state), state });
      })();
      return true;
    }

    return false;
  });
}

console.log("[YT Adjust] Isolated world script loaded (v2.6.0)");

if (typeof __YT_ADJUST_TEST__ !== "undefined" && __YT_ADJUST_TEST__) {
  globalThis.__ytAdjustExports = {
    EXTENSION_VERSION,
    DEFAULTS: DEFAULT_SETTINGS,
    DEFAULT_SETTINGS,
    sanitizeSettings,
    shallowEqualSettings,
    sanitizeStats,
    getSettings,
    fetchSegments,
    setInSegmentCache,
    segmentCache,
    sha256Prefix,
    getVideoId,
    initialize,
    sendToMain,
    isExtensionContextValid,
    updateStats,
    requestPlayerFromMain,
  };
}
