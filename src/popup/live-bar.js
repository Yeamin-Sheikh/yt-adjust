/**
 * YT Adjust: Contextual Live "Now Playing" Control Bar (v2.6.0)
 * ==============================================================
 * Queries the active YouTube watch tab non-blockingly via chrome.tabs.sendMessage
 * (using existing host_permissions with zero extra permissions) to surface live
 * video title, quality, speed presets, volume boost, and Picture-in-Picture controls.
 * Gracefully falls back to a calm ready/stats bar on non-YouTube tabs or mocks.
 */

import { formatStatsSummary } from "./backup.js";

/** @type {Record<string, string>} */
const QUALITY_DISPLAY_MAP = {
  highres: "4K",
  hd2160: "4K",
  hd1440: "1440p",
  hd1080: "1080p",
  hd720: "720p",
  large: "480p",
  medium: "360p",
  small: "240p",
  tiny: "144p",
  auto: "Auto",
};

/**
 * Formats a player quality label for the compact live badge.
 *
 * @param {PlayerLiveState} state
 * @returns {string}
 */
function resolveQualityBadgeText(state) {
  if (state.isLive) return "LIVE";
  if (typeof state.qualityLabel === "string" && state.qualityLabel.trim().length > 0) {
    return state.qualityLabel.trim();
  }
  if (typeof state.quality === "string" && QUALITY_DISPLAY_MAP[state.quality]) {
    return QUALITY_DISPLAY_MAP[state.quality];
  }
  return "Auto";
}

/**
 * Sends a message to a specific tab and resolves with the response or null on error.
 * Suppresses chrome.runtime.lastError cleanly when the tab is not a YouTube watch page.
 *
 * @param {number} tabId
 * @param {Record<string, any>} message
 * @returns {Promise<any>}
 */
function sendTabMessageSafe(tabId, message) {
  return new Promise((resolve) => {
    if (typeof chrome === "undefined" || !chrome?.tabs?.sendMessage) {
      resolve(null);
      return;
    }
    try {
      chrome.tabs.sendMessage(tabId, message, (response) => {
        if (chrome.runtime && chrome.runtime.lastError) {
          resolve(null);
          return;
        }
        resolve(response || null);
      });
    } catch (_) {
      resolve(null);
    }
  });
}

/**
 * Queries the currently active tab in the focused window without requiring the tabs permission.
 *
 * @returns {Promise<chrome.tabs.Tab | null>}
 */
function queryActiveTabSafe() {
  return new Promise((resolve) => {
    if (typeof chrome === "undefined" || !chrome?.tabs?.query) {
      resolve(null);
      return;
    }
    try {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        if (chrome.runtime && chrome.runtime.lastError) {
          resolve(null);
          return;
        }
        resolve(Array.isArray(tabs) && tabs.length > 0 ? tabs[0] : null);
      });
    } catch (_) {
      resolve(null);
    }
  });
}

/**
 * Initializes the contextual live bar and attaches delegated click handlers.
 *
 * @param {{
 *   liveIdleView: HTMLElement | null,
 *   liveWatchView: HTMLElement | null,
 *   liveStatusDot: HTMLElement | null,
 *   liveIdleText: HTMLElement | null,
 *   openYoutubeBtn: HTMLButtonElement | null,
 *   liveTitle: HTMLElement | null,
 *   liveQualityBadge: HTMLElement | null,
 *   liveSpeedGroup: HTMLElement | null,
 *   liveBoostBtn: HTMLButtonElement | null,
 *   livePipBtn: HTMLButtonElement | null
 * }} els
 * @param {{
 *   getStats: () => ExtensionStats,
 *   getSettings: () => ExtensionSettings,
 *   onFeedback?: (msg: string) => void
 * }} hooks
 */
