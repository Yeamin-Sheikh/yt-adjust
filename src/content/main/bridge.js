// =============================================================================
// YT Adjust — Cross-World Bridge, Live Popup Control & Lazy Lifecycle (v2.6.0)
// =============================================================================
// Orchestrates strict watch-only lazy activation:
// - Non-watch pages (Home, Search, Feed, Shorts) register ONLY yt-navigate-finish
//   and window.message (0 watch listeners, 0 BroadcastChannels, 0 DOM walks).
// - Watch-only listeners attach dynamically on entering /watch and detach on leave
//   or when extensionEnabled is paused.
// - Handles GET_PLAYER_STATE and PLAYER_ACTION on demand with zero background polling.
// =============================================================================

import {
  state,
  isMasterEnabled,
  isWatchPage,
  getBoostGain,
  QUALITY_TO_LABEL,
  TAB_INSTANCE_ID,
  sendToIsolated,
} from "./state.js";
import {
  clearDomCaches,
  getPlayer,
  getVideo,
  isAdPlaying,
  isLiveStream,
  isInlinePreviewVideo,
} from "./dom.js";
import { applyQuality, setQualityNow } from "./quality.js";
import {
  startSegmentMonitor,
  stopSegmentMonitor,
  renderSeekbarOverlay,
  watchForDuration,
  dismissSkipToast,
  resetNormalizedSegmentsCache,
} from "./sponsorblock.js";
import {
  setupVolumeGesture,
  teardownVolumeGesture,
  flushPendingVolumePersist,
  injectSpeedButton,
  updateSpeedButton,
  bindSpeedVideo,
  applyPlaybackRate,
} from "./controls.js";
import {
  setupVolumeBoost,
  teardownVolumeBoost,
  toggleBoost,
  cycleBoostLevel,
  updateBoostButtonState,
} from "./boost.js";
import {
  setupMiniPlayer,
  teardownMiniPlayer,
  deactivateMiniPlayer,
  scrollBackToVideo,
  onMiniPlayerTheaterToggle,
  bindWatchFlexyTheaterObserver,
  ensureSizeButtonVisible,
  disconnectWatchObservers,
  invalidateMiniPlayerThreshold,
} from "./miniplayer.js";
import {
  setupPictureInPicture,
  teardownPictureInPicture,
  bindPipVideo,
  togglePictureInPicture,
  syncMediaSessionPipHandler,
  detachPipReturnListeners,
} from "./pip.js";
import {
  setupMultiTabSync,
  teardownMultiTabSync,
  attachMultiTabTimeUpdate,
  detachMultiTabTimeUpdate,
  notifyTabPlaybackStarted,
  pausePlaybackFromOtherTab,
} from "./tabsync.js";

let watchListenersBound = false;
let bridgeInitialized = false;

/**
 * Re-applies quality when YouTube replaces or updates its player instance.
 *
 * @returns {void}
 */
function onYtPlayerUpdated() {
  if (isWatchPage() && isMasterEnabled() && state.settings.qualityEnabled && !isAdPlaying()) {
    state.qualityRetryCount = 0;
    state._qualityLockedForVideo = false;
    applyQuality();
  }
}

/**
 * Re-applies quality when the primary watch <video> finishes loading initial data.
 *
 * @param {Event} e
 * @returns {void}
 */
function onDocumentVideoLoadedData(e) {
  const target = /** @type {HTMLVideoElement | null} */ (e && e.target ? e.target : null);
  if (!target || target.tagName !== "VIDEO" || isInlinePreviewVideo(target)) return;
  if (isWatchPage() && isMasterEnabled() && state.settings.qualityEnabled && !isAdPlaying()) {
    state.qualityRetryCount = 0;
    state._qualityLockedForVideo = false;
    applyQuality();
  }
}

/**
 * Attaches native #movie_player onStateChange once per player for instant quality lock.
 *
 * @param {YouTubePlayerElement | null} player
 * @returns {void}
 */
function bindPlayerQualityStateChange(player) {
  if (!player || typeof player.addEventListener !== "function") return;
  if (player.dataset && player.dataset.ytAdjustQualityStateBound === "true") return;
  if (player.dataset) player.dataset.ytAdjustQualityStateBound = "true";
  player.addEventListener("onStateChange", (playerState) => {
    const code = typeof playerState === "number" ? playerState : Number(playerState);
    if (
      !state._qualityLockedForVideo &&
      (code === 1 || code === 3 || code === 5) &&
      isWatchPage() &&
      isMasterEnabled() &&
      state.settings.qualityEnabled &&
      !isAdPlaying()
    ) {
      applyQuality();
    }
  });
}

