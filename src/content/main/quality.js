// =============================================================================
// YT Adjust — Auto Quality Engine (v2.6.0)
// =============================================================================
// Primary path: silent #movie_player API (getAvailableQualityLevels +
// setPlaybackQualityRange + localStorage["yt-player-quality"] numeric height).
// Never opens YouTube's settings menu or triggers Premium upsell modals on the
// API path. Keeps a compact menu automation fallback for older/custom players.
// =============================================================================

import {
  state,
  debugLog,
  isMasterEnabled,
  isWatchPage,
  sleep,
  QUALITY_MAX_RETRIES,
  QUALITY_RETRY_DELAY_MS,
  QUALITY_HIERARCHY,
  QUALITY_TO_LABEL,
  QUALITY_TO_HEIGHT,
  STORAGE_QUALITY_HEIGHT,
} from "./state.js";
import { getPlayer, getVideo, isAdPlaying } from "./dom.js";

let qualityMenuBusy = false;

/**
 * Writes the preferred numeric resolution height to localStorage["yt-player-quality"]
 * and sessionStorage["yt-player-quality"] in YouTube's double-stringified schema.
 *
 * @param {string} qualityCode
 * @returns {void}
 */
export function persistYouTubeQualityStorage(qualityCode) {
  const height = STORAGE_QUALITY_HEIGHT[qualityCode] || QUALITY_TO_HEIGHT[qualityCode];
  if (!height || state._lastPersistedQualityHeight === height) return;
  try {
    const now = Date.now();
    const dataPayload = JSON.stringify({ quality: height, previousQuality: height });
    if (typeof localStorage !== "undefined" && typeof localStorage.setItem === "function") {
      localStorage.setItem(
        "yt-player-quality",
        JSON.stringify({
          data: dataPayload,
          creation: now,
          expiration: now + 31104000000,
        })
      );
    }
    if (typeof sessionStorage !== "undefined" && typeof sessionStorage.setItem === "function") {
      sessionStorage.setItem(
        "yt-player-quality",
        JSON.stringify({
          data: dataPayload,
          creation: now,
        })
      );
    }
    state._lastPersistedQualityHeight = height;
  } catch (_) {}
}

/**
 * Resolves the highest available quality tier at or below preferredQuality,
 * or the lowest available tier above it when all streams exceed preferredQuality.
 *
 * @param {string[]} availableLevels
 * @param {string} preferredQuality
 * @returns {string}
 */
export function resolveBestAvailableQuality(availableLevels, preferredQuality) {
  if (!Array.isArray(availableLevels) || availableLevels.length === 0) return "";
  if (preferredQuality === "auto") return "auto";
  if (availableLevels.includes(preferredQuality)) return preferredQuality;

  const startIdx = QUALITY_HIERARCHY.indexOf(preferredQuality);
  if (startIdx !== -1) {
    for (let i = startIdx; i < QUALITY_HIERARCHY.length; i++) {
      if (availableLevels.includes(QUALITY_HIERARCHY[i])) {
        return QUALITY_HIERARCHY[i];
      }
    }
    for (let i = startIdx - 1; i >= 0; i--) {
      if (availableLevels.includes(QUALITY_HIERARCHY[i])) {
        return QUALITY_HIERARCHY[i];
      }
    }
  }

  return availableLevels[0];
}

/**
 * Applies a specific quality immediately (used by popup live action SET_QUALITY).
 *
 * @param {string} qualityCode
 * @returns {void}
 */
export function setQualityNow(qualityCode) {
  if (!qualityCode || !QUALITY_TO_LABEL[qualityCode]) return;
  state.settings.quality = qualityCode;
  state.qualityRetryCount = 0;
  state._qualityLockedForVideo = false;
  state._lastQualityAttemptTime = 0;
  applyQuality();
}

/**
 * Applies the configured preferred video quality level.
 * Deduplicates burst startup events (onNavigate, loadeddata, yt-player-updated,
 * onStateChange) so quality enforcement runs cleanly once per stream.
 *
 * @returns {Promise<void>}
 */