export function initLiveBar(els, hooks) {
  /** @type {number | null} */
  let activeTabId = null;
  /** @type {PlayerLiveState | null} */
  let lastLiveState = null;

  /**
   * Renders the non-watch / idle bar copy reflecting paused state and real SponsorBlock stats.
   *
   * @returns {void}
   */
  function renderIdleState() {
    if (els.liveWatchView) els.liveWatchView.hidden = true;
    if (els.liveIdleView) els.liveIdleView.hidden = false;

    const settings = hooks.getSettings();
    const isEnabled = settings ? settings.extensionEnabled !== false : true;
    const stats = hooks.getStats();

    if (els.liveStatusDot && els.liveStatusDot.classList) {
      els.liveStatusDot.classList.toggle("is-paused", !isEnabled);
    }

    if (els.liveIdleText) {
      if (!isEnabled) {
        els.liveIdleText.textContent = "YT Adjust is paused";
      } else if (stats && stats.skipsCount > 0) {
        els.liveIdleText.textContent = formatStatsSummary(stats, true);
      } else {
        els.liveIdleText.textContent = "Ready on YouTube";
      }
    }
  }

  /**
   * Renders live playback controls synced with the active YouTube watch page.
   *
   * @param {PlayerLiveState} state
   * @returns {void}
   */
  function renderWatchState(state) {
    lastLiveState = state;
    if (els.liveIdleView) els.liveIdleView.hidden = true;
    if (els.liveWatchView) els.liveWatchView.hidden = false;

    if (els.liveTitle) {
      const cleanTitle =
        typeof state.title === "string" && state.title.trim().length > 0
          ? state.title.trim().replace(/\s*-\s*YouTube$/i, "")
          : "YouTube video";
      els.liveTitle.textContent = cleanTitle;
      els.liveTitle.title = cleanTitle;
    }

    if (els.liveQualityBadge) {
      els.liveQualityBadge.textContent = resolveQualityBadgeText(state);
    }

    const activeRate = Number.isFinite(state.playbackRate) ? state.playbackRate : 1;
    if (els.liveSpeedGroup && typeof els.liveSpeedGroup.querySelectorAll === "function") {
      const pills = els.liveSpeedGroup.querySelectorAll("[data-speed]");
      pills.forEach((btn) => {
        const speedVal = parseFloat(btn.getAttribute("data-speed") || "1");
        const isMatch = Math.abs(speedVal - activeRate) < 0.02;
        btn.setAttribute("aria-pressed", String(isMatch));
      });
    }

    if (els.liveBoostBtn) {
      const boostActive = Boolean(state.boostActive);
      const settings = hooks.getSettings();
      const rawLevel =
        typeof state.boostLevel === "number" && Number.isFinite(state.boostLevel)
          ? state.boostLevel
          : settings?.volumeBoostLevel || 1.5;
      const pct = rawLevel > 10 ? Math.round(rawLevel) : Math.round(rawLevel * 100);
      els.liveBoostBtn.setAttribute("aria-pressed", String(boostActive));
      els.liveBoostBtn.textContent = boostActive ? `${pct}%` : "Boost";
    }

    if (els.livePipBtn) {
      els.livePipBtn.setAttribute("aria-pressed", String(Boolean(state.pipActive)));
    }
  }

  /**
   * Executes a live player action on the active YouTube tab and refreshes button states.
   *
   * @param {string} action
   * @param {any} [value]
   * @returns {Promise<void>}
   */
  async function dispatchTabAction(action, value) {
    if (activeTabId === null) return;
    const response = await sendTabMessageSafe(activeTabId, {
      type: "TAB_ACTION",
      action,
      value,
    });
    const nextState = response && response.state ? response.state : response;
    if (nextState && nextState.onWatchPage) {
      renderWatchState(nextState);
    }
  }

  /**
   * Non-blocking probe for active YouTube watch-page state on popup open.
   *
   * @returns {Promise<void>}
   */
  async function refresh() {
    renderIdleState();
    const tab = await queryActiveTabSafe();
    if (!tab || typeof tab.id !== "number") return;

    // Skip non-YouTube tabs when URL is visible via host_permissions
    if (typeof tab.url === "string" && tab.url.length > 0 && !tab.url.includes("youtube.com")) {
      return;
    }

    const response = await sendTabMessageSafe(tab.id, { type: "GET_TAB_STATE" });
    const liveState = response && response.state ? response.state : response;
    if (liveState && liveState.onWatchPage) {
      activeTabId = tab.id;
      renderWatchState(liveState);
    }
  }

  // Delegated quick-speed preset clicks
  if (els.liveSpeedGroup && typeof els.liveSpeedGroup.addEventListener === "function") {
    els.liveSpeedGroup.addEventListener("click", (event) => {
      const target = /** @type {HTMLElement | null} */ (event.target);
      const btn =
        target && typeof target.closest === "function"
          ? /** @type {HTMLElement | null} */ (target.closest("[data-speed]"))
          : null;
      if (!btn) return;
      const nextSpeed = parseFloat(btn.getAttribute("data-speed") || "1");
      if (Number.isFinite(nextSpeed) && nextSpeed > 0) {
        dispatchTabAction("SET_SPEED", nextSpeed);
      }
    });
  }

  if (els.liveBoostBtn && typeof els.liveBoostBtn.addEventListener === "function") {
    els.liveBoostBtn.addEventListener("click", () => {
      dispatchTabAction("TOGGLE_BOOST");
    });
  }

  if (els.livePipBtn && typeof els.livePipBtn.addEventListener === "function") {
    els.livePipBtn.addEventListener("click", () => {
      dispatchTabAction("TOGGLE_PIP");
    });
  }

  if (els.openYoutubeBtn && typeof els.openYoutubeBtn.addEventListener === "function") {
    els.openYoutubeBtn.addEventListener("click", () => {
      if (typeof chrome !== "undefined" && chrome?.tabs?.create) {
        try {
          chrome.tabs.create({ url: "https://www.youtube.com" });
          return;
        } catch (_) {}
      }
      if (typeof window !== "undefined" && typeof window.open === "function") {
        window.open("https://www.youtube.com", "_blank", "noopener");
      }
    });
  }

  return {
    refresh,
    renderIdleState,
    renderWatchState,
    getLastLiveState: () => lastLiveState,
  };
}
