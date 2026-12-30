// =============================================================================
// YT Adjust — Main World Shared State, Constants & Bridge Helpers (v2.6.0)
// =============================================================================
// Centralizes mutable runtime state and YouTube player lookup tables so every
// feature module operates on a single shared state object without polluting the
// page's global scope.
// =============================================================================

import { DEFAULT_SETTINGS, VALID_BOOST_LEVELS } from "../../shared/constants.js";

/**
 * @typedef {Object} MainState
 * @property {ExtensionSettings} settings - Current user settings synced from storage
 * @property {SponsorBlockSegment[]} segments - Active SponsorBlock segments for current video
 * @property {string | null} currentVideoId - Current YouTube video identifier
 * @property {Set<string>} skippedSegments - Segment UUIDs skipped in current playback session
 * @property {number} sessionSkippedCount - Number of SponsorBlock skips performed on current video
 * @property {boolean} _undoSeekInProgress - True while an Undo seek is in flight so seeked does not re-arm it
 * @property {any} skipAnimationFrame - Active rVFC, rAF, or wake-timer handle
 * @property {"rvfc" | "raf" | "timer" | null} _segmentMonitorMode - Scheduling mode of active monitor handle
 * @property {HTMLVideoElement | null} _segmentMonitorVideo - Video element bound to active monitor
 * @property {string} _lastSegmentsSig - Signature of last applied segments payload to skip duplicate renders
 * @property {any} durationPollInterval - Interval handle for seekbar overlay duration polling
 * @property {number} qualityRetryCount - Counter for quality automation retry attempts
 * @property {boolean} _qualityLockedForVideo - True once preferred quality is locked for current stream
 * @property {number} _lastQualityAttemptTime - Timestamp of last applyQuality attempt to deduplicate burst events
 * @property {number} _lastPersistedQualityHeight - Last numeric height persisted to localStorage["yt-player-quality"]
 * @property {any} qualityRetryTimer - Timer handle for scheduled quality retry
 * @property {any} _navInitTimer - Timer handle for delayed post-navigation control injection
 * @property {number} _lastNavTime - Timestamp in ms of most recent SPA navigation
 * @property {boolean} _settingsHydrated - True once initial SETTINGS_UPDATE arrives from isolated world
 * @property {boolean} rightMouseDown - Tracks right mouse button hold over player
 * @property {boolean} scrolledWhileHeld - True if mouse wheel moved while right mouse button was held
 * @property {any} volumeOverlayTimer - Timer handle for fading out volume overlay
 * @property {any} _volumePersistTimer - Debounce timer for persisting volume changes to localStorage
 * @property {{ volume: number; muted: boolean } | null} _pendingVolumePersist - Queued volume payload awaiting write
 * @property {any} speedOverlayTimer - Timer handle for fading out speed overlay
 * @property {number} customPlaybackRate - User-configured playback speed multiplier
 * @property {number} _lastNonDefaultSpeed - Most recent non-1x speed used for right-click quick toggle
 * @property {number} _speedmasterRestoreRate - Saved custom rate while YouTube Hold-for-2x Speedmaster is active
 * @property {HTMLVideoElement | null} _speedBoundVideo - Active video element with attached rate listeners
 * @property {AudioContext | null} audioContext - Web Audio API context for volume amplification
 * @property {GainNode | null} gainNode - Gain node providing volume boost
 * @property {DynamicsCompressorNode | null} limiterNode - Soft limiter preventing harsh clipping at 2x-3x boost
 * @property {MediaElementAudioSourceNode | null} mediaSource - Cached media element audio source
 * @property {HTMLVideoElement | null} _boostBoundVideo - Video element bound to current MediaElementAudioSourceNode
 * @property {boolean} boostActive - True when audio boost is engaged
 * @property {boolean} miniPlayerActive - True when floating mini-player is in viewport
 * @property {boolean} miniPlayerDismissed - True if user manually closed mini-player for current video
 * @property {HTMLElement | null} _miniPlayerAnchor - Container element preserving layout space during mini-player
 * @property {Record<string, string> | null} _savedVideoStyles - Preserved inline video styles prior to mini-player
 * @property {Record<string, string> | null} _savedContainerStyles - Preserved inline container styles prior to mini-player
 * @property {Record<string, string> | null} _savedMoviePlayerStyles - Preserved inline #movie_player styles prior to mini-player
 * @property {Record<string, string> | null} _savedLayoutStyles - Preserved inline layout minHeight/zIndex styles
 * @property {boolean} _adSkipLogged - Guard flag preventing log spam during ad playback
 * @property {boolean} pipAutoTriggered - True if PiP was automatically engaged on tab switch
 * @property {boolean} pipManualTriggered - True if PiP was manually engaged via Alt+P
 * @property {boolean} pipEnteredViaMediaSession - True when Auto-PiP was initiated by Chromium MediaSession handler
 * @property {number} pipEnteredTime - Timestamp in ms when PiP was engaged
 * @property {number} pipExitedTime - Timestamp in ms when PiP was exited or tab returned
 * @property {boolean} pipNeedsSurfaceRestore - True when inline video surface needs Blink restoration after PiP
 * @property {any} _pipDeferredEnterTimer - Timer handle for deferred Auto-PiP entry
 * @property {any} _pipDeferredExitTimer - Timer handle for deferred Auto-PiP exit
 * @property {any[]} _pipCleanupTimers - Active timer handles for PiP surface cleanup
 * @property {boolean} _hasAnnouncedCurrentPlayback - True when active playback session announced itself to other tabs
 * @property {boolean} _pendingPlayAnnouncement - True when playback began before initial settings hydrated
 * @property {number} _lastPausedByOtherTabTime - Timestamp in ms when this tab was paused by another tab
 */

