/**
 * YT Adjust: Popup Settings Controller (v2.6.0)
 * =============================================
 * Orchestrates zero-flash first-paint hydration, dual chrome.storage.sync +
 * chrome.storage.local persistence (Chrome + Helium parity), master pause/resume,
 * 3-tab roving keyboard navigation, live YouTube watch-tab remote controls,
 * SponsorBlock impact stats, JSON Export/Import, and Reset with 5-second Undo.
 */

import {
  DEFAULT_SETTINGS,
  DEFAULT_STATS,
  EXTENSION_VERSION,
  MODULE_TOGGLE_KEYS,
  STATS_STORAGE_KEY,
  VALID_BOOST_LEVELS,
  VALID_CATEGORIES,
  VALID_QUALITIES,
  VALID_SPEED_STEPS,
  sanitizeSettings,
  sanitizeStats,
} from "../shared/constants.js";
import {
  downloadSettingsBackup,
  formatSavedTime,
  formatStatsSummary,
  parseSettingsBackup,
  serializeSettingsBackup,
} from "./backup.js";
import { initLiveBar } from "./live-bar.js";
import { initTabs } from "./tabs.js";

const LOCAL_SETTINGS_KEY = "yt_adjust_popup_settings";
const LOCAL_STATS_KEY = "yt_adjust_popup_stats";
const UNDO_TOAST_MS = 5000;
const STATUS_TOAST_MS = 2600;

/** @type {Record<string, string[]>} */
const CATEGORY_PRESETS = {
  recommended: ["sponsor", "selfpromo", "interaction"],
  all: [...VALID_CATEGORIES],
  minimal: ["sponsor"],
};

/** Element IDs cached once during popup bootstrap. */
const ELEMENT_IDS = [
  "extensionEnabled",
  "mainContent",
  "popupTablist",
  "qualityEnabled",
  "qualitySelect",
  "sponsorblockEnabled",
  "sponsorblockSettings",
  "sponsorblockNotify",
  "sponsorblockChipsGrid",
  "sbPresetsRow",
  "sbStatsSummary",
  "clearStatsBtn",
  "volumeGestureEnabled",
  "volumeSettings",
  "volumeStep",
  "volumeStepValue",
  "speedControlEnabled",
  "speedStep",
  "volumeBoostEnabled",
  "volumeBoostLevel",
  "miniPlayerEnabled",
  "pipEnabled",
  "pipAutoOnTabSwitch",
  "pipSettings",
  "pauseOtherTabsEnabled",
  "resetDefaultsBtn",
  "activeCountPill",
  "activeCountText",
  "exportSettingsBtn",
  "importSettingsBtn",
  "importSettingsInput",
  "popupToast",
  "popupToastText",
  "popupToastUndoBtn",
  "liveIdleView",
  "liveWatchView",
  "liveStatusDot",
  "liveIdleText",
  "openYoutubeBtn",
  "liveTitle",
  "liveQualityBadge",
  "liveSpeedGroup",
  "liveBoostBtn",
  "livePipBtn",
];

// In-memory mirrors avoid re-parsing localStorage on every interaction
/** @type {ExtensionSettings} */
let currentSettings = {
  ...DEFAULT_SETTINGS,
  sponsorblockCategories: [...DEFAULT_SETTINGS.sponsorblockCategories],
};
/** @type {ExtensionStats} */
let currentStats = { ...DEFAULT_STATS };
/** @type {ExtensionSettings | null} */
let previousSettingsSnapshot = null;

/** @type {any} */
let resetConfirmTimer = null;
/** @type {any} */
let toastDismissTimer = null;
let toastHasUndo = false;
/** @type {ReturnType<typeof initLiveBar> | null} */
let liveBarController = null;

/** @type {Record<string, any>} */
let els = { categoryCbs: [] };

/**
 * Safely writes JSON data into synchronous localStorage for <1ms next-open hydration.
 *
 * @param {string} key
 * @param {unknown} value
 * @returns {void}
 */
