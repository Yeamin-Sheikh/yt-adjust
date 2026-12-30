// =============================================================================
// YT Adjust — Picture-in-Picture (Alt+P & MediaSession Auto-PiP) (v2.6.0)
// =============================================================================
// Lazy watch-only lifecycle: attaches listeners only on /watch when enabled and
// tears them down cleanly on non-watch pages or master pause. Uses a coalesced
// single-pass Blink surface restore instead of 4x staggered full-page resize storms.
// =============================================================================

import { state, debugLog, isMasterEnabled, isWatchPage } from "./state.js";
import { getPlayer, getVideo, isAdPlaying, isInlinePreviewVideo } from "./dom.js";
import { showStatusOverlay } from "./controls.js";
import {
  deactivateMiniPlayer,
  onMiniPlayerScroll,
  ensureSizeButtonVisible,
  setIsInternalResizeDispatch,
} from "./miniplayer.js";

let pipInitialized = false;
let pipToggling = false;
let autoPipToggling = false;
let recoveringOrphanedPip = false;
let lastOrphanedPipRecoveryTime = 0;
let pendingExitAutoPip = false;
let lastPipMouseMoveCheck = 0;
let pipReturnListenersBound = false;
/** @type {number | null} */
let _pipRestoreRafId = null;

function attachPipReturnListeners() {
  if (pipReturnListenersBound) return;
  pipReturnListenersBound = true;
  window.addEventListener("pageshow", checkPipReturn);
  document.addEventListener("focusin", checkPipReturn, true);
  document.addEventListener("pointerdown", checkPipReturn, true);
}

export function detachPipReturnListeners() {
  if (!pipReturnListenersBound) return;
  pipReturnListenersBound = false;
  window.removeEventListener("pageshow", checkPipReturn);
  document.removeEventListener("focusin", checkPipReturn, true);
  document.removeEventListener("pointerdown", checkPipReturn, true);
}

function hasMediaSessionPipSupport() {
  return Boolean(
    typeof navigator !== "undefined" &&
      navigator.mediaSession &&
      typeof navigator.mediaSession.setActionHandler === "function"
  );
}

function clearPipDeferredEnterTimer() {
  if (state._pipDeferredEnterTimer) {
    clearTimeout(state._pipDeferredEnterTimer);
    state._pipDeferredEnterTimer = null;
  }
}

function onPipMouseMove() {
  if (!document.pictureInPictureElement || state.pipManualTriggered) return;
  const now = Date.now();
  if (now - lastPipMouseMoveCheck > 500) {
    lastPipMouseMoveCheck = now;
    checkPipReturn();
  }
}

function clearPipCleanupTimers() {
  if (_pipRestoreRafId !== null && typeof cancelAnimationFrame === "function") {
    cancelAnimationFrame(_pipRestoreRafId);
    _pipRestoreRafId = null;
  }
  if (Array.isArray(state._pipCleanupTimers) && state._pipCleanupTimers.length > 0) {
    for (const timerId of state._pipCleanupTimers) {
      clearTimeout(timerId);
    }
    state._pipCleanupTimers = [];
  }
}

/**
 * Coalesced single-pass PiP exit surface restore: runs once immediately and
 * schedules a single guarded 220ms verification pass ONLY if Blink still reports
 * an orphaned :picture-in-picture interstitial or pending surface restore.
 *
 * @returns {void}
 */
function scheduleExitPipStateCleanup() {
  clearPipCleanupTimers();
  forceExitYouTubePipState();

  // Single guarded safety pass (replaces 3x staggered 50/200/500ms resize storms)
  const fallbackTimer = setTimeout(() => {
    state._pipCleanupTimers = [];
    const video = getVideo();
    let stillOrphaned = false;
    try {
      stillOrphaned = Boolean(
        video && typeof video.matches === "function" && video.matches(":picture-in-picture")
      );
    } catch (_) {}
    if (stillOrphaned || state.pipNeedsSurfaceRestore || document.pictureInPictureElement) {
      forceExitYouTubePipState();
    }
  }, 220);
  state._pipCleanupTimers = [fallbackTimer];
}