/** Toggle to enable verbose diagnostic logging during development. */
export const DEBUG = false;

/**
 * Emits a diagnostic log only when DEBUG is enabled so hot paths never allocate
 * formatted strings or retain console references in production.
 *
 * @param {...any} args
 * @returns {void}
 */
export function debugLog(...args) {
  if (DEBUG) {
    console.log("[YT Adjust]", ...args);
  }
}

/** @type {MainState} */
export const state = {
  settings: {
    ...DEFAULT_SETTINGS,
    sponsorblockCategories: [...DEFAULT_SETTINGS.sponsorblockCategories],
  },

  // SponsorBlock
  segments: [],
  currentVideoId: null,
  skippedSegments: new Set(),
  sessionSkippedCount: 0,
  _undoSeekInProgress: false,
  skipAnimationFrame: null,
  _segmentMonitorMode: null,
  _segmentMonitorVideo: null,
  _lastSegmentsSig: "",
  durationPollInterval: null,

  // Quality & navigation timers
  qualityRetryCount: 0,
  _qualityLockedForVideo: false,
  _lastQualityAttemptTime: 0,
  _lastPersistedQualityHeight: 0,
  qualityRetryTimer: null,
  _navInitTimer: null,
  _lastNavTime: 0,
  _settingsHydrated: false,

  // Volume gesture
  rightMouseDown: false,
  scrolledWhileHeld: false,
  volumeOverlayTimer: null,
  _volumePersistTimer: null,
  _pendingVolumePersist: null,

  // Speed control
  speedOverlayTimer: null,
  customPlaybackRate: 1.0,
  _lastNonDefaultSpeed: 1.5,
  _speedmasterRestoreRate: 0,
  _speedBoundVideo: null,

  // Volume boost (Web Audio API)
  audioContext: null,
  gainNode: null,
  limiterNode: null,
  mediaSource: null,
  _boostBoundVideo: null,
  boostActive: false,

  // Mini-player
  miniPlayerActive: false,
  miniPlayerDismissed: false,
  _miniPlayerAnchor: null,
  _savedVideoStyles: null,
  _savedContainerStyles: null,
  _savedMoviePlayerStyles: null,
  _savedLayoutStyles: null,
  _adSkipLogged: false,

  // Picture-in-Picture
  pipAutoTriggered: false,
  pipManualTriggered: false,
  pipEnteredViaMediaSession: false,
  pipEnteredTime: 0,
  pipExitedTime: 0,
  pipNeedsSurfaceRestore: false,
  _pipDeferredEnterTimer: null,
  _pipDeferredExitTimer: null,
  _pipCleanupTimers: [],

  // Cross-tab playback sync
  _hasAnnouncedCurrentPlayback: false,
  _pendingPlayAnnouncement: false,
  _lastPausedByOtherTabTime: 0,
};

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------
export const QUALITY_MAX_RETRIES = 20;
export const QUALITY_RETRY_DELAY_MS = 600;
export const TOAST_DURATION_MS = 3000;
export const VOLUME_OVERLAY_HIDE_MS = 1200;
export const SPEED_OVERLAY_HIDE_MS = 1200;
export const SPEED_MIN = 0.25;
export const SPEED_MAX = 4.0;
export const BOOST_GAIN_DEFAULT = 1.5;