function writeLocalCache(key, value) {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(key, JSON.stringify(value));
    }
  } catch (_) {}
}

/**
 * Mirrors a settings payload to chrome.storage.local and chrome.storage.sync
 * so Chrome and Helium stay synchronized without unhandled lastError noise.
 *
 * @param {Record<string, any>} payload
 * @returns {void}
 */
function persistToChrome(payload) {
  if (typeof chrome === "undefined" || !chrome?.storage) return;

  if (chrome.storage.local?.set) {
    try {
      chrome.storage.local.set(payload, () => {
        if (chrome.runtime?.lastError) {
          console.warn("[YT Adjust Popup] Local storage write warning:", chrome.runtime.lastError.message);
        }
      });
    } catch (err) {
      console.warn("[YT Adjust Popup] Local storage write exception:", err);
    }
  }

  if (chrome.storage.sync?.set) {
    try {
      chrome.storage.sync.set(payload, () => {
        if (chrome.runtime?.lastError) {
          console.warn("[YT Adjust Popup] Sync storage write warning:", chrome.runtime.lastError.message);
        }
      });
    } catch (err) {
      console.warn("[YT Adjust Popup] Sync storage write exception:", err);
    }
  }
}

/**
 * Caches all popup interactive elements from the DOM once during bootstrap.
 *
 * @returns {void}
 */
function cacheElements() {
  /** @type {Record<string, any>} */
  const map = {};
  const hasById = typeof document !== "undefined" && typeof document.getElementById === "function";
  for (let i = 0; i < ELEMENT_IDS.length; i++) {
    const id = ELEMENT_IDS[i];
    map[id] = hasById ? document.getElementById(id) : null;
  }
  map.categoryCbs =
    typeof document !== "undefined" && typeof document.querySelectorAll === "function"
      ? document.querySelectorAll(".category-cb")
      : [];
  els = map;
}

/**
 * Syncs range slider CSS custom properties and accessible aria-valuetext so
 * the red played fill aligns accurately with the circular thumb.
 *
 * @param {number | string} rawValue
 * @returns {void}
 */
function syncVolumeSliderVisual(rawValue) {
  const num = typeof rawValue === "number" ? rawValue : parseInt(String(rawValue), 10);
  const clamped =
    Number.isFinite(num) && num >= 1 && num <= 10 ? Math.round(num) : DEFAULT_SETTINGS.volumeStep;

  if (els.volumeStepValue) {
    els.volumeStepValue.textContent = `${clamped}%`;
  }
  if (els.volumeStep) {
    if (els.volumeStep.style && typeof els.volumeStep.style.setProperty === "function") {
      els.volumeStep.style.setProperty("--attr-min", els.volumeStep.min || "1");
      els.volumeStep.style.setProperty("--attr-max", els.volumeStep.max || "10");
      els.volumeStep.style.setProperty("--control-value", String(clamped));
    }
    if (typeof els.volumeStep.setAttribute === "function") {
      els.volumeStep.setAttribute("aria-valuetext", `${clamped}% per scroll tick`);
    }
  }
}

/**
 * Updates the header active-module telemetry badge ("7/8 on" or "Paused").
 *
 * @returns {void}
 */
function updateActiveCount() {
  const isPaused = currentSettings.extensionEnabled === false;
  let activeCount = 0;
  for (let i = 0; i < MODULE_TOGGLE_KEYS.length; i++) {
    if (currentSettings[MODULE_TOGGLE_KEYS[i]]) activeCount++;
  }

  if (els.activeCountText) {
    els.activeCountText.textContent = isPaused
      ? "Paused"
      : `${activeCount}/${MODULE_TOGGLE_KEYS.length} on`;
  }

  if (els.activeCountPill?.classList) {
    if (isPaused) {
      els.activeCountPill.classList.add("is-paused");
      els.activeCountPill.classList.remove("is-idle");
    } else {
      els.activeCountPill.classList.remove("is-paused");
      if (activeCount === 0) {
        els.activeCountPill.classList.add("is-idle");
      } else {
        els.activeCountPill.classList.remove("is-idle");
      }
    }
  }

  if (els.mainContent && typeof els.mainContent.setAttribute === "function") {
    els.mainContent.setAttribute("data-paused", String(isPaused));
  }
}