function attachWatchListeners() {
  if (watchListenersBound) return;
  watchListenersBound = true;
  document.addEventListener("yt-player-updated", onYtPlayerUpdated, true);
  document.addEventListener("loadeddata", onDocumentVideoLoadedData, true);
  document.addEventListener("yt-set-theater-mode-enabled", onMiniPlayerTheaterToggle, true);
}

function detachWatchListeners() {
  if (!watchListenersBound) return;
  watchListenersBound = false;
  document.removeEventListener("yt-player-updated", onYtPlayerUpdated, true);
  document.removeEventListener("loadeddata", onDocumentVideoLoadedData, true);
  document.removeEventListener("yt-set-theater-mode-enabled", onMiniPlayerTheaterToggle, true);
}

/**
 * Tears down all active watch-page enhancements cleanly (used on non-watch nav
 * and when master power switch extensionEnabled is turned OFF).
 *
 * @param {boolean} [resetPlaybackEffects=false]
 * @returns {void}
 */
function teardownAllWatchFeatures(resetPlaybackEffects = false) {
  detachWatchListeners();
  disconnectWatchObservers();
  teardownVolumeGesture();
  teardownMiniPlayer();
  teardownPictureInPicture();
  stopSegmentMonitor();
  dismissSkipToast(true);

  if (state.durationPollInterval) {
    clearInterval(state.durationPollInterval);
    state.durationPollInterval = null;
  }
  if (state.qualityRetryTimer) {
    clearTimeout(state.qualityRetryTimer);
    state.qualityRetryTimer = null;
  }
  if (state._navInitTimer) {
    clearTimeout(state._navInitTimer);
    state._navInitTimer = null;
  }

  const overlay = document.getElementById("yt-adjust-seekbar-overlay");
  if (overlay) overlay.remove();

  if (resetPlaybackEffects) {
    const speedBtn = document.getElementById("yt-adjust-speed-btn");
    if (speedBtn) speedBtn.remove();
    teardownVolumeBoost();
    teardownMultiTabSync();

    const video = getVideo();
    if (video && Math.abs(video.playbackRate - 1.0) >= 0.01) {
      video.playbackRate = 1.0;
      video.defaultPlaybackRate = 1.0;
    }
    if (document.pictureInPictureElement && state.pipAutoTriggered) {
      document.exitPictureInPicture().catch(() => {});
      state.pipAutoTriggered = false;
      state.pipManualTriggered = false;
    }
  }
}

/**
 * Collects live player telemetry on demand for the popup's "Now Playing" strip.
 * Performs zero background polling.
 *
 * @returns {PlayerLiveState}
 */
export function collectPlayerLiveState() {
  const onWatch = isWatchPage();
  const player = onWatch ? getPlayer() : null;
  const video = onWatch ? getVideo() : null;

  let videoId = state.currentVideoId;
  let title = "";
  if (player && typeof player.getVideoData === "function") {
    try {
      const data = player.getVideoData();
      if (data) {
        if (typeof data.video_id === "string" && data.video_id) videoId = data.video_id;
        if (typeof data.title === "string") title = data.title;
      }
    } catch (_) {}
  }
  if (!title && onWatch && typeof document !== "undefined" && typeof document.title === "string") {
    title = document.title.replace(/\s*-\s*YouTube\s*$/, "").trim();
  }

  let quality = "";
  let qualityLabel = "";
  /** @type {string[]} */
  let availableQualities = [];
  if (player) {
    if (typeof player.getPlaybackQuality === "function") {
      try {
        quality = player.getPlaybackQuality() || "";
      } catch (_) {}
    }
    if (typeof player.getPlaybackQualityLabel === "function") {
      try {
        qualityLabel = player.getPlaybackQualityLabel() || "";
      } catch (_) {}
    }
    if (typeof player.getAvailableQualityLevels === "function") {
      try {
        const levels = player.getAvailableQualityLevels();
        if (Array.isArray(levels)) availableQualities = levels;
      } catch (_) {}
    }
  }
  if (!qualityLabel && quality) {
    qualityLabel = QUALITY_TO_LABEL[quality] || quality;
  }

  let volume = 100;
  let muted = false;
  if (player && typeof player.getVolume === "function") {
    try {
      volume = Math.round(player.getVolume());
    } catch (_) {}
  } else if (video) {
    volume = Math.round(video.volume * 100);
  }
  if (player && typeof player.isMuted === "function") {
    try {
      muted = Boolean(player.isMuted());
    } catch (_) {}
  } else if (video) {
    muted = Boolean(video.muted);
  }

  const playbackRate =
    video && typeof video.playbackRate === "number" && Number.isFinite(video.playbackRate)
      ? video.playbackRate
      : state.customPlaybackRate || 1.0;

  return {
    onWatchPage: onWatch,
    videoId: onWatch ? videoId : null,
    title,
    paused: video ? Boolean(video.paused) : true,
    isLive: onWatch ? isLiveStream() : false,
    isAd: onWatch ? isAdPlaying() : false,
    quality,
    qualityLabel,
    availableQualities,
    playbackRate,
    volume,
    muted,
    boostActive: state.boostActive,
    boostLevel: getBoostGain(),
    pipActive: Boolean(typeof document !== "undefined" && document.pictureInPictureElement),
    miniPlayerActive: state.miniPlayerActive,
    segmentsCount: Array.isArray(state.segments) ? state.segments.length : 0,
    skippedCount: state.sessionSkippedCount,
  };
}