export const TAB_INSTANCE_ID = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

/** Canonical YouTube player quality codes ordered highest to lowest. */
export const QUALITY_HIERARCHY = [
  "highres",
  "hd2880",
  "hd2160",
  "hd1440",
  "hd1080",
  "hd720",
  "large",
  "medium",
  "small",
  "tiny",
];

/** Maps internal YouTube quality codes to resolution labels in YouTube's menu. */
/** @type {Record<string, string>} */
export const QUALITY_TO_LABEL = {
  highres: "2160p",
  hd2880: "2880p",
  hd2160: "2160p",
  hd1440: "1440p",
  hd1080: "1080p",
  hd720: "720p",
  large: "480p",
  medium: "360p",
  small: "240p",
  tiny: "144p",
  auto: "Auto",
};

/** @type {Record<string, number>} */
export const QUALITY_TO_HEIGHT = {
  highres: 2160,
  hd2880: 2880,
  hd2160: 2160,
  hd1440: 1440,
  hd1080: 1080,
  hd720: 720,
  large: 480,
  medium: 360,
  small: 240,
  tiny: 144,
};

/** Numeric heights expected by YouTube's localStorage["yt-player-quality"] schema. */
/** @type {Record<string, number>} */
export const STORAGE_QUALITY_HEIGHT = {
  highres: 4320,
  hd2880: 2880,
  hd2160: 2160,
  hd1440: 1440,
  hd1080: 1080,
  hd720: 720,
  large: 480,
  medium: 360,
  small: 240,
  tiny: 144,
};

/**
 * Returns true when the master extension power switch is active.
 *
 * @returns {boolean}
 */
export function isMasterEnabled() {
  return state.settings.extensionEnabled !== false;
}

/**
 * Returns true when the current page is a standard YouTube video watch page.
 *
 * @returns {boolean}
 */
export function isWatchPage() {
  return typeof location !== "undefined" && location.pathname === "/watch";
}

/**
 * Resolves the active Web Audio boost gain multiplier (1.5, 2, or 3).
 * Accepts either multiplier values (1.5, 2, 3) or percentage values (150, 200, 300).
 *
 * @param {number} [rawLevel]
 * @returns {number}
 */
export function getBoostGain(rawLevel) {
  const level = Number(rawLevel !== undefined ? rawLevel : state.settings.volumeBoostLevel);
  if (VALID_BOOST_LEVELS.includes(level)) {
    return level;
  }
  if (level === 150 || level === 200 || level === 300) {
    return level / 100;
  }
  return BOOST_GAIN_DEFAULT;
}

/**
 * Asynchronously pauses execution for a given duration.
 *
 * @param {number} ms
 * @returns {Promise<void>}
 */
export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Relays a message to the isolated world content script via window.postMessage.
 * Uses window.location.origin so packets never leak to third-party origins.
 *
 * @param {string} type - Message type identifier
 * @param {Record<string, any>} [payload] - Structured message payload
 * @param {Record<string, any>} [topLevelFields] - Optional top-level fields for flat IPC contracts
 * @returns {void}
 */
export function sendToIsolated(type, payload, topLevelFields) {
  try {
    window.postMessage(
      {
        source: "yt-adjust-main",
        type,
        payload: payload || {},
        ...(topLevelFields || {}),
      },
      window.location.origin
    );
  } catch (_) {}
}