/**
 * Highlights whichever SponsorBlock preset matches the active category list.
 *
 * @param {string[]} activeCategories
 * @returns {void}
 */
function syncCategoryPresetHighlight(activeCategories) {
  if (!els.sbPresetsRow || typeof els.sbPresetsRow.querySelectorAll !== "function") return;
  const activeSet = new Set(activeCategories);
  els.sbPresetsRow.querySelectorAll("[data-preset]").forEach((/** @type {Element} */ btn) => {
    const presetList = CATEGORY_PRESETS[btn.getAttribute("data-preset") || ""];
    const isMatch =
      Array.isArray(presetList) &&
      presetList.length === activeSet.size &&
      presetList.every((cat) => activeSet.has(cat));
    btn.setAttribute("aria-pressed", String(isMatch));
  });
}

/**
 * Updates the SponsorBlock stats readout in the SponsorBlock tab and idle live strip.
 *
 * @param {ExtensionStats} stats
 * @returns {void}
 */
function renderStats(stats) {
  currentStats = sanitizeStats(stats);
  if (els.sbStatsSummary) {
    els.sbStatsSummary.textContent = formatStatsSummary(currentStats, false);
  }
  if (els.clearStatsBtn) {
    els.clearStatsBtn.disabled = currentStats.skipsCount === 0 && currentStats.secondsSaved === 0;
  }
  if (liveBarController && !liveBarController.getLastLiveState()) {
    liveBarController.renderIdleState();
  }
}

/**
 * Hides the mounted popup toast and clears any active auto-dismiss timer.
 *
 * @returns {void}
 */
function hideToast() {
  if (toastDismissTimer) {
    clearTimeout(toastDismissTimer);
    toastDismissTimer = null;
  }
  toastHasUndo = false;
  if (els.popupToast) els.popupToast.hidden = true;
  if (els.popupToastUndoBtn) els.popupToastUndoBtn.hidden = true;
}

/**
 * Schedules toast dismissal after delayMs milliseconds.
 *
 * @param {number} delayMs
 * @returns {void}
 */
function scheduleToastDismiss(delayMs) {
  if (toastDismissTimer) clearTimeout(toastDismissTimer);
  if (typeof setTimeout === "function") {
    toastDismissTimer = setTimeout(() => {
      toastDismissTimer = null;
      hideToast();
    }, delayMs);
  }
}

/**
 * Displays a status or Undo message in the mounted role="status" toast bar.
 *
 * @param {string} message
 * @param {{ withUndo?: boolean, durationMs?: number }} [options]
 * @returns {void}
 */
function showToast(message, options = {}) {
  const withUndo = Boolean(options.withUndo);
  const durationMs =
    typeof options.durationMs === "number"
      ? options.durationMs
      : withUndo
        ? UNDO_TOAST_MS
        : STATUS_TOAST_MS;

  toastHasUndo = withUndo;
  if (els.popupToastText) els.popupToastText.textContent = message;
  if (els.popupToastUndoBtn) els.popupToastUndoBtn.hidden = !withUndo;
  if (els.popupToast) els.popupToast.hidden = false;

  scheduleToastDismiss(durationMs);
}

/**
 * Populates popup inputs and child visibility from a settings object after sanitization.
 *
 * @param {ExtensionSettings} settings
 * @returns {void}
 */