/**
 * Executes a live quick action triggered from the popup Now Playing strip.
 *
 * @param {PlayerActionType | string} action
 * @param {any} [value]
 * @returns {Promise<PlayerLiveState>}
 */
export async function handlePlayerAction(action, value) {
  const player = getPlayer();
  const video = getVideo();

  switch (action) {
    case "SET_SPEED": {
      const rate = Number(value);
      if (Number.isFinite(rate) && rate > 0) {
        applyPlaybackRate(rate, true);
      }
      break;
    }
    case "SET_QUALITY": {
      if (typeof value === "string" && value) {
        setQualityNow(value);
      }
      break;
    }
    case "TOGGLE_BOOST": {
      toggleBoost();
      break;
    }
    case "CYCLE_BOOST": {
      cycleBoostLevel(typeof value === "number" ? value : 1);
      break;
    }
    case "TOGGLE_PIP": {
      await togglePictureInPicture(true);
      break;
    }
    case "TOGGLE_PLAY": {
      if (video) {
        if (video.paused) {
          if (player && typeof player.playVideo === "function") {
            player.playVideo();
          } else {
            video.play().catch(() => {});
          }
        } else {
          if (player && typeof player.pauseVideo === "function") {
            player.pauseVideo();
          } else {
            video.pause();
          }
        }
      }
      break;
    }
    case "TOGGLE_MUTE": {
      if (player && typeof player.isMuted === "function") {
        if (player.isMuted()) {
          if (typeof player.unMute === "function") player.unMute();
        } else if (typeof player.mute === "function") {
          player.mute();
        }
      } else if (video) {
        video.muted = !video.muted;
      }
      break;
    }
    case "SCROLL_TO_TOP": {
      scrollBackToVideo();
      break;
    }
  }

  return collectPlayerLiveState();
}

/**
 * Synchronous fast-exit cross-world postMessage handler.
 *
 * @param {MessageEvent} event
 * @returns {void}
 */
function onWindowMessage(event) {
  if (event.source !== window) return;
  if (event.origin !== window.location.origin) return;
  const data = event.data;
  if (!data || typeof data !== "object" || data.source !== "yt-adjust-isolated") return;

  const type = data.type;
  const safePayload = data.payload && typeof data.payload === "object" ? data.payload : {};

  switch (type) {
    case "SETTINGS_UPDATE":
      handleSettingsUpdate(safePayload);
      break;
    case "SEGMENTS_UPDATE":
      handleSegmentsUpdate(safePayload);
      break;
    case "PAUSE_FROM_OTHER_TAB":
      if (safePayload.tabId !== TAB_INSTANCE_ID) {
        pausePlaybackFromOtherTab();
      }
      break;
    case "GET_PLAYER_STATE": {
      const requestId = data.requestId ?? safePayload.requestId;
      const liveState = collectPlayerLiveState();
      sendToIsolated("PLAYER_STATE_RESPONSE", { requestId, state: liveState }, { requestId, state: liveState });
      break;
    }
    case "PLAYER_ACTION": {
      const requestId = data.requestId ?? safePayload.requestId;
      const action = data.action ?? safePayload.action;
      const value = data.value !== undefined ? data.value : safePayload.value;
      handlePlayerAction(action, value).then((liveState) => {
        sendToIsolated(
          "PLAYER_STATE_RESPONSE",
          { requestId, state: liveState },
          { requestId, state: liveState }
        );
      });
      break;
    }
  }
}

