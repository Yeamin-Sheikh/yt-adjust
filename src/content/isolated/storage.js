// =============================================================================
// YT Adjust — Isolated World Storage & Telemetry Manager (v2.6.0)
// =============================================================================
// Manages layered chrome.storage.sync -> chrome.storage.local -> DEFAULT_SETTINGS
// resolution with in-memory caching, zero-allocation diff deduplication, and
// local-only SponsorBlock impact telemetry (ytAdjustStats).
// =============================================================================

import {
  DEFAULT_SETTINGS,
  SETTINGS_KEY_SET,
  STATS_STORAGE_KEY,
  sanitizeSettings,
  sanitizeStats,
  shallowEqualSettings,
} from "../../shared/constants.js";

/** @type {ExtensionSettings | null} */
let cachedSettings = null;

/** @type {ExtensionSettings | null} */
let lastBroadcastSettings = null;

/** Serializes read-modify-write updates to ytAdjustStats so rapid skips/undos never race. */
let statsWriteQueue = Promise.resolve();

/**
 * Fast O(1) extension context validity check.
 * Avoids calling chrome.runtime.getManifest() on hot paths because Chromium
 * clones the full manifest object across bindings on every call.
 *
 * @returns {boolean}
 */
export function isExtensionContextValid() {
  try {
    if (typeof chrome === "undefined") return false;
    if (chrome.runtime) {
      return Boolean(chrome.runtime.id);
    }
    // Allow storage-only VM test sandboxes where chrome.runtime is omitted
    return true;
  } catch (_) {
    return false;
  }
}

/**
 * Returns a fresh shallow clone of settings so callers cannot mutate cached state.
 *
 * @param {ExtensionSettings} settings
 * @returns {ExtensionSettings}
 */
function cloneSettings(settings) {
  return {
    ...settings,
    sponsorblockCategories: [...settings.sponsorblockCategories],
  };
}

/**
 * Loads settings with layered fallbacks (sync -> local -> defaults) and
 * in-memory caching to avoid redundant chrome.storage IPC across SPA navigations.
 *
 * @param {boolean} [forceRefresh=false]
 * @returns {Promise<ExtensionSettings>}
 */
export async function getSettings(forceRefresh = false) {
  if (!forceRefresh && cachedSettings) {
    return cloneSettings(cachedSettings);
  }

  if (!isExtensionContextValid()) {
    return cloneSettings(cachedSettings || DEFAULT_SETTINGS);
  }

  // Attempt 1: chrome.storage.sync
  try {
    if (chrome?.storage?.sync?.get) {
      const syncData = await chrome.storage.sync.get({ ...DEFAULT_SETTINGS });
      if (syncData && typeof syncData === "object") {
        const sanitized = sanitizeSettings(syncData);
        cachedSettings = sanitized;
        return cloneSettings(sanitized);
      }
    }
  } catch (_) {}

  // Attempt 2: chrome.storage.local fallback
  try {
    if (chrome?.storage?.local?.get) {
      const localData = await chrome.storage.local.get({ ...DEFAULT_SETTINGS });
      if (localData && typeof localData === "object") {
        const sanitized = sanitizeSettings(localData);
        cachedSettings = sanitized;
        return cloneSettings(sanitized);
      }
    }
  } catch (_) {}

  // Attempt 3: In-memory defaults
  const fallback = cloneSettings(DEFAULT_SETTINGS);
  cachedSettings = fallback;
  return cloneSettings(fallback);
}

/**
 * Records the last settings snapshot sent to the MAIN world so dual sync+local
 * mirror writes never broadcast duplicate SETTINGS_UPDATE packets.
 *
 * @param {ExtensionSettings} settings
 * @returns {boolean} True if settings differ from last broadcast
 */
export function markSettingsBroadcast(settings) {
  if (shallowEqualSettings(settings, lastBroadcastSettings)) {
    return false;
  }
  lastBroadcastSettings = cloneSettings(settings);
  return true;
}

/**
 * Forces updating the last broadcast marker (used when MAIN world explicitly
 * requests settings via REQUEST_SETTINGS after loading at document_idle).
 *
 * @param {ExtensionSettings} settings
 */
export function recordLastBroadcast(settings) {
  lastBroadcastSettings = cloneSettings(settings);
}