/**
 * Recovers a <video> trapped in Blink's orphaned :picture-in-picture interstitial.
 *
 * @param {HTMLVideoElement} video
 * @returns {void}
 */
function recoverOrphanedBlinkPipState(video) {
  if (!video || document.pictureInPictureElement || pipToggling || autoPipToggling || recoveringOrphanedPip) {
    return;
  }
  const now = Date.now();
  if (lastOrphanedPipRecoveryTime && now - lastOrphanedPipRecoveryTime < 1500) return;
  recoveringOrphanedPip = true;
  lastOrphanedPipRecoveryTime = now;
  try {
    if (typeof video.requestPictureInPicture === "function") {
      const req = video.requestPictureInPicture();
      if (req && typeof req.then === "function") {
        req
          .then(() => {
            if (document.pictureInPictureElement) {
              return document.exitPictureInPicture();
            }
          })
          .catch(() => {})
          .finally(() => {
            recoveringOrphanedPip = false;
          });
        return;
      }
    }
  } catch (_) {}
  recoveringOrphanedPip = false;
}

/**
 * Handles tab return across Chromium/Helium, deferring renderer exit by 180ms
 * when MediaSession initiated Auto-PiP so AutoPictureInPictureTabHelper closes
 * the PiP window without a Mojo IPC race.
 *
 * @returns {void}
 */
export function checkPipReturn() {
  clearPipDeferredEnterTimer();
  if (document.pictureInPictureElement && !state.pipManualTriggered) {
    if (state.pipEnteredViaMediaSession) {
      if (!state._pipDeferredExitTimer) {
        state._pipDeferredExitTimer = setTimeout(() => {
          state._pipDeferredExitTimer = null;
          state.pipEnteredViaMediaSession = false;
          if (document.pictureInPictureElement && !state.pipManualTriggered) {
            exitAutoPip();
          } else if (state.pipNeedsSurfaceRestore && document.visibilityState !== "hidden") {
            scheduleExitPipStateCleanup();
          }
        }, 180);
      }
      return;
    }

    const elapsed = Date.now() - (state.pipEnteredTime || 0);
    if (elapsed > 500) {
      if (state._pipDeferredExitTimer) {
        clearTimeout(state._pipDeferredExitTimer);
        state._pipDeferredExitTimer = null;
      }
      exitAutoPip();
    } else if (!state._pipDeferredExitTimer) {
      const remaining = Math.max(50, 520 - Math.max(0, elapsed));
      state._pipDeferredExitTimer = setTimeout(() => {
        state._pipDeferredExitTimer = null;
        if (document.pictureInPictureElement && !state.pipManualTriggered) {
          exitAutoPip();
        } else if (state.pipNeedsSurfaceRestore && document.visibilityState !== "hidden") {
          scheduleExitPipStateCleanup();
        }
      }, remaining);
    }
  } else if (state.pipNeedsSurfaceRestore && document.visibilityState !== "hidden") {
    scheduleExitPipStateCleanup();
  }
}

/** @param {Event} e */
function onPipDocumentPlay(e) {
  const target = /** @type {HTMLVideoElement | null} */ (e.target);
  if (!target || target.tagName !== "VIDEO" || isInlinePreviewVideo(target)) return;
  bindPipVideo(target);
}

/**
 * Initializes Picture-in-Picture listeners on watch pages when enabled.
 *
 * @returns {void}
 */
export function setupPictureInPicture() {
  if (!isMasterEnabled() || !state.settings.pipEnabled) return;
  const shouldAuto = Boolean(state.settings.pipEnabled && state.settings.pipAutoOnTabSwitch);
  if (pipInitialized) {
    syncMediaSessionPipHandler(shouldAuto);
    return;
  }
  pipInitialized = true;

  syncMediaSessionPipHandler(shouldAuto);
  document.addEventListener("keydown", onPipKeyDown, true);
  document.addEventListener("visibilitychange", onPipVisibilityChange);
  window.addEventListener("blur", onPipWindowBlur);
  window.addEventListener("focus", onPipWindowFocus);
  document.addEventListener("leavepictureinpicture", onLeavePictureInPicture, true);
  document.addEventListener("enterpictureinpicture", onEnterPictureInPicture, true);
  document.addEventListener("play", onPipDocumentPlay, true);
}