/**
 * Applies updated settings synced from isolated.js, handling master power toggle
 * and per-module lazy activation/teardown cleanly.
 *
 * @param {Partial<ExtensionSettings>} settings
 * @returns {void}
 */
export function handleSettingsUpdate(settings) {
  if (!settings || typeof settings !== "object") return;

  const prev = { ...state.settings };
  const wasMasterEnabled = prev.extensionEnabled !== false;
  const next = /** @type {ExtensionSettings} */ ({ ...state.settings, ...settings });
  state.settings = next;
  state._settingsHydrated = true;
  const nowMasterEnabled = isMasterEnabled();

  // Master power switch toggled
  if (nowMasterEnabled !== wasMasterEnabled) {
    if (!nowMasterEnabled) {
      teardownAllWatchFeatures(true);
      return;
    }
    // Re-enabled: restore active modules on watch pages immediately
    if (isWatchPage()) {
      onNavigate();
      if (next.sponsorblockEnabled && state.segments.length > 0) {
        startSegmentMonitor();
        renderSeekbarOverlay();
      }
    }
    if (next.pauseOtherTabsEnabled) {
      setupMultiTabSync();
    }
    return;
  }

  if (!nowMasterEnabled) {
    return;
  }

  // Quality changed
  if (next.quality !== prev.quality || next.qualityEnabled !== prev.qualityEnabled) {
    state.qualityRetryCount = 0;
    state._qualityLockedForVideo = false;
    state._lastQualityAttemptTime = 0;
    if (next.qualityEnabled && isWatchPage()) {
      applyQuality();
    }
  }

  // SponsorBlock toggled
  if (next.sponsorblockEnabled !== prev.sponsorblockEnabled) {
    if (next.sponsorblockEnabled && isWatchPage()) {
      startSegmentMonitor();
      renderSeekbarOverlay();
    } else {
      stopSegmentMonitor();
      const overlay = document.getElementById("yt-adjust-seekbar-overlay");
      if (overlay) overlay.remove();
    }
  }

  // Volume gesture / speed wheel binding sync
  if (
    next.volumeGestureEnabled !== prev.volumeGestureEnabled ||
    next.speedControlEnabled !== prev.speedControlEnabled
  ) {
    if (isWatchPage() && (next.volumeGestureEnabled || next.speedControlEnabled)) {
      setupVolumeGesture();
    } else {
      teardownVolumeGesture();
    }
  }

  // Speed control toggled
  if (next.speedControlEnabled !== prev.speedControlEnabled) {
    if (next.speedControlEnabled && isWatchPage()) {
      injectSpeedButton();
    } else {
      const speedBtn = document.getElementById("yt-adjust-speed-btn");
      if (speedBtn) speedBtn.remove();
    }
  }

  // Volume boost toggled or boost level changed
  if (next.volumeBoostEnabled !== prev.volumeBoostEnabled) {
    if (next.volumeBoostEnabled && isWatchPage()) {
      setupVolumeBoost();
    } else {
      teardownVolumeBoost();
    }
  }
  if (next.volumeBoostLevel !== prev.volumeBoostLevel) {
    const activeGain = getBoostGain();
    updateBoostButtonState(state.boostActive);
    if (state.boostActive && state.gainNode) {
      state.gainNode.gain.value = activeGain;
    }
  }

  // Mini-player toggled
  if (next.miniPlayerEnabled !== prev.miniPlayerEnabled) {
    if (next.miniPlayerEnabled && isWatchPage()) {
      setupMiniPlayer();
    } else {
      teardownMiniPlayer();
    }
  }

  // Picture-in-Picture settings changed
  if (
    next.pipEnabled !== prev.pipEnabled ||
    next.pipAutoOnTabSwitch !== prev.pipAutoOnTabSwitch
  ) {
    if (next.pipEnabled && isWatchPage()) {
      setupPictureInPicture();
      bindPipVideo(getVideo());
      if (!next.pipAutoOnTabSwitch && state.pipAutoTriggered && document.pictureInPictureElement) {
        document.exitPictureInPicture().catch(() => {});
        state.pipAutoTriggered = false;
        state.pipManualTriggered = false;
      }
    } else {
      teardownPictureInPicture();
      syncMediaSessionPipHandler(false);
      detachPipReturnListeners();
      const video = getVideo();
      if (video) {
        if ("autoPictureInPicture" in video) {
          try {
            video.autoPictureInPicture = false;
          } catch (_) {}
        }
        try {
          video.removeAttribute("autopictureinpicture");
        } catch (_) {}
      }
      if (document.pictureInPictureElement) {
        document.exitPictureInPicture().catch(() => {});
        state.pipAutoTriggered = false;
        state.pipManualTriggered = false;
      }
    }
  }

  // Pause Other Tabs toggled or hydrated
  if (next.pauseOtherTabsEnabled) {
    setupMultiTabSync();
    const video = getVideo();
    const isPlayingMainVideo = Boolean(video && !video.paused && !video.ended);
    if (
      isPlayingMainVideo &&
      (state._pendingPlayAnnouncement ||
        !state._hasAnnouncedCurrentPlayback ||
        (next.pauseOtherTabsEnabled !== prev.pauseOtherTabsEnabled &&
          document.visibilityState === "visible" &&
          !document.hidden))
    ) {
      if (document.visibilityState !== "hidden" || state._pendingPlayAnnouncement) {
        state._hasAnnouncedCurrentPlayback = true;
        state._pendingPlayAnnouncement = false;
        detachMultiTabTimeUpdate();
        notifyTabPlaybackStarted();
      }
    }
  } else {
    state._pendingPlayAnnouncement = false;
    state._hasAnnouncedCurrentPlayback = false;
    teardownMultiTabSync();
  }
}