/**
 * Updates persisted local-only SponsorBlock skip statistics (ytAdjustStats).
 * Stored strictly in chrome.storage.local so it never consumes storage.sync
 * write quotas and never triggers settings broadcasts.
 *
 * @param {number} deltaCount - Positive on skip (+1), negative on undo (-1)
 * @param {number} deltaSeconds - Positive seconds saved on skip, negative on undo
 * @returns {Promise<ExtensionStats | null>}
 */
export function updateStats(deltaCount, deltaSeconds) {
  if (!isExtensionContextValid() || typeof chrome === "undefined" || !chrome?.storage?.local) {
    return Promise.resolve(null);
  }
  const safeCount = Number.isFinite(deltaCount) ? Math.trunc(deltaCount) : 0;
  const safeSeconds = Number.isFinite(deltaSeconds) ? deltaSeconds : 0;
  if (safeCount === 0 && safeSeconds === 0) {
    return Promise.resolve(null);
  }

  /** @type {Promise<ExtensionStats | null>} */
  const nextOp = statsWriteQueue.then(async () => {
    try {
      const stored = await chrome.storage.local.get(STATS_STORAGE_KEY);
      const current = sanitizeStats(stored ? stored[STATS_STORAGE_KEY] : null);
      const next = sanitizeStats({
        skipsCount: Math.max(0, current.skipsCount + safeCount),
        secondsSaved: Math.max(0, current.secondsSaved + safeSeconds),
      });
      await chrome.storage.local.set({ [STATS_STORAGE_KEY]: next });
      return next;
    } catch (_) {
      return null;
    }
  });

  statsWriteQueue = nextOp.then(
    () => undefined,
    () => undefined
  );
  return nextOp;
}

/**
 * Subscribes to chrome.storage.onChanged, isolating auxiliary keys
 * (ytAdjustActivePlaySignal, ytAdjustStats) from settings updates and merging
 * settings deltas in memory without issuing redundant storage.get IPC calls.
 *
 * @param {(settings: ExtensionSettings, changes: Record<string, chrome.storage.StorageChange>) => void} onSettingsChanged
 * @param {(signal: { tabId: string; timestamp: number }) => void} onPlaySignal
 */
export function attachStorageListener(onSettingsChanged, onPlaySignal) {
  if (typeof chrome === "undefined" || !chrome?.storage?.onChanged) return;

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (!isExtensionContextValid()) return;
    if (areaName !== "sync" && areaName !== "local") return;
    if (!changes || typeof changes !== "object") return;

    // Cross-tab pause signal via chrome.storage.local
    const playChange = changes.ytAdjustActivePlaySignal;
    if (playChange && playChange.newValue && typeof playChange.newValue === "object") {
      const signal = /** @type {Record<string, any>} */ (playChange.newValue);
      if (typeof signal.tabId === "string") {
        onPlaySignal({
          tabId: signal.tabId,
          timestamp: typeof signal.timestamp === "number" ? signal.timestamp : Date.now(),
        });
      }
    }

    // Ignore non-settings keys (ytAdjustActivePlaySignal, ytAdjustStats, unknown keys)
    let hasSettingsChange = false;
    for (const key of Object.keys(changes)) {
      if (SETTINGS_KEY_SET.has(key)) {
        hasSettingsChange = true;
        break;
      }
    }
    if (!hasSettingsChange) return;

    (async () => {
      /** @type {ExtensionSettings} */
      let settings;
      if (cachedSettings) {
        /** @type {Record<string, any>} */
        const nextRaw = { ...cachedSettings };
        for (const [key, change] of Object.entries(changes)) {
          if (!SETTINGS_KEY_SET.has(key)) continue;
          if (change && "newValue" in change) {
            nextRaw[key] = change.newValue;
          } else {
            nextRaw[key] = /** @type {Record<string, any>} */ (DEFAULT_SETTINGS)[key];
          }
        }
        settings = sanitizeSettings(nextRaw);
        cachedSettings = settings;
      } else {
        settings = await getSettings(true);
      }

      if (!markSettingsBroadcast(settings)) {
        return;
      }

      onSettingsChanged(cloneSettings(settings), changes);
    })();
  });
}