/**
 * Tears down all Picture-in-Picture listeners and MediaSession handlers when
 * navigating off /watch or when PiP / master switch is disabled.
 *
 * @returns {void}
 */
export function teardownPictureInPicture() {
  clearPipDeferredEnterTimer();
  clearPipCleanupTimers();
  if (state._pipDeferredExitTimer) {
    clearTimeout(state._pipDeferredExitTimer);
    state._pipDeferredExitTimer = null;
  }
  syncMediaSessionPipHandler(false);
  detachPipReturnListeners();
  document.removeEventListener("mousemove", onPipMouseMove, true);

  if (pipInitialized) {
    pipInitialized = false;
    document.removeEventListener("keydown", onPipKeyDown, true);
    document.removeEventListener("visibilitychange", onPipVisibilityChange);
    window.removeEventListener("blur", onPipWindowBlur);
    window.removeEventListener("focus", onPipWindowFocus);
    document.removeEventListener("leavepictureinpicture", onLeavePictureInPicture, true);
    document.removeEventListener("enterpictureinpicture", onEnterPictureInPicture, true);
    document.removeEventListener("play", onPipDocumentPlay, true);
  }
}

/** @param {KeyboardEvent} e */
function onPipKeyDown(e) {
  if (!isMasterEnabled() || !state.settings.pipEnabled) return;
  if (e.repeat) return;

  if (
    e.altKey &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.isComposing &&
    (e.key === "p" || e.key === "P" || e.code === "KeyP")
  ) {
    if (typeof e.preventDefault === "function") e.preventDefault();
    if (typeof e.stopImmediatePropagation === "function") e.stopImmediatePropagation();
    togglePictureInPicture(true);
  }
}

/**
 * Toggles native Picture-in-Picture for the active YouTube video.
 *
 * @param {boolean} [showFeedback=false] - Shows brief bezel OSD on keyboard toggle
 * @returns {Promise<void>}
 */
export async function togglePictureInPicture(showFeedback = false) {
  if (!isMasterEnabled() || !state.settings.pipEnabled) return;
  if (pipToggling || autoPipToggling) return;
  if (!("pictureInPictureEnabled" in document) || !document.pictureInPictureEnabled) {
    return;
  }

  pipToggling = true;
  try {
    if (document.pictureInPictureElement) {
      state.pipAutoTriggered = false;
      state.pipManualTriggered = false;
      state.pipExitedTime = Date.now();
      state.pipNeedsSurfaceRestore = true;
      await document.exitPictureInPicture();
      if (showFeedback) showStatusOverlay("PiP off");
      scheduleExitPipStateCleanup();
    } else {
      const video = getVideo();
      if (!video) return;
      state.pipManualTriggered = true;
      state.pipAutoTriggered = false;
      state.pipNeedsSurfaceRestore = true;
      bindPipVideo(video);
      await video.requestPictureInPicture();
      if (showFeedback) showStatusOverlay("PiP on");
    }
  } catch (err) {
    debugLog("Picture-in-Picture toggle failed:", err);
  } finally {
    pipToggling = false;
    if (pendingExitAutoPip) {
      pendingExitAutoPip = false;
      exitAutoPip();
    }
  }
}

/**
 * Registers or unregisters the browser-level MediaSession enterpictureinpicture handler.
 *
 * @param {boolean} enable
 * @returns {void}
 */