function applySettings(settings) {
  if (!settings || typeof settings !== "object") return;
  const clean = sanitizeSettings(settings);

  if (els.extensionEnabled) els.extensionEnabled.checked = clean.extensionEnabled;

  if (els.qualityEnabled) els.qualityEnabled.checked = clean.qualityEnabled;
  if (els.qualitySelect) {
    els.qualitySelect.value = VALID_QUALITIES.includes(clean.quality)
      ? clean.quality
      : DEFAULT_SETTINGS.quality;
  }
  toggleVisibility(els.qualitySelect, clean.qualityEnabled);

  if (els.sponsorblockEnabled) els.sponsorblockEnabled.checked = clean.sponsorblockEnabled;
  if (els.sponsorblockNotify) els.sponsorblockNotify.checked = clean.sponsorblockNotify;
  toggleVisibility(els.sponsorblockSettings, clean.sponsorblockEnabled);

  const categories = Array.isArray(clean.sponsorblockCategories)
    ? clean.sponsorblockCategories
    : [...DEFAULT_SETTINGS.sponsorblockCategories];

  if (els.categoryCbs) {
    els.categoryCbs.forEach((/** @type {HTMLInputElement} */ cb) => {
      if (cb) cb.checked = categories.includes(cb.value);
    });
  }
  syncCategoryPresetHighlight(categories);

  if (els.volumeGestureEnabled) els.volumeGestureEnabled.checked = clean.volumeGestureEnabled;
  if (els.volumeStep) els.volumeStep.value = String(clean.volumeStep);
  syncVolumeSliderVisual(clean.volumeStep);
  toggleVisibility(els.volumeSettings, clean.volumeGestureEnabled);

  if (els.speedControlEnabled) els.speedControlEnabled.checked = clean.speedControlEnabled;
  if (els.speedStep) {
    els.speedStep.value = String(
      VALID_SPEED_STEPS.includes(clean.speedStep) ? clean.speedStep : DEFAULT_SETTINGS.speedStep
    );
  }
  toggleVisibility(els.speedStep, clean.speedControlEnabled);

  if (els.volumeBoostEnabled) els.volumeBoostEnabled.checked = clean.volumeBoostEnabled;
  if (els.volumeBoostLevel) {
    els.volumeBoostLevel.value = String(
      VALID_BOOST_LEVELS.includes(clean.volumeBoostLevel)
        ? clean.volumeBoostLevel
        : DEFAULT_SETTINGS.volumeBoostLevel
    );
  }
  toggleVisibility(els.volumeBoostLevel, clean.volumeBoostEnabled);

  if (els.miniPlayerEnabled) els.miniPlayerEnabled.checked = clean.miniPlayerEnabled;
  if (els.pipEnabled) els.pipEnabled.checked = clean.pipEnabled;
  if (els.pipAutoOnTabSwitch) els.pipAutoOnTabSwitch.checked = clean.pipAutoOnTabSwitch;
  toggleVisibility(els.pipSettings, clean.pipEnabled);

  if (els.pauseOtherTabsEnabled) els.pauseOtherTabsEnabled.checked = clean.pauseOtherTabsEnabled;

  currentSettings = { ...clean, sponsorblockCategories: [...categories] };
  updateActiveCount();

  if (liveBarController && !liveBarController.getLastLiveState()) {
    liveBarController.renderIdleState();
  }
}

/**
 * Loads settings from chrome.storage.sync (falling back to chrome.storage.local)
 * plus local-only SponsorBlock impact stats.
 *
 * @returns {void}
 */
