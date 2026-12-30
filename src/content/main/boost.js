// =============================================================================
// YT Adjust — Web Audio Volume Boost & Soft Limiter (v2.6.0)
// =============================================================================
// Amplifies video audio to 150%, 200%, or 300% via Web Audio GainNode with an
// optional guarded DynamicsCompressorNode soft limiter to prevent harsh digital
// clipping at high gain levels. Supports right-click or wheel cycling on the
// boost button in addition to left-click ON/OFF toggling.
// =============================================================================

import { VALID_BOOST_LEVELS } from "../../shared/constants.js";
import { state, debugLog, isMasterEnabled, getBoostGain } from "./state.js";
import { getPlayer, getVideo, ensureUiStyles, createSvgIcon } from "./dom.js";
import { showVolumeOverlay } from "./controls.js";

/**
 * Sets up the volume boost button and re-binds the Web Audio graph if needed.
 *
 * @returns {void}
 */
export function setupVolumeBoost() {
  if (!isMasterEnabled() || !state.settings.volumeBoostEnabled) return;
  injectBoostButton();
  if (state.boostActive) {
    const video = getVideo();
    if (video) ensureAudioPipeline(video);
  }
}

/**
 * Removes the boost button and resets gain cleanly to unity (1.0).
 *
 * @returns {void}
 */
export function teardownVolumeBoost() {
  if (state.boostActive) {
    if (state.gainNode) state.gainNode.gain.value = 1.0;
    state.boostActive = false;
  }
  const btn = document.getElementById("yt-adjust-boost-btn");
  if (btn) btn.remove();
}

/**
 * Injects the native borderless boost toggle button beside YouTube's volume area.
 * - Left-click toggles boost ON/OFF.
 * - Right-click or wheel cycles 150% -> 200% -> 300% -> 150% (and enables boost).
 *
 * @returns {void}
 */
export function injectBoostButton() {
  if (!isMasterEnabled() || !state.settings.volumeBoostEnabled) return;
  if (document.getElementById("yt-adjust-boost-btn")) return;

  const volumeArea = /** @type {HTMLElement | null} */ (document.querySelector(".ytp-volume-area"));
  if (!volumeArea || !volumeArea.parentElement) return;

  ensureUiStyles();

  const btn = document.createElement("button");
  btn.id = "yt-adjust-boost-btn";
  btn.className = "ytp-button";
  btn.type = "button";

  const pct = Math.round(getBoostGain() * 100);
  btn.setAttribute("aria-label", `Volume boost (${pct}%)`);
  btn.setAttribute("aria-pressed", String(state.boostActive));
  btn.title = `Volume boost (${pct}%) · Click to toggle · Right-click or scroll to cycle`;

  const svg = createSvgIcon(20, [
    { attrs: { d: "M4.5 6.5c-2.2 3.5-2.2 7.5 0 11", "stroke-width": "2" } },
    { attrs: { d: "M13 2.5L7.5 12h4L10.5 21.5L16.5 11h-4z", "stroke-width": "1.2", fill: "currentColor" } },
    { attrs: { d: "M19.5 6.5c2.2 3.5 2.2 7.5 0 11", "stroke-width": "2" } },
  ]);

  btn.appendChild(svg);

  btn.addEventListener("click", () => {
    toggleBoost();
  });

  btn.addEventListener("contextmenu", (e) => {
    if (typeof e.preventDefault === "function") e.preventDefault();
    if (typeof e.stopImmediatePropagation === "function") e.stopImmediatePropagation();
    cycleBoostLevel(1);
  });

  btn.addEventListener(
    "wheel",
    (e) => {
      if (typeof e.preventDefault === "function") e.preventDefault();
      if (typeof e.stopImmediatePropagation === "function") e.stopImmediatePropagation();
      cycleBoostLevel(e.deltaY > 0 ? -1 : 1);
    },
    { capture: true, passive: false }
  );

  volumeArea.parentElement.insertBefore(btn, volumeArea.nextSibling);
  updateBoostButtonState(state.boostActive);
}

/**
 * Computes current base YouTube volume (0-100) for OSD display.
 *
 * @param {HTMLVideoElement} video
 * @returns {number}
 */
function getBaseVolumePercent(video) {
  const player = getPlayer();
  if (player && typeof player.getVolume === "function") {
    return player.getVolume();
  }
  return Math.round(video.volume * 100);
}

/**
 * Cycles boost multiplier across VALID_BOOST_LEVELS (1.5 -> 2 -> 3) and activates boost.
 *
 * @param {number} [direction=1]
 * @returns {number}
 */