export async function applyQuality() {
  if (!isMasterEnabled() || !state.settings.qualityEnabled) return;
  if (!isWatchPage()) return;
  if (state._qualityLockedForVideo) return;

  const player = getPlayer();
  if (!player) {
    retryQuality();
    return;
  }
  if (isAdPlaying()) {
    if (state.qualityRetryTimer) clearTimeout(state.qualityRetryTimer);
    state.qualityRetryTimer = setTimeout(applyQuality, QUALITY_RETRY_DELAY_MS);
    return;
  }

  const targetQuality = state.settings.quality;
  const targetLabel = QUALITY_TO_LABEL[targetQuality];
  if (!targetLabel) return;

  // Deduplicate rapid back-to-back triggers fired within 80ms of each other
  const now = Date.now();
  if (state._lastQualityAttemptTime && now - state._lastQualityAttemptTime < 80) {
    return;
  }
  state._lastQualityAttemptTime = now;

  persistYouTubeQualityStorage(targetQuality);

  // 1. Primary path: Direct #movie_player API (silent, instant, zero UI popups)
  if (
    typeof player.getAvailableQualityLevels === "function" &&
    (typeof player.setPlaybackQualityRange === "function" ||
      typeof player.setPlaybackQuality === "function")
  ) {
    try {
      const availableLevels = player.getAvailableQualityLevels();
      if (Array.isArray(availableLevels)) {
        if (availableLevels.length === 0) {
          retryQuality();
          return;
        }
        const resolvedQuality = resolveBestAvailableQuality(availableLevels, targetQuality);
        if (resolvedQuality) {
          if (
            typeof player.getPlaybackQuality === "function" &&
            player.getPlaybackQuality() === resolvedQuality
          ) {
            state._qualityLockedForVideo = true;
            return;
          }
          if (typeof player.setPlaybackQuality === "function") {
            player.setPlaybackQuality(resolvedQuality);
          }
          if (typeof player.setPlaybackQualityRange === "function") {
            player.setPlaybackQualityRange(resolvedQuality, resolvedQuality);
          }
          persistYouTubeQualityStorage(resolvedQuality);
          state._qualityLockedForVideo = true;
          debugLog(`Quality set to ${resolvedQuality} via player API`);
          return;
        }
      }
    } catch (_) {
      // Fall through to secondary checks and menu fallback
    }
  }

  // 2. Check current quality label if exposed
  if (typeof player.getPlaybackQualityLabel === "function") {
    const currentLabel = player.getPlaybackQualityLabel();
    if (currentLabel && currentLabel.startsWith(targetLabel)) {
      state._qualityLockedForVideo = true;
      return;
    }
  }

  // 3. Check video element height as secondary indicator
  const video = getVideo();
  const expectedHeight = QUALITY_TO_HEIGHT[targetQuality];
  if (video && expectedHeight && video.videoHeight === expectedHeight) {
    state._qualityLockedForVideo = true;
    return;
  }

  // 4. Fallback: Automate settings menu only when player API methods are absent
  try {
    await setQualityViaMenu(player, targetLabel);
    state._qualityLockedForVideo = true;
  } catch (err) {
    debugLog("Quality menu automation failed:", err instanceof Error ? err.message : String(err));
    retryQuality();
  } finally {
    dismissPremiumModal();
  }
}

/**
 * Checks whether a quality menu item represents a paid YouTube Premium upsell
 * ("1080p Premium HD" / "Enhanced bitrate") so we never click a paywall trigger.
 *
 * @param {Element} opt
 * @returns {boolean}
 */
export function isPremiumQualityOption(opt) {
  if (typeof opt.querySelector === "function") {
    if (
      opt.querySelector(
        ".ytp-premium-label, [class*='premium'], .ytp-menuitem-premium, .ytp-premium-badge"
      )
    ) {
      return true;
    }
    const sublabel = opt.querySelector(".ytp-menuitem-sublabel, .ytp-menuitem-content");
    if (sublabel && sublabel.textContent) {
      const subText = sublabel.textContent.toLowerCase();
      if (
        subText.includes("enhanced") ||
        subText.includes("bitrate") ||
        subText.includes("premium")
      ) {
        return true;
      }
    }
  }

  if (typeof opt.className === "string" && opt.className.toLowerCase().includes("premium")) {
    return true;
  }

  const labelEl = typeof opt.querySelector === "function" ? opt.querySelector(".ytp-menuitem-label") : null;
  const fullText = `${opt.textContent || ""} ${labelEl?.textContent || ""} ${
    typeof opt.getAttribute === "function" ? opt.getAttribute("aria-label") || "" : ""
  }`.toLowerCase();

  return fullText.includes("premium") || fullText.includes("enhanced") || fullText.includes("bitrate");
}

/**
 * Selects the standard (non-premium) quality menu option matching resolutionLabel.
 *
 * @param {NodeListOf<Element> | Element[]} qualityOptions
 * @param {string} resolutionLabel
 * @returns {HTMLElement | null}
 */