export function syncMediaSessionPipHandler(enable) {
  if (
    typeof navigator === "undefined" ||
    !navigator.mediaSession ||
    typeof navigator.mediaSession.setActionHandler !== "function"
  ) {
    return;
  }
  try {
    const actionName = /** @type {any} */ ("enterpictureinpicture");
    if (enable) {
      navigator.mediaSession.setActionHandler(actionName, async () => {
        if (!isMasterEnabled() || !state.settings.pipEnabled || !state.settings.pipAutoOnTabSwitch) {
          return;
        }
        if (document.pictureInPictureElement || pipToggling || autoPipToggling) return;
        if (state.pipExitedTime && Date.now() - state.pipExitedTime < 800) return;
        if (isAdPlaying()) return;
        const video = getVideo();
        if (video && !video.paused && !video.ended) {
          clearPipDeferredEnterTimer();
          autoPipToggling = true;
          state.pipAutoTriggered = true;
          state.pipManualTriggered = false;
          state.pipEnteredViaMediaSession = true;
          state.pipNeedsSurfaceRestore = true;
          try {
            bindPipVideo(video);
            await video.requestPictureInPicture();
            state.pipEnteredTime = Date.now();
          } catch (_) {
            state.pipAutoTriggered = false;
            state.pipEnteredViaMediaSession = false;
          } finally {
            autoPipToggling = false;
            if (pendingExitAutoPip) {
              pendingExitAutoPip = false;
              exitAutoPip();
            }
          }
        }
      });
    } else {
      navigator.mediaSession.setActionHandler(actionName, null);
    }
  } catch (_) {}
}

/**
 * Automatically enters Picture-in-Picture when switching away from an active video tab.
 *
 * @returns {Promise<void>}
 */
async function triggerAutoPip() {
  clearPipDeferredEnterTimer();
  if (!isMasterEnabled() || !state.settings.pipEnabled || !state.settings.pipAutoOnTabSwitch) return;
  if (!("pictureInPictureEnabled" in document) || !document.pictureInPictureEnabled) return;
  if (document.pictureInPictureElement || pipToggling || autoPipToggling) return;
  if (state.pipManualTriggered || isAdPlaying()) return;

  const video = getVideo();
  const isPlaying = video && !video.paused && !video.ended;
  const hasData =
    video &&
    ((typeof video.readyState === "number" && video.readyState >= 2) ||
      (typeof video.currentTime === "number" && video.currentTime > 0 && video.readyState >= 1));

  if (isPlaying && hasData) {
    autoPipToggling = true;
    state.pipAutoTriggered = true;
    state.pipManualTriggered = false;
    state.pipEnteredViaMediaSession = false;
    state.pipNeedsSurfaceRestore = true;
    try {
      bindPipVideo(video);
      await video.requestPictureInPicture();
      state.pipEnteredTime = Date.now();
    } catch (_) {
      state.pipAutoTriggered = false;
    } finally {
      autoPipToggling = false;
      if (pendingExitAutoPip) {
        pendingExitAutoPip = false;
        exitAutoPip();
      }
    }
  }
}

/**
 * Automatically exits PiP if it was triggered on tab switch, preserving manual Alt+P PiP.
 *
 * @returns {Promise<void>}
 */
export async function exitAutoPip() {
  if (state.pipManualTriggered) return;
  clearPipDeferredEnterTimer();
  if (state._pipDeferredExitTimer) {
    clearTimeout(state._pipDeferredExitTimer);
    state._pipDeferredExitTimer = null;
  }
  if (pipToggling || autoPipToggling) {
    pendingExitAutoPip = true;
    return;
  }
  if (!document.pictureInPictureElement) {
    state.pipEnteredViaMediaSession = false;
    if (state.pipNeedsSurfaceRestore) {
      scheduleExitPipStateCleanup();
    }
    return;
  }

  autoPipToggling = true;
  state.pipExitedTime = Date.now();
  state.pipNeedsSurfaceRestore = true;
  state.pipEnteredViaMediaSession = false;
  try {
    state.pipAutoTriggered = false;
    await document.exitPictureInPicture();
    state.pipExitedTime = Date.now();
    scheduleExitPipStateCleanup();
  } catch (_) {
    scheduleExitPipStateCleanup();
  } finally {
    autoPipToggling = false;
    if (pendingExitAutoPip) {
      pendingExitAutoPip = false;
      exitAutoPip();
    }
  }
  state.pipAutoTriggered = false;
}