/**
 * Processes SponsorBlock segments delivered from isolated.js.
 * Deduplicates identical payloads so startup never double-renders markers.
 *
 * @param {{ videoId?: string; segments?: SponsorBlockSegment[] }} data
 * @returns {void}
 */
export function handleSegmentsUpdate(data) {
  if (!data || typeof data !== "object") return;
  if (!isWatchPage()) return;

  const currentUrlVideoId = new URLSearchParams(location.search).get("v");
  if (currentUrlVideoId && typeof data.videoId === "string" && data.videoId !== currentUrlVideoId) {
    return;
  }

  const nextVideoId = typeof data.videoId === "string" ? data.videoId : null;
  const validated = Array.isArray(data.segments)
    ? data.segments.filter(
        /**
         * @param {any} s
         * @returns {s is SponsorBlockSegment}
         */
        (s) =>
          Boolean(s) &&
          typeof s === "object" &&
          Array.isArray(s.segment) &&
          s.segment.length >= 2 &&
          typeof s.segment[0] === "number" &&
          typeof s.segment[1] === "number" &&
          Number.isFinite(s.segment[0]) &&
          Number.isFinite(s.segment[1]) &&
          s.segment[0] >= 0 &&
          s.segment[1] > s.segment[0]
      )
    : [];

  const sig = `${nextVideoId || ""}|${validated.length}|${validated
    .map((s) => `${s.UUID || ""}:${s.segment[0]}-${s.segment[1]}`)
    .join(",")}`;
  if (sig === state._lastSegmentsSig && state.currentVideoId === nextVideoId) {
    return;
  }
  state._lastSegmentsSig = sig;

  state.currentVideoId = nextVideoId;
  state.segments = validated;
  resetNormalizedSegmentsCache();
  state.skippedSegments.clear();

  if (isMasterEnabled() && state.settings.sponsorblockEnabled && state.segments.length > 0) {
    startSegmentMonitor();
    watchForDuration();
  } else {
    stopSegmentMonitor();
    const overlay = document.getElementById("yt-adjust-seekbar-overlay");
    if (overlay) overlay.remove();
  }
}

/**
 * Handles YouTube client-side SPA navigation.
 * On non-watch routes, immediately tears down all watch listeners and returns
 * with zero DOM queries or modal walks.
 *
 * @returns {void}
 */