export function findQualityOption(qualityOptions, resolutionLabel) {
  /** @type {HTMLElement[]} */
  const matches = [];

  for (const opt of qualityOptions) {
    const label = opt.querySelector(".ytp-menuitem-label");
    if (!label || !label.textContent) continue;
    if (label.textContent.trim().startsWith(resolutionLabel)) {
      matches.push(/** @type {HTMLElement} */ (opt));
    }
  }

  if (matches.length === 0) return null;

  const standardMatches = matches.filter((opt) => !isPremiumQualityOption(opt));
  if (standardMatches.length > 0) {
    return standardMatches[standardMatches.length - 1];
  }

  // YouTube always renders the Premium upsell first and standard tier below it
  if (matches.length > 1) {
    return matches[matches.length - 1];
  }

  if (isPremiumQualityOption(matches[0])) {
    return null;
  }

  return matches[0];
}

/**
 * Dismisses YouTube Premium upsell dialogs ("Not now" / "No thanks" / "Dismiss").
 * Called only after menu-automation fallback (never on every SPA navigation) to
 * avoid walking ytd-popup-container's full subtree on normal page transitions.
 *
 * @returns {boolean}
 */
export function dismissPremiumModal() {
  const dialogs = document.querySelectorAll(
    "ytd-popup-container, tp-yt-paper-dialog, ytd-modal-with-title-and-button-renderer, .yt-mealbar-promo-renderer, .ytd-mealbar-promo-renderer"
  );
  for (const dialog of dialogs) {
    const dialogText = (dialog.textContent || "").trim().toLowerCase();
    const buttons = dialog.querySelectorAll("button, yt-button-renderer, tp-yt-paper-button");
    for (const btn of buttons) {
      const text = (btn.textContent || "").trim().toLowerCase();
      if (text === "not now" || text === "no thanks" || text === "dismiss") {
        const isPremiumDialog =
          dialogText === text ||
          dialogText.includes("premium") ||
          dialogText.includes("enhanced") ||
          dialogText.includes("bitrate") ||
          dialogText.includes("trial") ||
          dialogText.includes("membership");
        if (isPremiumDialog) {
          /** @type {HTMLElement} */ (btn).click();
          return true;
        }
      }
    }
  }
  return false;
}

/**
 * Fallback menu automation when #movie_player does not expose direct quality APIs.
 * Guarded by qualityMenuBusy mutex to prevent concurrent menu toggles.
 *
 * @param {YouTubePlayerElement} player
 * @param {string} targetLabel
 * @returns {Promise<void>}
 */
export async function setQualityViaMenu(player, targetLabel) {
  if (qualityMenuBusy) {
    retryQuality();
    return;
  }
  const settingsBtn = /** @type {HTMLElement | null} */ (
    player.querySelector(".ytp-settings-button")
  );
  if (!settingsBtn) throw new Error("settings button not found");

  qualityMenuBusy = true;
  try {
    settingsBtn.click();
    await sleep(300);

    const menuItems = player.querySelectorAll(".ytp-menuitem");
    /** @type {HTMLElement | null} */
    let qualityItem = null;
    for (const item of menuItems) {
      const label = item.querySelector(".ytp-menuitem-label");
      if (label && label.textContent && label.textContent.trim() === "Quality") {
        qualityItem = /** @type {HTMLElement} */ (item);
        break;
      }
    }

    if (!qualityItem) {
      settingsBtn.click();
      throw new Error("Quality menu item not found");
    }

    qualityItem.click();
    await sleep(300);

    const qualityOptions = player.querySelectorAll(".ytp-menuitem");
    let targetOption = findQualityOption(qualityOptions, targetLabel);

    if (!targetOption && targetLabel !== "Auto") {
      const qualityOrder = ["2160p", "1440p", "1080p", "720p", "480p", "360p", "240p", "144p"];
      const targetIndex = qualityOrder.indexOf(targetLabel);
      if (targetIndex !== -1) {
        for (let i = targetIndex + 1; i < qualityOrder.length; i++) {
          targetOption = findQualityOption(qualityOptions, qualityOrder[i]);
          if (targetOption) break;
        }
      }
    }

    if (targetOption) {
      if (targetOption.getAttribute("aria-checked") !== "true") {
        targetOption.click();
      } else {
        settingsBtn.click();
      }
    } else {
      settingsBtn.click();
    }

    await sleep(350);
    dismissPremiumModal();
  } finally {
    qualityMenuBusy = false;
  }
}

/**
 * Schedules a delayed retry for quality enforcement up to QUALITY_MAX_RETRIES.
 *
 * @returns {void}
 */
export function retryQuality() {
  if (state.qualityRetryCount >= QUALITY_MAX_RETRIES) return;
  state.qualityRetryCount++;
  if (state.qualityRetryTimer) {
    clearTimeout(state.qualityRetryTimer);
  }
  state.qualityRetryTimer = setTimeout(applyQuality, QUALITY_RETRY_DELAY_MS);
}