/**
 * Clears YouTube's internal PiP classes and restores inline video rendering using
 * targeted player methods instead of global window resize storms.
 *
 * @returns {void}
 */
export function forceExitYouTubePipState() {
  if (document.pictureInPictureElement) {
    if (
      !state.pipManualTriggered &&
      !state.pipEnteredViaMediaSession &&
      document.visibilityState === "visible" &&
      !pipToggling &&
      !autoPipToggling
    ) {
      try {
        const p = document.exitPictureInPicture();
        if (p && typeof p.catch === "function") p.catch(() => {});
      } catch (_) {}
    }
    return;
  }

  const moviePlayer = getPlayer();
  const video = getVideo();

  if (moviePlayer) {
    if (moviePlayer.classList && typeof moviePlayer.classList[Symbol.iterator] === "function") {
      /** @type {string[]} */
      const classesToRemove = [];
      for (const cls of moviePlayer.classList) {
        if (typeof cls === "string" && cls.toLowerCase().includes("pip")) {
          classesToRemove.push(cls);
        }
      }
      if (classesToRemove.length > 0 && typeof moviePlayer.classList.remove === "function") {
        moviePlayer.classList.remove(...classesToRemove);
      }
    } else if (
      typeof moviePlayer.className === "string" &&
      moviePlayer.className.toLowerCase().includes("pip")
    ) {
      moviePlayer.className = moviePlayer.className
        .split(/\s+/)
        .filter((c) => !c.toLowerCase().includes("pip"))
        .join(" ");
    }
  }

  if (video) {
    let isOrphanedBlinkPip = false;
    try {
      if (typeof video.matches === "function") {
        isOrphanedBlinkPip = video.matches(":picture-in-picture");
      }
    } catch (_) {}

    if (isOrphanedBlinkPip && document.visibilityState !== "hidden") {
      recoverOrphanedBlinkPipState(video);
    }

    if (state.pipNeedsSurfaceRestore && document.visibilityState !== "hidden") {
      state.pipNeedsSurfaceRestore = false;
      bindPipVideo(video);
      detachPipReturnListeners();
    }

    video.style.opacity = "1";
    video.style.visibility = "visible";
    if (!state.miniPlayerActive) {
      video.style.position = "";
    }
  }

  if (!moviePlayer) return;

  const anyPlayer = /** @type {any} */ (moviePlayer);
  if (typeof anyPlayer.setInternalSize === "function") {
    try {
      anyPlayer.setInternalSize();
    } catch (_) {}
  } else {
    // Fallback only when setInternalSize() is unavailable
    setIsInternalResizeDispatch(true);
    try {
      window.dispatchEvent(new Event("resize"));
    } catch (_) {
    } finally {
      setIsInternalResizeDispatch(false);
    }
  }
  if (typeof anyPlayer.wakeUpControls === "function") {
    try {
      anyPlayer.wakeUpControls();
    } catch (_) {}
  }
  if (!state.miniPlayerActive) {
    ensureSizeButtonVisible();
  }
}

function onPipVisibilityChange() {
  if (document.visibilityState === "hidden" || document.hidden) {
    if (state._pipDeferredExitTimer) {
      clearTimeout(state._pipDeferredExitTimer);
      state._pipDeferredExitTimer = null;
    }
    if (hasMediaSessionPipSupport()) {
      clearPipDeferredEnterTimer();
      state._pipDeferredEnterTimer = setTimeout(() => {
        state._pipDeferredEnterTimer = null;
        if (document.visibilityState === "hidden" || document.hidden) {
          triggerAutoPip();
        }
      }, 80);
    } else {
      triggerAutoPip();
    }
  } else if (document.visibilityState === "visible") {
    clearPipDeferredEnterTimer();
    state.pipExitedTime = Date.now();
    if (state.pipEnteredViaMediaSession) {
      checkPipReturn();
    } else {
      exitAutoPip();
      if (!document.pictureInPictureElement && state.pipNeedsSurfaceRestore) {
        scheduleExitPipStateCleanup();
      }
    }
  }
}