export function cycleBoostLevel(direction = 1) {
  const current = getBoostGain();
  const idx = VALID_BOOST_LEVELS.indexOf(current);
  const safeIdx = idx === -1 ? 0 : idx;
  const nextIdx = (safeIdx + (direction >= 0 ? 1 : -1) + VALID_BOOST_LEVELS.length) % VALID_BOOST_LEVELS.length;
  const nextLevel = VALID_BOOST_LEVELS[nextIdx];
  state.settings.volumeBoostLevel = nextLevel;

  const video = getVideo();
  if (video) {
    ensureAudioPipeline(video);
    if (state.audioContext && state.audioContext.state === "suspended") {
      state.audioContext.resume().catch(() => {});
    }
    if (state.gainNode) state.gainNode.gain.value = nextLevel;
    state.boostActive = true;
    updateBoostButtonState(true);
    showVolumeOverlay(Math.round(getBaseVolumePercent(video) * nextLevel));
  } else {
    updateBoostButtonState(state.boostActive);
  }
  return nextLevel;
}

/**
 * Toggles volume boost ON or OFF. Resumes suspended AudioContext on user gesture.
 *
 * @returns {void}
 */
export function toggleBoost() {
  const video = getVideo();
  if (!video) return;

  if (state.boostActive) {
    if (state.gainNode) state.gainNode.gain.value = 1.0;
    state.boostActive = false;
    updateBoostButtonState(false);
    showVolumeOverlay(Math.round(getBaseVolumePercent(video)));
    debugLog("Volume boost OFF");
  } else {
    ensureAudioPipeline(video);

    if (state.audioContext && state.audioContext.state === "suspended") {
      state.audioContext.resume().catch((resumeErr) => {
        debugLog("AudioContext resume failed:", resumeErr);
      });
    }

    const activeGain = getBoostGain();
    if (state.gainNode) state.gainNode.gain.value = activeGain;
    state.boostActive = true;
    updateBoostButtonState(true);
    showVolumeOverlay(Math.round(getBaseVolumePercent(video) * activeGain));
    debugLog(`Volume boost ON (${Math.round(activeGain * 100)}%)`);
  }
}

/**
 * Builds the Web Audio pipeline once per <video> element:
 * MediaElementAudioSourceNode -> GainNode -> (optional DynamicsCompressorNode) -> destination.
 * Respects W3C single-source constraint of createMediaElementSource().
 *
 * @param {HTMLVideoElement} video
 * @returns {void}
 */
export function ensureAudioPipeline(video) {
  if (state.audioContext && state.mediaSource && state._boostBoundVideo === video) return;

  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;

    if (!state.audioContext) {
      state.audioContext = new AudioContextClass();
    }
    if (!state.gainNode) {
      state.gainNode = state.audioContext.createGain();
      // Guarded soft limiter prevents harsh digital clipping at 200%-300% gain
      if (typeof state.audioContext.createDynamicsCompressor === "function") {
        const limiter = state.audioContext.createDynamicsCompressor();
        limiter.threshold.value = -2;
        limiter.knee.value = 6;
        limiter.ratio.value = 12;
        limiter.attack.value = 0.003;
        limiter.release.value = 0.15;
        state.limiterNode = limiter;
        state.gainNode.connect(limiter);
        limiter.connect(state.audioContext.destination);
      } else {
        state.gainNode.connect(state.audioContext.destination);
      }
      state.gainNode.gain.value = state.boostActive ? getBoostGain() : 1.0;
    }
    if (state.mediaSource && typeof state.mediaSource.disconnect === "function") {
      try {
        state.mediaSource.disconnect();
      } catch (_) {}
    }

    state.mediaSource = state.audioContext.createMediaElementSource(video);
    state._boostBoundVideo = video;
    state.mediaSource.connect(state.gainNode);
    debugLog("Audio pipeline created for volume boost");
  } catch (err) {
    debugLog("Failed to create audio pipeline:", err instanceof Error ? err.message : String(err));
  }
}

/**
 * Synchronizes boost button visual state, aria-pressed, and tooltip.
 *
 * @param {boolean} active
 * @returns {void}
 */
export function updateBoostButtonState(active) {
  const btn = document.getElementById("yt-adjust-boost-btn");
  if (!btn) return;

  const pct = Math.round(getBoostGain() * 100);
  btn.setAttribute("aria-label", `Volume boost (${pct}%)`);
  btn.setAttribute("aria-pressed", String(Boolean(active)));
  btn.title = `Volume boost (${pct}%) · Click to toggle · Right-click or scroll to cycle`;

  if (btn.classList) {
    if (active) {
      btn.classList.add("yt-adjust-boost-active");
    } else {
      btn.classList.remove("yt-adjust-boost-active");
    }
  }
}
