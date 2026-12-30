// =============================================================================
// YT Adjust — SponsorBlock Engine, Color Seekbar & Undo Toast (v2.6.0)
// =============================================================================
// Hybrid event-driven scheduler sleeps on a single playback-rate-aware timer
// while distant (>0.75s) from the next segment and switches to rVFC only inside
// the final approach window. Reports skip/undo deltas to isolated.js for local
// impact statistics without touching chrome.storage.sync.
// =============================================================================

import { CATEGORY_ACCENTS, CATEGORY_LABELS } from "../../shared/constants.js";
import {
  state,
  debugLog,
  isMasterEnabled,
  TOAST_DURATION_MS,
  sendToIsolated,
} from "./state.js";
import { getPlayer, getVideo, isAdPlaying, isLiveStream, ensureUiStyles } from "./dom.js";

/**
 * @typedef {Object} NormalizedSegment
 * @property {number} start
 * @property {number} end
 * @property {string} uuid
 * @property {string} category
 */

/** @type {SponsorBlockSegment[] | null} */
let _normalizedSegmentsSource = null;
/** @type {NormalizedSegment[]} */
let _normalizedSegmentsCache = [];

const SEGMENT_APPROACH_WINDOW_SEC = 0.75;
const SEGMENT_WAKE_LEAD_SEC = 0.45;
const SEGMENT_MAX_TIMER_MS = 30000;

/**
 * Invalidates the cached normalized segment array when segments are replaced.
 *
 * @returns {void}
 */
export function resetNormalizedSegmentsCache() {
  _normalizedSegmentsSource = null;
}

/**
 * Formats seconds into compact m:ss display (e.g. 42 -> "0:42", 75 -> "1:15").
 *
 * @param {number} totalSeconds
 * @returns {string}
 */