function onPipWindowBlur() {
  if (!isMasterEnabled() || !state.settings.pipEnabled || !state.settings.pipAutoOnTabSwitch) return;
  if (state.pipExitedTime && Date.now() - state.pipExitedTime < 800) return;
  if (hasMediaSessionPipSupport()) {
    clearPipDeferredEnterTimer();
    state._pipDeferredEnterTimer = setTimeout(() => {
      state._pipDeferredEnterTimer = null;
      if (document.visibilityState === "hidden" || document.hidden) {
        triggerAutoPip();
      }
    }, 100);
    return;
  }
  triggerAutoPip();
}

function onPipWindowFocus() {
  clearPipDeferredEnterTimer();
  checkPipReturn();
}

function onEnterPictureInPicture() {
  clearPipDeferredEnterTimer();
  clearPipCleanupTimers();
  state.pipNeedsSurfaceRestore = true;
  state.pipExitedTime = 0;
  attachPipReturnListeners();
  if (!state.pipManualTriggered) {
    state.pipAutoTriggered = true;
    state.pipEnteredTime = Date.now();
    document.addEventListener("mousemove", onPipMouseMove, { passive: true, capture: true });
  }
  if (state.miniPlayerActive) {
    deactivateMiniPlayer();
  }
}

function onLeavePictureInPicture() {
  document.removeEventListener("mousemove", onPipMouseMove, true);
  clearPipDeferredEnterTimer();
  if (state._pipDeferredExitTimer) {
    clearTimeout(state._pipDeferredExitTimer);
    state._pipDeferredExitTimer = null;
  }
  state.pipAutoTriggered = false;
  state.pipManualTriggered = false;
  state.pipEnteredViaMediaSession = false;
  state.pipEnteredTime = 0;
  state.pipExitedTime = Date.now();
  state.pipNeedsSurfaceRestore = true;
  pendingExitAutoPip = false;

  scheduleExitPipStateCleanup();

  if (isMasterEnabled() && state.settings.miniPlayerEnabled && isWatchPage()) {
    onMiniPlayerScroll();
  }
}

/**
 * Binds PiP attributes and lifecycle listeners to a primary watch <video>.
 *
 * @param {HTMLVideoElement | null} video
 * @returns {void}
 */
export function bindPipVideo(video) {
  if (!video) return;

  const shouldAuto = Boolean(
    isMasterEnabled() && state.settings.pipEnabled && state.settings.pipAutoOnTabSwitch
  );
  syncMediaSessionPipHandler(shouldAuto);

  if (hasMediaSessionPipSupport()) {
    try {
      video.removeAttribute("autopictureinpicture");
    } catch (_) {}
    try {
      Object.defineProperty(video, "autoPictureInPicture", {
        value: shouldAuto,
        writable: true,
        configurable: true,
      });
    } catch (_) {}
  } else {
    if ("autoPictureInPicture" in video) {
      try {
        video.autoPictureInPicture = shouldAuto;
      } catch (_) {}
    }
    try {
      if (shouldAuto) {
        video.setAttribute("autopictureinpicture", "");
      } else {
        video.removeAttribute("autopictureinpicture");
      }
    } catch (_) {}
  }

  if ("disablePictureInPicture" in video && video.disablePictureInPicture) {
    try {
      video.disablePictureInPicture = false;
      video.removeAttribute("disablepictureinpicture");
    } catch (_) {}
  }

  if (typeof video.addEventListener === "function" && !video.dataset.ytAdjustPipBound) {
    video.dataset.ytAdjustPipBound = "true";
    video.addEventListener("leavepictureinpicture", onLeavePictureInPicture);
    video.addEventListener("enterpictureinpicture", onEnterPictureInPicture);
  }
}