export function onNavigate() {
  clearDomCaches();
  invalidateMiniPlayerThreshold();
  flushPendingVolumePersist();
  dismissSkipToast(true);

  if (state.durationPollInterval) {
    clearInterval(state.durationPollInterval);
    state.durationPollInterval = null;
  }
  if (state.qualityRetryTimer) {
    clearTimeout(state.qualityRetryTimer);
    state.qualityRetryTimer = null;
  }
  if (state._navInitTimer) {
    clearTimeout(state._navInitTimer);
    state._navInitTimer = null;
  }

  stopSegmentMonitor();
  state.segments = [];
  resetNormalizedSegmentsCache();
  state._lastSegmentsSig = "";
  state.skippedSegments.clear();
  state.sessionSkippedCount = 0;

  const prevOverlay = document.getElementById("yt-adjust-seekbar-overlay");
  if (prevOverlay) prevOverlay.remove();

  if (!isWatchPage()) {
    teardownAllWatchFeatures(false);
    if (state.pipAutoTriggered && document.pictureInPictureElement) {
      document.exitPictureInPicture().catch(() => {});
      state.pipAutoTriggered = false;
      state.pipManualTriggered = false;
    }
    return;
  }

  if (!isMasterEnabled()) {
    teardownAllWatchFeatures(false);
    return;
  }

  state._lastNavTime = Date.now();
  state.qualityRetryCount = 0;
  state._qualityLockedForVideo = false;
  state._lastQualityAttemptTime = 0;
  state.miniPlayerDismissed = false;
  state._hasAnnouncedCurrentPlayback = false;
  state._pendingPlayAnnouncement = false;

  if (state.settings.pauseOtherTabsEnabled) {
    setupMultiTabSync();
    attachMultiTabTimeUpdate();
  }

  deactivateMiniPlayer();
  attachWatchListeners();

  const player = getPlayer();
  bindPlayerQualityStateChange(player);
  if (state.settings.qualityEnabled) {
    if (player && typeof player.getAvailableQualityLevels === "function") {
      applyQuality();
    } else {
      state.qualityRetryTimer = setTimeout(applyQuality, 600);
    }
  }

  const videoId = new URLSearchParams(location.search).get("v");
  state.currentVideoId = videoId;
  if (videoId && state.settings.sponsorblockEnabled) {
    sendToIsolated("REQUEST_SEGMENTS", { videoId });
  }

  const video = getVideo();
  bindSpeedVideo(video);
  if (state.settings.pipEnabled) {
    bindPipVideo(video);
  }

  if (
    state.settings.speedControlEnabled &&
    !isLiveStream() &&
    !isAdPlaying() &&
    state.customPlaybackRate &&
    Math.abs(state.customPlaybackRate - 1.0) >= 0.01
  ) {
    if (video) {
      video.defaultPlaybackRate = state.customPlaybackRate;
      video.playbackRate = state.customPlaybackRate;
    }
    updateSpeedButton(state.customPlaybackRate);
  } else {
    updateSpeedButton(video ? video.playbackRate : 1.0);
  }

  if (state.settings.volumeGestureEnabled || state.settings.speedControlEnabled) {
    setupVolumeGesture();
  }
  if (state.settings.speedControlEnabled) injectSpeedButton();
  if (state.settings.volumeBoostEnabled) setupVolumeBoost();
  if (state.settings.miniPlayerEnabled) setupMiniPlayer();
  if (state.settings.pipEnabled) setupPictureInPicture();
  bindWatchFlexyTheaterObserver();
  ensureSizeButtonVisible();

  const needsDeferredPass =
    (state.settings.speedControlEnabled && !document.getElementById("yt-adjust-speed-btn")) ||
    (state.settings.volumeBoostEnabled && !document.getElementById("yt-adjust-boost-btn")) ||
    !video;

  if (needsDeferredPass) {
    state._navInitTimer = setTimeout(() => {
      state._navInitTimer = null;
      if (!isWatchPage() || !isMasterEnabled()) return;
      if (state.settings.speedControlEnabled && !document.getElementById("yt-adjust-speed-btn")) {
        injectSpeedButton();
      }
      const v = getVideo();
      if (v) {
        bindSpeedVideo(v);
        if (state.settings.pipEnabled) bindPipVideo(v);
      }
      if (state.settings.volumeBoostEnabled && !document.getElementById("yt-adjust-boost-btn")) {
        setupVolumeBoost();
      }
      if (state.settings.miniPlayerEnabled) setupMiniPlayer();
      if (state.settings.pipEnabled) setupPictureInPicture();
      bindWatchFlexyTheaterObserver();
      ensureSizeButtonVisible();
    }, 600);
  }
}

/**
 * Bootstraps the MAIN world script lazily:
 * On non-watch pages, attaches ONLY yt-navigate-finish + window.message (2 listeners total).
 * Watch modules, BroadcastChannel, and DOM observers initialize strictly on /watch.
 *
 * @returns {void}
 */
export function init() {
  if (!bridgeInitialized) {
    bridgeInitialized = true;
    window.addEventListener("message", onWindowMessage);
    document.addEventListener("yt-navigate-finish", onNavigate);
  }

  sendToIsolated("REQUEST_SETTINGS", {});

  // Only initialize watch-page modules when landing directly on /watch
  if (isWatchPage()) {
    onNavigate();
  }
}
