// =============================================================================
// YT Adjust — Lazy Cross-Tab Playback Sync (v2.6.0)
// =============================================================================
// Strictly lazy: opens zero BroadcastChannels and attaches zero document/storage
// listeners while pauseOtherTabsEnabled is false (the default) or master switch
// is paused.
// =============================================================================

import { state, debugLog, isMasterEnabled, TAB_INSTANCE_ID, sendToIsolated } from "./state.js";
import { getPlayer, getVideo, isInlinePreviewVideo } from "./dom.js";
import { exitAutoPip } from "./pip.js";

let multiTabSyncInitialized = false;
let multiTabTimeUpdateBound = false;
/** @type {BroadcastChannel | null} */
let tabSyncChannel = null;
let lastTabPlayBroadcastTime = 0;

/** @param {StorageEvent} event */
function onMultiTabStorageEvent(event) {
  if (!isMasterEnabled() || !state.settings.pauseOtherTabsEnabled) return;
  if (!event || event.key !== "yt_adjust_active_tab_play" || !event.newValue) return;
  try {
    const parsed = JSON.parse(event.newValue);
    if (parsed && typeof parsed === "object" && parsed.tabId && parsed.tabId !== TAB_INSTANCE_ID) {
      pausePlaybackFromOtherTab();
    }
  } catch (_) {}
}

export function attachMultiTabTimeUpdate() {
  if (multiTabTimeUpdateBound) return;
  multiTabTimeUpdateBound = true;
  document.addEventListener("timeupdate", onDocumentVideoTimeUpdate, true);
}

export function detachMultiTabTimeUpdate() {
  if (!multiTabTimeUpdateBound) return;
  multiTabTimeUpdateBound = false;
  document.removeEventListener("timeupdate", onDocumentVideoTimeUpdate, true);
}

/**
 * Initializes cross-tab playback sync ONLY when master + pauseOtherTabsEnabled are active.
 *
 * @returns {void}
 */
export function setupMultiTabSync() {
  if (!isMasterEnabled() || !state.settings.pauseOtherTabsEnabled) return;
  if (multiTabSyncInitialized) {
    if (!state._hasAnnouncedCurrentPlayback) {
      attachMultiTabTimeUpdate();
    }
    return;
  }
  multiTabSyncInitialized = true;

  if (typeof BroadcastChannel === "function") {
    try {
      tabSyncChannel = new BroadcastChannel("yt-adjust-tab-sync");
      tabSyncChannel.addEventListener("message", (event) => {
        if (!isMasterEnabled() || !state.settings.pauseOtherTabsEnabled) return;
        const data = event && event.data;
        if (!data || typeof data !== "object") return;
        if (data.type === "PAUSE_OTHER_TABS" && data.tabId && data.tabId !== TAB_INSTANCE_ID) {
          pausePlaybackFromOtherTab();
        }
      });
    } catch (_) {
      tabSyncChannel = null;
    }
  }

  window.addEventListener("storage", onMultiTabStorageEvent);
  document.addEventListener("play", onDocumentVideoPlay, true);
  document.addEventListener("playing", onDocumentVideoPlay, true);
  attachMultiTabTimeUpdate();
  document.addEventListener("pause", onDocumentVideoPauseOrEnded, true);
  document.addEventListener("ended", onDocumentVideoPauseOrEnded, true);
}

/**
 * Closes BroadcastChannel and removes all cross-tab listeners cleanly.
 *
 * @returns {void}
 */
export function teardownMultiTabSync() {
  if (!multiTabSyncInitialized) return;
  multiTabSyncInitialized = false;

  if (tabSyncChannel) {
    try {
      tabSyncChannel.close();
    } catch (_) {}
    tabSyncChannel = null;
  }

  window.removeEventListener("storage", onMultiTabStorageEvent);
  document.removeEventListener("play", onDocumentVideoPlay, true);
  document.removeEventListener("playing", onDocumentVideoPlay, true);
  detachMultiTabTimeUpdate();
  document.removeEventListener("pause", onDocumentVideoPauseOrEnded, true);
  document.removeEventListener("ended", onDocumentVideoPauseOrEnded, true);
}

/** @param {Event} [e] */
export function onDocumentVideoPauseOrEnded(e) {
  const target = /** @type {HTMLVideoElement | null} */ (e && e.target ? e.target : getVideo());
  if (!target || target.tagName !== "VIDEO" || isInlinePreviewVideo(target)) return;
  state._hasAnnouncedCurrentPlayback = false;
  lastTabPlayBroadcastTime = 0;
  if (isMasterEnabled() && state.settings.pauseOtherTabsEnabled && multiTabSyncInitialized) {
    attachMultiTabTimeUpdate();
  }
}