function loadSettings() {
  const applyStored = (/** @type {any} */ stored) => {
    const settings = sanitizeSettings({
      ...DEFAULT_SETTINGS,
      ...(stored && typeof stored === "object" ? stored : {}),
    });
    applySettings(settings);
    writeLocalCache(LOCAL_SETTINGS_KEY, currentSettings);
  };

  const tryLocalFallback = () => {
    if (typeof chrome !== "undefined" && chrome?.storage?.local?.get) {
      try {
        chrome.storage.local.get(DEFAULT_SETTINGS, (localStored) => {
          if (chrome.runtime?.lastError) {
            console.warn("[YT Adjust Popup] Local load warning:", chrome.runtime.lastError.message);
            return;
          }
          applyStored(localStored);
        });
      } catch (err) {
        console.warn("[YT Adjust Popup] Local load exception:", err);
      }
    }
  };

  if (typeof chrome !== "undefined" && chrome?.storage?.local?.get) {
    try {
      chrome.storage.local.get({ [STATS_STORAGE_KEY]: DEFAULT_STATS }, (result) => {
        if (chrome.runtime?.lastError) return;
        const stats = sanitizeStats(result ? result[STATS_STORAGE_KEY] : DEFAULT_STATS);
        renderStats(stats);
        writeLocalCache(LOCAL_STATS_KEY, stats);
      });
    } catch (_) {}
  }

  if (typeof chrome === "undefined" || !chrome?.storage?.sync?.get) {
    tryLocalFallback();
    return;
  }

  try {
    chrome.storage.sync.get(DEFAULT_SETTINGS, (stored) => {
      if (chrome.runtime?.lastError) {
        console.warn("[YT Adjust Popup] Sync load warning:", chrome.runtime.lastError.message);
        tryLocalFallback();
        return;
      }
      applyStored(stored);
    });
  } catch (err) {
    console.warn("[YT Adjust Popup] Sync load exception:", err);
    tryLocalFallback();
  }
}

/**
 * Persists a complete sanitized settings snapshot across localStorage and chrome.storage.
 *
 * @param {ExtensionSettings} settingsObj
 * @returns {void}
 */
function saveAllSettings(settingsObj) {
  const sanitized = sanitizeSettings(settingsObj);
  writeLocalCache(LOCAL_SETTINGS_KEY, sanitized);
  persistToChrome(sanitized);
}

/**
 * Persists a single setting key-value pair to in-memory state, localStorage,
 * chrome.storage.local, and chrome.storage.sync.
 *
 * @param {string} key
 * @param {any} value
 * @returns {void}
 */
function saveSetting(key, value) {
  /** @type {Record<string, any>} */ (currentSettings)[key] = value;
  updateActiveCount();

  if (key === "sponsorblockCategories" && Array.isArray(value)) {
    syncCategoryPresetHighlight(value);
  }
  if (key === "extensionEnabled" && liveBarController && !liveBarController.getLastLiveState()) {
    liveBarController.renderIdleState();
  }

  writeLocalCache(LOCAL_SETTINGS_KEY, currentSettings);
  persistToChrome({ [key]: value });
}

/**
 * Persists all currently checked SponsorBlock category checkboxes.
 *
 * @returns {void}
 */
function persistSponsorBlockCategories() {
  const active = Array.from(els.categoryCbs || [])
    .filter((cb) => cb && cb.checked)
    .map((cb) => cb.value);
  saveSetting("sponsorblockCategories", active);
}

/**
 * Applies a named SponsorBlock preset ("recommended", "all", or "minimal").
 *
 * @param {string} presetName
 * @returns {void}
 */
function applyCategoryPreset(presetName) {
  const preset = CATEGORY_PRESETS[presetName];
  if (!Array.isArray(preset)) return;
  if (els.categoryCbs) {
    els.categoryCbs.forEach((/** @type {HTMLInputElement} */ cb) => {
      if (cb) cb.checked = preset.includes(cb.value);
    });
  }
  saveSetting("sponsorblockCategories", [...preset]);
}

/**
 * Resets local SponsorBlock skip statistics to zero.
 *
 * @returns {void}
 */
function clearStats() {
  const emptyStats = { ...DEFAULT_STATS };
  renderStats(emptyStats);
  writeLocalCache(LOCAL_STATS_KEY, emptyStats);

  if (typeof chrome !== "undefined" && chrome?.storage?.local?.set) {
    try {
      chrome.storage.local.set({ [STATS_STORAGE_KEY]: emptyStats }, () => {
        void chrome.runtime?.lastError;
      });
    } catch (_) {}
  }

  showToast("Skip stats cleared");
}

/**
 * Restores all settings to DEFAULT_SETTINGS immediately and shows a 5-second
 * Undo toast that recovers the prior snapshot on click.
 *
 * @returns {void}
 */