export function formatSkipDuration(totalSeconds) {
  const safe = Math.max(0, Math.round(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs < 10 ? "0" : ""}${secs}`;
}

/**
 * Emits a lightweight fire-and-forget SponsorBlock stat delta to isolated.js.
 * Positive values record skips; negative values record Undo rollbacks.
 *
 * @param {number} deltaCount
 * @param {number} deltaSeconds
 * @param {string} [category]
 * @returns {void}
 */
function reportSegmentStat(deltaCount, deltaSeconds, category) {
  sendToIsolated(
    "STAT_SEGMENT_SKIPPED",
    {
      deltaCount,
      deltaSeconds,
      category: category || "sponsor",
    },
    {
      deltaCount,
      deltaSeconds,
      category: category || "sponsor",
    }
  );
}

/**
 * Normalizes and validates state.segments once per array reference so hot-path
 * checks perform zero per-frame allocations.
 *
 * @returns {NormalizedSegment[]}
 */
export function getNormalizedSegments() {
  if (_normalizedSegmentsSource === state.segments) {
    return _normalizedSegmentsCache;
  }
  _normalizedSegmentsSource = state.segments;
  /** @type {NormalizedSegment[]} */
  const out = [];
  if (Array.isArray(state.segments)) {
    for (let i = 0; i < state.segments.length; i++) {
      const s = state.segments[i];
      if (!s || !Array.isArray(s.segment) || s.segment.length < 2) continue;
      const start = s.segment[0];
      const end = s.segment[1];
      if (
        typeof start !== "number" ||
        typeof end !== "number" ||
        !Number.isFinite(start) ||
        !Number.isFinite(end) ||
        start < 0 ||
        end <= start
      ) {
        continue;
      }
      const uuid = typeof s.UUID === "string" && s.UUID ? s.UUID : `${start}-${end}`;
      const category = typeof s.category === "string" && s.category ? s.category : "sponsor";
      out.push({ start, end, uuid, category });
    }
    if (out.length > 1) {
      out.sort((a, b) => a.start - b.start);
    }
  }
  _normalizedSegmentsCache = out;
  return out;
}

/**
 * Initiates hybrid event-driven SponsorBlock segment monitoring.
 *
 * @returns {void}
 */
export function startSegmentMonitor() {
  stopSegmentMonitor();
  if (
    !isMasterEnabled() ||
    !state.settings.sponsorblockEnabled ||
    state.segments.length === 0 ||
    isLiveStream()
  ) {
    return;
  }

  const video = getVideo();
  if (!video) return;
  state._segmentMonitorVideo = video;

  if (typeof video.addEventListener === "function" && !video.dataset?.ytAdjustSeekBound) {
    if (video.dataset) video.dataset.ytAdjustSeekBound = "true";
    video.addEventListener("seeked", () => {
      if (state._undoSeekInProgress) {
        state._undoSeekInProgress = false;
        return;
      }
      const currentTime = video.currentTime;
      const segments = getNormalizedSegments();
      let hasUpcomingSegment = false;
      for (let i = 0; i < segments.length; i++) {
        const seg = segments[i];
        if (currentTime <= Math.max(0, seg.start - 0.5) && state.skippedSegments.has(seg.uuid)) {
          state.skippedSegments.delete(seg.uuid);
        }
        if (!state.skippedSegments.has(seg.uuid) && currentTime < seg.end - 0.1) {
          hasUpcomingSegment = true;
        }
      }
      if (hasUpcomingSegment && isMasterEnabled() && state.settings.sponsorblockEnabled) {
        startSegmentMonitor();
      }
    });
  }

  if (typeof video.addEventListener === "function" && !video.dataset?.ytAdjustPlayMonitorBound) {
    if (video.dataset) video.dataset.ytAdjustPlayMonitorBound = "true";
    video.addEventListener("play", () => {
      if (
        state.skipAnimationFrame === null &&
        isMasterEnabled() &&
        state.settings.sponsorblockEnabled &&
        state.segments.length > 0
      ) {
        startSegmentMonitor();
      }
    });
    video.addEventListener("pause", () => {
      if (state._segmentMonitorMode === "timer" && state.skipAnimationFrame !== null) {
        clearTimeout(state.skipAnimationFrame);
        state.skipAnimationFrame = null;
        state._segmentMonitorMode = null;
      }
    });
    video.addEventListener("ratechange", () => {
      if (
        state._segmentMonitorMode === "timer" &&
        isMasterEnabled() &&
        state.settings.sponsorblockEnabled &&
        state.segments.length > 0
      ) {
        startSegmentMonitor();
      }
    });
  }

  /**
   * @param {NormalizedSegment[]} segments
   * @param {number} currentTime
   * @returns {NormalizedSegment | null}
   */
  function findNextActiveSegment(segments, currentTime) {
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      if (!state.skippedSegments.has(seg.uuid) && currentTime < seg.end - 0.1) {
        return seg;
      }
    }
    return null;
  }

  /**
   * @param {NormalizedSegment | null} nextSeg
   * @param {number} currentTime
   * @returns {void}
   */
  function scheduleNextCheck(nextSeg, currentTime) {
    if (
      !nextSeg ||
      !video ||
      !video.isConnected ||
      !isMasterEnabled() ||
      !state.settings.sponsorblockEnabled
    ) {
      state.skipAnimationFrame = null;
      state._segmentMonitorMode = null;
      return;
    }

    const rate =
      typeof video.playbackRate === "number" &&
      Number.isFinite(video.playbackRate) &&
      video.playbackRate > 0
        ? video.playbackRate
        : 1.0;
    const deltaSec = nextSeg.start - currentTime;

    if (deltaSec > SEGMENT_APPROACH_WINDOW_SEC * rate) {
      if (video.paused) {
        state.skipAnimationFrame = null;
        state._segmentMonitorMode = null;
        return;
      }
      const waitMs = Math.max(
        50,
        Math.min(
          SEGMENT_MAX_TIMER_MS,
          Math.floor(((deltaSec - SEGMENT_WAKE_LEAD_SEC * rate) / rate) * 1000)
        )
      );
      state._segmentMonitorMode = "timer";
      state.skipAnimationFrame = setTimeout(checkSegments, waitMs);
      return;
    }

    if (typeof video.requestVideoFrameCallback === "function") {
      state._segmentMonitorMode = "rvfc";
      state.skipAnimationFrame = video.requestVideoFrameCallback(checkSegments);
    } else if (!video.paused) {
      state._segmentMonitorMode = "raf";
      state.skipAnimationFrame = requestAnimationFrame(checkSegments);
    } else {
      state.skipAnimationFrame = null;
      state._segmentMonitorMode = null;
    }
  }

  function checkSegments() {
    state.skipAnimationFrame = null;
    state._segmentMonitorMode = null;

    if (!video || !video.isConnected || !isMasterEnabled() || !state.settings.sponsorblockEnabled) {
      return;
    }

    const segments = getNormalizedSegments();
    if (segments.length === 0) return;

    let currentTime = typeof video.currentTime === "number" ? video.currentTime : 0;

    if (!video.paused && !video.seeking && !isAdPlaying()) {
      for (let i = 0; i < segments.length; i++) {
        const seg = segments[i];
        if (state.skippedSegments.has(seg.uuid)) continue;

        if (currentTime >= seg.start && currentTime < seg.end - 0.1) {
          let finalEnd = seg.end;
          state.skippedSegments.add(seg.uuid);

          // Chain contiguous or overlapping segments into a single seek
          let chained = true;
          while (chained) {
            chained = false;
            for (let j = 0; j < segments.length; j++) {
              const nextSeg = segments[j];
              if (state.skippedSegments.has(nextSeg.uuid)) continue;
              if (nextSeg.start <= finalEnd + 0.05 && nextSeg.end > finalEnd) {
                finalEnd = nextSeg.end;
                state.skippedSegments.add(nextSeg.uuid);
                chained = true;
              }
            }
          }

          let seekTarget = finalEnd;
          if (
            typeof video.duration === "number" &&
            Number.isFinite(video.duration) &&
            video.duration > 0
          ) {
            if (seekTarget >= video.duration) {
              seekTarget = video.loop ? 0 : Math.max(0, video.duration - 0.01);
            }
          }

          video.currentTime = seekTarget;
          currentTime = finalEnd;

          const skippedSec = Math.max(0, finalEnd - seg.start);
          state.sessionSkippedCount++;
          reportSegmentStat(1, Math.round(skippedSec), seg.category);

          const catLabel = CATEGORY_LABELS[seg.category] || seg.category;
          debugLog(`Skipped ${catLabel} (${Math.round(skippedSec)}s)`);

          if (state.settings.sponsorblockNotify) {
            showSkipToast(
              `Skipped ${catLabel} · ${formatSkipDuration(skippedSec)}`,
              seg.start,
              seg.category,
              skippedSec
            );
          }
          break;
        }
      }
    }

    const nextUpcoming = findNextActiveSegment(segments, currentTime);
    scheduleNextCheck(nextUpcoming, currentTime);
  }

  const initialSegments = getNormalizedSegments();
  const initialTime = typeof video.currentTime === "number" ? video.currentTime : 0;
  scheduleNextCheck(findNextActiveSegment(initialSegments, initialTime), initialTime);
}

/**
 * Halts the active SponsorBlock segment monitor loop.
 *
 * @returns {void}
 */
export function stopSegmentMonitor() {
  if (state.skipAnimationFrame !== null) {
    const mode = state._segmentMonitorMode;
    const video = state._segmentMonitorVideo || getVideo();
    if (mode === "timer") {
      clearTimeout(state.skipAnimationFrame);
    } else if (
      mode === "rvfc" ||
      (mode === null && video && typeof video.cancelVideoFrameCallback === "function")
    ) {
      if (video && typeof video.cancelVideoFrameCallback === "function") {
        video.cancelVideoFrameCallback(state.skipAnimationFrame);
      }
    } else {
      cancelAnimationFrame(state.skipAnimationFrame);
    }
    state.skipAnimationFrame = null;
    state._segmentMonitorMode = null;
  }
  state._segmentMonitorVideo = null;
}

/**
 * Mounts color-coded SponsorBlock segment markers inside .ytp-chapters-container
 * using CATEGORY_ACCENTS matching the popup category chips.
 *
 * @returns {boolean} True when overlay markers were mounted
 */
export function renderSeekbarOverlay() {
  const existing = document.getElementById("yt-adjust-seekbar-overlay");
  if (existing) existing.remove();

  if (
    !isMasterEnabled() ||
    !state.settings.sponsorblockEnabled ||
    !Array.isArray(state.segments) ||
    state.segments.length === 0
  ) {
    return false;
  }
  if (isAdPlaying() || isLiveStream()) return false;

  const video = getVideo();
  if (!video || !video.duration || isNaN(video.duration) || !Number.isFinite(video.duration)) {
    return false;
  }

  const validSegments = getNormalizedSegments();
  if (validSegments.length === 0) return false;

  let maxSegEnd = 0;
  for (let i = 0; i < validSegments.length; i++) {
    if (validSegments[i].end > maxSegEnd) maxSegEnd = validSegments[i].end;
  }
  if (maxSegEnd > video.duration + 5) {
    if (!state._adSkipLogged) {
      debugLog(`Waiting for real video, ad detected (${video.duration.toFixed(0)}s)`);
      state._adSkipLogged = true;
    }
    return false;
  }

  const chaptersContainer = /** @type {HTMLElement | null} */ (
    document.querySelector(".ytp-chapters-container")
  );
  if (!chaptersContainer) return false;

  ensureUiStyles();

  const overlay = document.createElement("div");
  overlay.id = "yt-adjust-seekbar-overlay";
  Object.assign(overlay.style, {
    position: "absolute",
    top: "0",
    left: "0",
    width: "100%",
    height: "100%",
    pointerEvents: "none",
    zIndex: "35",
    overflow: "visible",
    contain: "layout style",
  });

  const duration = video.duration;
  const fragment =
    typeof document.createDocumentFragment === "function"
      ? document.createDocumentFragment()
      : null;

  for (let i = 0; i < validSegments.length; i++) {
    const seg = validSegments[i];
    const leftPercent = Math.max(0, Math.min(100, (seg.start / duration) * 100));
    const widthPercent = Math.max(
      0,
      Math.min(100 - leftPercent, ((seg.end - seg.start) / duration) * 100)
    );
    const catLabel = CATEGORY_LABELS[seg.category] || seg.category;
    const accent = CATEGORY_ACCENTS[seg.category] || "#22c55e";

    const bar = document.createElement("div");
    Object.assign(bar.style, {
      position: "absolute",
      left: `${leftPercent}%`,
      width: `${widthPercent}%`,
      minWidth: "2px",
      top: "-25%",
      height: "150%",
      backgroundColor: accent,
      opacity: "0.72",
      transform: "scaleY(1)",
      pointerEvents: "none",
      borderRadius: "1px",
      transition: "transform 0.14s ease, opacity 0.14s ease",
    });

    bar.dataset.category = seg.category;
    bar.title = `${catLabel} (${formatSkipDuration(seg.end - seg.start)})`;
    if (fragment) {
      fragment.appendChild(bar);
    } else {
      overlay.appendChild(bar);
    }
  }

  if (fragment) {
    overlay.appendChild(fragment);
  }

  chaptersContainer.style.overflow = "visible";
  chaptersContainer.appendChild(overlay);

  state._adSkipLogged = false;
  return true;
}

/**
 * Watches video duration for ad-to-video transitions and mounts seekbar markers.
 * Skips interval polling whenever synchronous mount succeeds.
 *
 * @returns {void}
 */
export function watchForDuration() {
  const video = getVideo();
  if (!video) return;

  if (state.durationPollInterval) {
    clearInterval(state.durationPollInterval);
    state.durationPollInterval = null;
  }

  if (typeof video.addEventListener === "function" && !video.dataset.ytAdjustDurationBound) {
    video.dataset.ytAdjustDurationBound = "true";
    video.addEventListener("durationchange", () => {
      renderSeekbarOverlay();
    });
  }

  let mounted = false;
  if (video.duration && !isNaN(video.duration)) {
    mounted = renderSeekbarOverlay();
  }

  if (mounted || isLiveStream() || state.segments.length === 0) {
    return;
  }

  let pollCount = 0;
  state.durationPollInterval = setInterval(() => {
    pollCount++;
    const overlay = document.getElementById("yt-adjust-seekbar-overlay");
    if ((overlay && overlay.children.length > 0) || renderSeekbarOverlay() || pollCount >= 20) {
      if (state.durationPollInterval) {
        clearInterval(state.durationPollInterval);
        state.durationPollInterval = null;
      }
    }
  }, 1000);
}

// ---------------------------------------------------------------------------
// Skip Notification Toast with Accent Dot, Countdown Bar & Undo
// ---------------------------------------------------------------------------

/** @type {((e: KeyboardEvent) => void) | null} */
let undoKeyHandler = null;
/** @type {any} */
let toastDismissTimer = null;

/**
 * Dismisses any active skip notification toast and cleans up its Enter shortcut.
 *
 * @param {boolean} [immediate=false]
 * @returns {void}
 */
export function dismissSkipToast(immediate = false) {
  if (undoKeyHandler) {
    document.removeEventListener("keydown", undoKeyHandler, true);
    undoKeyHandler = null;
  }
  if (toastDismissTimer) {
    clearTimeout(toastDismissTimer);
    toastDismissTimer = null;
  }

  const toasts = /** @type {NodeListOf<HTMLElement>} */ (
    document.querySelectorAll("#yt-adjust-toast, .yt-adjust-toast")
  );
  if (toasts.length === 0) return;

  toasts.forEach((toast) => {
    toast.removeAttribute("id");
    toast.removeAttribute("class");
    toast.className = "";
    if (toast.classList && typeof toast.classList.remove === "function") {
      toast.classList.remove("yt-adjust-toast");
    }
    toast.style.pointerEvents = "none";

    if (immediate) {
      toast.remove();
    } else {
      toast.style.opacity = "0";
      toast.style.transform = "translateY(6px)";
      setTimeout(() => {
        if (toast.parentNode) {
          toast.remove();
        }
      }, 200);
    }
  });
}

/**
 * Displays a native YouTube snackbar toast with category accent dot, pure-CSS
 * countdown bar, hover + :focus-within auto-dismiss pause, and Undo (Enter).
 *
 * @param {string} message
 * @param {number} [undoTimestamp]
 * @param {string} [category]
 * @param {number} [skippedSeconds]
 * @returns {void}
 */
export function showSkipToast(message, undoTimestamp, category, skippedSeconds) {
  dismissSkipToast(true);
  ensureUiStyles();

  const toast = document.createElement("div");
  toast.id = "yt-adjust-toast";
  toast.className = "yt-adjust-toast";
  toast.setAttribute("role", "status");
  toast.setAttribute("aria-live", "polite");

  const accent = (category && CATEGORY_ACCENTS[category]) || "#22c55e";
  if (typeof toast.style.setProperty === "function") {
    toast.style.setProperty("--yt-adj-accent", accent);
  }
  toast.style.opacity = "0";

  // Keep message as first <span> child (dot is rendered via ::before)
  const text = document.createElement("span");
  text.textContent = message;
  text.style.pointerEvents = "none";
  toast.appendChild(text);

  const performUndo = () => {
    const video = getVideo();
    if (video && undoTimestamp !== undefined) {
      state._undoSeekInProgress = true;
      video.currentTime = undoTimestamp;
      if (state.sessionSkippedCount > 0) {
        state.sessionSkippedCount--;
      }
      if (typeof skippedSeconds === "number" && skippedSeconds > 0) {
        reportSegmentStat(-1, -Math.round(skippedSeconds), category);
      }
    }
    dismissSkipToast(true);
  };

  if (undoTimestamp !== undefined) {
    const undoBtn = document.createElement("button");
    undoBtn.type = "button";
    undoBtn.className = "yt-adjust-toast-undo";
    undoBtn.textContent = "Undo (Enter)";
    undoBtn.addEventListener("click", performUndo);
    toast.appendChild(undoBtn);

    undoKeyHandler = (e) => {
      if (e.key !== "Enter" && e.code !== "Enter") return;

      const active = document.activeElement;
      if (
        active &&
        (active.tagName === "INPUT" ||
          active.tagName === "TEXTAREA" ||
          /** @type {HTMLElement} */ (active).isContentEditable)
      ) {
        return;
      }

      e.preventDefault();
      e.stopImmediatePropagation();
      performUndo();
    };

    document.addEventListener("keydown", undoKeyHandler, true);
  }

  // Pure CSS countdown indicator bar (0 JS interval cost)
  const progress = document.createElement("div");
  progress.className = "yt-adjust-toast-progress";
  progress.setAttribute("aria-hidden", "true");
  toast.appendChild(progress);

  const pauseDismiss = () => {
    if (toastDismissTimer) {
      clearTimeout(toastDismissTimer);
      toastDismissTimer = null;
    }
  };
  const resumeDismiss = () => {
    if (toastDismissTimer) clearTimeout(toastDismissTimer);
    toastDismissTimer = setTimeout(() => {
      dismissSkipToast(false);
    }, 1500);
  };

  toast.addEventListener("mouseenter", pauseDismiss);
  toast.addEventListener("mouseleave", resumeDismiss);
  toast.addEventListener("focusin", pauseDismiss);
  toast.addEventListener("focusout", resumeDismiss);

  const player = getPlayer();
  if (player) {
    player.appendChild(toast);
  } else {
    document.body.appendChild(toast);
  }

  requestAnimationFrame(() => {
    toast.style.opacity = "1";
    toast.style.transform = "translateY(0)";
  });
  toastDismissTimer = setTimeout(() => {
    dismissSkipToast(false);
  }, TOAST_DURATION_MS);
}