/** @param {Event} [e] */
export function onDocumentVideoTimeUpdate(e) {
  if (!isMasterEnabled() || !state.settings.pauseOtherTabsEnabled) return;
  if (state._hasAnnouncedCurrentPlayback) {
    detachMultiTabTimeUpdate();
    return;
  }
  if (state._lastPausedByOtherTabTime && Date.now() - state._lastPausedByOtherTabTime < 600) {
    return;
  }

  const target = /** @type {HTMLVideoElement | null} */ (e && e.target ? e.target : getVideo());
  if (!target || target.tagName !== "VIDEO" || target.paused || target.ended) return;
  if (isInlinePreviewVideo(target)) return;

  if (document.visibilityState !== "hidden" || state._pendingPlayAnnouncement) {
    state._hasAnnouncedCurrentPlayback = true;
    state._pendingPlayAnnouncement = false;
    detachMultiTabTimeUpdate();
    notifyTabPlaybackStarted();
  }
}

/** @param {Event} [e] */
export function onDocumentVideoPlay(e) {
  const target = /** @type {HTMLVideoElement | null} */ (e && e.target ? e.target : getVideo());
  if (!target || target.tagName !== "VIDEO" || target.paused || target.ended) return;
  if (isInlinePreviewVideo(target)) return;

  if (
    isMasterEnabled() &&
    state.settings.pauseOtherTabsEnabled &&
    (document.visibilityState === "hidden" || document.hidden) &&
    state._lastPausedByOtherTabTime &&
    Date.now() - state._lastPausedByOtherTabTime < 600
  ) {
    try {
      target.pause();
    } catch (_) {}
    return;
  }

  if (!isMasterEnabled() || !state.settings.pauseOtherTabsEnabled) {
    state._pendingPlayAnnouncement = true;
    return;
  }

  state._hasAnnouncedCurrentPlayback = true;
  state._pendingPlayAnnouncement = false;
  detachMultiTabTimeUpdate();
  notifyTabPlaybackStarted();
}

/**
 * Broadcasts to all other open YouTube tabs that this tab started playback.
 *
 * @returns {void}
 */
export function notifyTabPlaybackStarted() {
  if (!isMasterEnabled() || !state.settings.pauseOtherTabsEnabled) return;
  const now = Date.now();
  if (now - lastTabPlayBroadcastTime < 100) return;
  lastTabPlayBroadcastTime = now;

  if (tabSyncChannel) {
    try {
      tabSyncChannel.postMessage({
        type: "PAUSE_OTHER_TABS",
        tabId: TAB_INSTANCE_ID,
        timestamp: now,
      });
    } catch (_) {}
  }

  try {
    if (typeof localStorage !== "undefined" && typeof localStorage.setItem === "function") {
      localStorage.setItem(
        "yt_adjust_active_tab_play",
        JSON.stringify({
          tabId: TAB_INSTANCE_ID,
          timestamp: now,
        })
      );
    }
  } catch (_) {}

  sendToIsolated("TAB_PLAYBACK_STARTED", {
    tabId: TAB_INSTANCE_ID,
    timestamp: now,
  });
}

/**
 * Pauses playback in this tab when another YouTube tab begins playing.
 *
 * @returns {void}
 */
export function pausePlaybackFromOtherTab() {
  if (!isMasterEnabled() || !state.settings.pauseOtherTabsEnabled) return;

  state._lastPausedByOtherTabTime = Date.now();
  state._hasAnnouncedCurrentPlayback = false;
  state._pendingPlayAnnouncement = false;

  const video = getVideo();
  const player = getPlayer();
  let pausedAny = false;

  if (video && !video.paused) {
    try {
      video.pause();
      pausedAny = true;
    } catch (_) {}
  }

  try {
    const allVideos = document.querySelectorAll("video");
    if (allVideos && typeof allVideos.length === "number") {
      for (let i = 0; i < allVideos.length; i++) {
        const v = /** @type {HTMLVideoElement} */ (allVideos[i]);
        if (v && !v.paused) {
          v.pause();
          pausedAny = true;
        }
      }
    }
  } catch (_) {}

  if (player && typeof player.pauseVideo === "function") {
    try {
      const playerState =
        typeof player.getPlayerState === "function" ? player.getPlayerState() : pausedAny ? 1 : -1;
      if (playerState === 1 || playerState === 3 || pausedAny) {
        player.pauseVideo();
        pausedAny = true;
      }
    } catch (_) {}
  }

  if (!state.pipManualTriggered && (document.pictureInPictureElement || state.pipAutoTriggered)) {
    exitAutoPip();
  }

  if (pausedAny) {
    debugLog("Paused video because another YouTube tab started playing");
  }
}