function resetDefaults() {
  previousSettingsSnapshot = {
    ...currentSettings,
    sponsorblockCategories: [...currentSettings.sponsorblockCategories],
  };

  const defaultsCopy = /** @type {ExtensionSettings} */ ({
    ...DEFAULT_SETTINGS,
    sponsorblockCategories: [...DEFAULT_SETTINGS.sponsorblockCategories],
  });

  applySettings(defaultsCopy);
  saveAllSettings(defaultsCopy);

  if (els.resetDefaultsBtn) {
    els.resetDefaultsBtn.textContent = "Restored";
    els.resetDefaultsBtn.classList?.add("is-confirmed");
    if (typeof setTimeout === "function") {
      if (resetConfirmTimer) clearTimeout(resetConfirmTimer);
      resetConfirmTimer = setTimeout(() => {
        resetConfirmTimer = null;
        if (els.resetDefaultsBtn) {
          els.resetDefaultsBtn.textContent = "Reset";
          els.resetDefaultsBtn.classList?.remove("is-confirmed");
        }
      }, 1200);
    }
  }

  showToast("Settings restored to defaults", { withUndo: true });
}

/**
 * Reverts the most recent Reset Defaults action from the saved snapshot.
 *
 * @returns {boolean}
 */
function undoLastReset() {
  if (!previousSettingsSnapshot) return false;
  const restored = {
    ...previousSettingsSnapshot,
    sponsorblockCategories: [...previousSettingsSnapshot.sponsorblockCategories],
  };
  previousSettingsSnapshot = null;

  applySettings(restored);
  saveAllSettings(restored);
  hideToast();
  showToast("Previous settings restored");
  return true;
}

/**
 * Enables or disables a child setting container visually and programmatically
 * via opacity, pointer-events, inert, and aria-disabled.
 *
 * @param {HTMLElement | null} element
 * @param {boolean} isVisible
 * @returns {void}
 */
function toggleVisibility(element, isVisible) {
  if (!element) return;
  element.style.opacity = isVisible ? "1" : "0.5";
  element.style.pointerEvents = isVisible ? "auto" : "none";
  element.inert = !isVisible;
  if (typeof element.setAttribute === "function") {
    element.setAttribute("aria-disabled", String(!isVisible));
  }
}

/**
 * Binds a boolean switch input to saveSetting() and optional child visibility.
 *
 * @param {HTMLInputElement | null} inputEl
 * @param {string} key
 * @param {HTMLElement | null} [subEl]
 * @returns {void}
 */
function bindToggle(inputEl, key, subEl = null) {
  if (!inputEl || typeof inputEl.addEventListener !== "function") return;
  inputEl.addEventListener("change", (e) => {
    const checked = /** @type {HTMLInputElement} */ (e.target).checked;
    saveSetting(key, checked);
    if (subEl) toggleVisibility(subEl, checked);
  });
}

/**
 * Attaches change, input, and delegated click listeners across all controls.
 *
 * @returns {void}
 */
function attachListeners() {
  if (els.extensionEnabled) {
    els.extensionEnabled.addEventListener("change", (/** @type {Event} */ e) => {
      const checked = /** @type {HTMLInputElement} */ (e.target).checked;
      saveSetting("extensionEnabled", checked);
      showToast(checked ? "YT Adjust active" : "YT Adjust paused", { durationMs: 1800 });
    });
  }

  bindToggle(els.qualityEnabled, "qualityEnabled", els.qualitySelect);
  bindToggle(els.sponsorblockEnabled, "sponsorblockEnabled", els.sponsorblockSettings);
  bindToggle(els.sponsorblockNotify, "sponsorblockNotify");
  bindToggle(els.volumeGestureEnabled, "volumeGestureEnabled", els.volumeSettings);
  bindToggle(els.speedControlEnabled, "speedControlEnabled", els.speedStep);
  bindToggle(els.volumeBoostEnabled, "volumeBoostEnabled", els.volumeBoostLevel);
  bindToggle(els.miniPlayerEnabled, "miniPlayerEnabled");
  bindToggle(els.pipEnabled, "pipEnabled", els.pipSettings);
  bindToggle(els.pipAutoOnTabSwitch, "pipAutoOnTabSwitch");
  bindToggle(els.pauseOtherTabsEnabled, "pauseOtherTabsEnabled");

  if (els.qualitySelect) {
    els.qualitySelect.addEventListener("change", (/** @type {Event} */ e) => {
      saveSetting("quality", /** @type {HTMLSelectElement} */ (e.target).value);
    });
  }

  if (els.speedStep) {
    els.speedStep.addEventListener("change", (/** @type {Event} */ e) => {
      const parsed = parseFloat(/** @type {HTMLSelectElement} */ (e.target).value);
      if (Number.isFinite(parsed) && parsed > 0) saveSetting("speedStep", parsed);
    });
  }

  if (els.volumeBoostLevel) {
    els.volumeBoostLevel.addEventListener("change", (/** @type {Event} */ e) => {
      const parsed = parseFloat(/** @type {HTMLSelectElement} */ (e.target).value);
      if (Number.isFinite(parsed) && VALID_BOOST_LEVELS.includes(parsed)) {
        saveSetting("volumeBoostLevel", parsed);
      }
    });
  }

  if (els.volumeStep) {
    els.volumeStep.addEventListener("input", (/** @type {Event} */ e) => {
      syncVolumeSliderVisual(/** @type {HTMLInputElement} */ (e.target).value);
    });
    els.volumeStep.addEventListener("change", (/** @type {Event} */ e) => {
      const parsed = parseInt(/** @type {HTMLInputElement} */ (e.target).value, 10);
      if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 10) {
        syncVolumeSliderVisual(parsed);
        saveSetting("volumeStep", parsed);
      }
    });
  }

  if (els.sbPresetsRow && typeof els.sbPresetsRow.addEventListener === "function") {
    els.sbPresetsRow.addEventListener("click", (/** @type {Event} */ e) => {
      const target = /** @type {HTMLElement | null} */ (e.target);
      const btn = target?.closest ? target.closest("[data-preset]") : null;
      const preset = btn?.getAttribute("data-preset") || "";
      if (preset) applyCategoryPreset(preset);
    });
  }

  if (els.sponsorblockChipsGrid && typeof els.sponsorblockChipsGrid.addEventListener === "function") {
    els.sponsorblockChipsGrid.addEventListener("change", (/** @type {Event} */ e) => {
      const target = /** @type {HTMLElement | null} */ (e.target);
      if (target?.classList?.contains("category-cb")) persistSponsorBlockCategories();
    });
  } else if (els.categoryCbs) {
    els.categoryCbs.forEach((/** @type {HTMLInputElement} */ cb) => {
      cb.addEventListener("change", persistSponsorBlockCategories);
    });
  }

  if (els.clearStatsBtn) {
    els.clearStatsBtn.addEventListener("click", clearStats);
  }

  if (els.resetDefaultsBtn) {
    els.resetDefaultsBtn.addEventListener("click", resetDefaults);
  }

  if (els.popupToastUndoBtn) {
    els.popupToastUndoBtn.addEventListener("click", undoLastReset);
  }

  // Pause toast auto-dismiss while hovered or focused for keyboard accessibility
  if (els.popupToast && typeof els.popupToast.addEventListener === "function") {
    const pauseTimer = () => {
      if (toastDismissTimer) {
        clearTimeout(toastDismissTimer);
        toastDismissTimer = null;
      }
    };
    const resumeTimer = () => {
      if (els.popupToast && !els.popupToast.hidden) {
        scheduleToastDismiss(toastHasUndo ? 2500 : 1200);
      }
    };
    els.popupToast.addEventListener("mouseenter", pauseTimer);
    els.popupToast.addEventListener("mouseleave", resumeTimer);
    els.popupToast.addEventListener("focusin", pauseTimer);
    els.popupToast.addEventListener("focusout", resumeTimer);
  }

  if (els.exportSettingsBtn) {
    els.exportSettingsBtn.addEventListener("click", () => {
      showToast(downloadSettingsBackup(currentSettings) ? "Settings exported" : "Export unavailable");
    });
  }

  if (els.importSettingsBtn && els.importSettingsInput) {
    els.importSettingsBtn.addEventListener("click", () => {
      els.importSettingsInput.value = "";
      els.importSettingsInput.click();
    });
    els.importSettingsInput.addEventListener("change", async (/** @type {Event} */ e) => {
      const file = /** @type {HTMLInputElement} */ (e.target).files?.[0];
      if (!file) return;
      try {
        const result = parseSettingsBackup(await file.text());
        if (!result.ok) {
          showToast(result.error);
          return;
        }
        applySettings(result.settings);
        saveAllSettings(result.settings);
        showToast("Settings imported");
      } catch (_) {
        showToast("Could not read backup file");
      }
    });
  }
}

/**
 * Bootstraps the popup controller: hydrates synchronously from localStorage for
 * <1ms frame-0 readiness, wires tabs and live bar, then syncs async storage & tab state.
 *
 * @returns {void}
 */
function initPopup() {
  cacheElements();

  try {
    const versionEl =
      typeof document !== "undefined" && typeof document.querySelector === "function"
        ? document.querySelector(".version")
        : null;
    if (versionEl) {
      const manifestVer =
        typeof chrome !== "undefined" && chrome?.runtime?.getManifest
          ? chrome.runtime.getManifest()?.version
          : undefined;
      versionEl.textContent = `v${manifestVer || EXTENSION_VERSION}`;
    }
  } catch (_) {}

  // Synchronous frame-0 hydration before async chrome.storage resolves
  try {
    if (typeof localStorage !== "undefined") {
      const cached = localStorage.getItem(LOCAL_SETTINGS_KEY);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (parsed && typeof parsed === "object") {
          applySettings(/** @type {ExtensionSettings} */ ({ ...DEFAULT_SETTINGS, ...parsed }));
        }
      }
      const cachedStats = localStorage.getItem(LOCAL_STATS_KEY);
      if (cachedStats) {
        const parsedStats = JSON.parse(cachedStats);
        if (parsedStats && typeof parsedStats === "object") renderStats(parsedStats);
      }
    }
  } catch (_) {}

  initTabs(els.popupTablist);
  liveBarController = initLiveBar(
    {
      liveIdleView: els.liveIdleView,
      liveWatchView: els.liveWatchView,
      liveStatusDot: els.liveStatusDot,
      liveIdleText: els.liveIdleText,
      openYoutubeBtn: els.openYoutubeBtn,
      liveTitle: els.liveTitle,
      liveQualityBadge: els.liveQualityBadge,
      liveSpeedGroup: els.liveSpeedGroup,
      liveBoostBtn: els.liveBoostBtn,
      livePipBtn: els.livePipBtn,
    },
    {
      getStats: () => currentStats,
      getSettings: () => currentSettings,
      onFeedback: (msg) => showToast(msg),
    }
  );

  loadSettings();
  attachListeners();
  liveBarController.refresh().catch(() => {});
}

// Dead-code-eliminated test hooks (0 bytes in production dist/popup.js)
if (typeof __YT_ADJUST_TEST__ !== "undefined" && __YT_ADJUST_TEST__) {
  globalThis.__ytAdjustExports = {
    EXTENSION_VERSION,
    DEFAULT_SETTINGS,
    MODULE_TOGGLE_KEYS,
    cacheElements,
    attachListeners,
    applySettings,
    loadSettings,
    saveSetting,
    saveAllSettings,
    resetDefaults,
    undoLastReset,
    toggleVisibility,
    syncVolumeSliderVisual,
    updateActiveCount,
    applyCategoryPreset,
    clearStats,
    renderStats,
    showToast,
    hideToast,
    formatSavedTime,
    formatStatsSummary,
    serializeSettingsBackup,
    parseSettingsBackup,
    initTabs,
    initLiveBar,
    initPopup,
  };
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initPopup);
  } else {
    initPopup();
  }
}
