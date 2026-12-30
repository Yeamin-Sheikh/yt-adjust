// =============================================================================
// YT Adjust — Volume Gesture, Speed Control & GPU Bezel OSDs (v2.6.0)
// =============================================================================
// Lazy watch-only gesture interception: attaches capture listeners ONLY on
// /watch pages when enabled and detaches them completely on non-watch pages.
// The non-passive wheel listener attaches strictly while right-click or Shift
// is held so normal scrolling remains 100% GPU-composited.
// =============================================================================

import {
  state,
  isMasterEnabled,
  isWatchPage,
  getBoostGain,
  VOLUME_OVERLAY_HIDE_MS,
  SPEED_OVERLAY_HIDE_MS,
  SPEED_MIN,
  SPEED_MAX,
} from "./state.js";
import {
  getPlayer,
  getYtdPlayer,
  getVideo,
  isAdPlaying,
  isLiveStream,
  ensureUiStyles,
  createSvgIcon,
} from "./dom.js";

let volumeGestureBound = false;
let activeWheelListenerBound = false;
let shiftKeyHeld = false;

/**
 * Flushes any debounced volume persistence write to YouTube's storage keys.
 *
 * @returns {void}
 */
export function flushPendingVolumePersist() {
  if (state._volumePersistTimer) {
    clearTimeout(state._volumePersistTimer);
    state._volumePersistTimer = null;
  }
  const pending = state._pendingVolumePersist;
  if (!pending) return;
  state._pendingVolumePersist = null;

  try {
    const now = Date.now();
    const volPayload = JSON.stringify({
      volume: Math.round(pending.volume),
      muted: Boolean(pending.muted),
    });
    if (typeof localStorage !== "undefined" && typeof localStorage.setItem === "function") {
      localStorage.setItem(
        "yt-player-volume",
        JSON.stringify({
          data: volPayload,
          creation: now,
          expiration: now + 2592000000,
        })
      );
    }
    if (typeof sessionStorage !== "undefined" && typeof sessionStorage.setItem === "function") {
      sessionStorage.setItem(
        "yt-player-volume",
        JSON.stringify({
          data: volPayload,
          creation: now,
        })
      );
    }
  } catch (_) {}
}

/**
 * Debounces persistence writes (250ms) so rapid scroll gestures incur zero sync I/O.
 *
 * @param {number} volume
 * @param {boolean} muted
 * @returns {void}
 */
function scheduleVolumePersist(volume, muted) {
  state._pendingVolumePersist = { volume, muted };
  if (state._volumePersistTimer) {
    clearTimeout(state._volumePersistTimer);
  }
  state._volumePersistTimer = setTimeout(flushPendingVolumePersist, 250);
}

/**
 * Checks whether an event target lies within #movie_player or ytd-player.
 *
 * @param {Event | null} event
 * @param {EventTarget | null} el
 * @returns {boolean}
 */
function isEventInsidePlayer(event, el) {
  const player = getPlayer();
  const ytdPlayer = getYtdPlayer();
  if (!player && !ytdPlayer) return false;
  if (el && el instanceof Node) {
    if (player && player.contains(el)) return true;
    if (ytdPlayer && ytdPlayer.contains(el)) return true;
  }
  if (event && typeof event.composedPath === "function") {
    const path = event.composedPath();
    if (Array.isArray(path)) {
      if (player && path.includes(player)) return true;
      if (ytdPlayer && path.includes(ytdPlayer)) return true;
    }
  }
  return false;
}

function attachActiveWheelListener() {
  if (activeWheelListenerBound) return;
  activeWheelListenerBound = true;
  document.addEventListener("wheel", onActiveGestureWheel, { capture: true, passive: false });
}

function detachActiveWheelListener() {
  if (!activeWheelListenerBound) return;
  if (state.rightMouseDown || shiftKeyHeld) return;
  activeWheelListenerBound = false;
  document.removeEventListener("wheel", onActiveGestureWheel, true);
}

/**
 * Formats playback rate cleanly (e.g. 1 -> "1x", 1.25 -> "1.25x", 1.5 -> "1.5x").
 *
 * @param {number} speed
 * @returns {string}
 */
export function formatSpeedLabel(speed) {
  return `${speed.toFixed(2).replace(/\.?0+$/, "")}x`;
}

/**
 * Applies a playback rate safely, updates sticky speed tracking, button UI, and OSD.
 *
 * @param {number} nextSpeed
 * @param {boolean} [showHud=true]
 * @returns {number}
 */
export function applyPlaybackRate(nextSpeed, showHud = true) {
  const clamped = Math.max(SPEED_MIN, Math.min(SPEED_MAX, Math.round(nextSpeed * 100) / 100));
  state.customPlaybackRate = clamped;
  if (Math.abs(clamped - 1.0) >= 0.01) {
    state._lastNonDefaultSpeed = clamped;
  }
  state._speedmasterRestoreRate = 0;

  const video = getVideo();
  if (video) {
    bindSpeedVideo(video);
    video.defaultPlaybackRate = clamped;
    video.playbackRate = clamped;
    if (showHud) {
      showSpeedOverlay(clamped);
    }
  }
  updateSpeedButton(clamped);
  return clamped;
}

/**
 * Adjusts playback speed on Shift + wheel or wheel directly over #yt-adjust-speed-btn.
 *
 * @param {WheelEvent} e
 * @param {boolean} isOverSpeedBtn
 * @returns {void}
 */
function handleSpeedWheelAdjustment(e, isOverSpeedBtn) {
  if (!isMasterEnabled() || !state.settings.speedControlEnabled) return;

  const playerForMenuCheck = getPlayer();
  if (
    !isOverSpeedBtn &&
    playerForMenuCheck &&
    playerForMenuCheck.classList &&
    typeof playerForMenuCheck.classList.contains === "function" &&
    (playerForMenuCheck.classList.contains("ytp-settings-shown") ||
      playerForMenuCheck.classList.contains("ytp-menu-shown"))
  ) {
    return;
  }

  e.preventDefault();
  e.stopImmediatePropagation();

  const video = getVideo();
  if (!video) return;

  const step = state.settings.speedStep;
  const delta = e.deltaY !== 0 ? e.deltaY : e.deltaX;
  const direction = delta > 0 ? -1 : 1;
  const current = video.playbackRate;
  const newSpeed = Math.max(
    SPEED_MIN,
    Math.min(SPEED_MAX, Math.round((current + direction * step) / step) * step)
  );
  applyPlaybackRate(newSpeed, true);
}

/**
 * Capture-phase wheel handler dynamically active ONLY while right-click or Shift is held.
 *
 * @param {WheelEvent} e
 * @returns {void}
 */
function onActiveGestureWheel(e) {
  if (!isMasterEnabled()) {
    state.rightMouseDown = false;
    shiftKeyHeld = false;
    detachActiveWheelListener();
    return;
  }

  const targetElement = e.target instanceof Element ? e.target : null;
  const isOverSpeedBtn =
    state.settings.speedControlEnabled &&
    targetElement !== null &&
    (targetElement.id === "yt-adjust-speed-btn" ||
      targetElement.parentElement?.id === "yt-adjust-speed-btn" ||
      (typeof targetElement.closest === "function" &&
        Boolean(targetElement.closest("#yt-adjust-speed-btn"))));

  if (!state.rightMouseDown && !e.shiftKey && !isOverSpeedBtn) {
    shiftKeyHeld = false;
    detachActiveWheelListener();
    return;
  }

  if (!isEventInsidePlayer(e, e.target)) return;

  if (state.settings.speedControlEnabled && (e.shiftKey || isOverSpeedBtn)) {
    handleSpeedWheelAdjustment(e, isOverSpeedBtn);
    return;
  }

  if (!state.settings.volumeGestureEnabled) return;
  if (typeof e.buttons === "number" && (e.buttons & 2) === 0) {
    state.rightMouseDown = false;
    detachActiveWheelListener();
    return;
  }
  if (!state.rightMouseDown) return;

  e.preventDefault();
  e.stopImmediatePropagation();

  state.scrolledWhileHeld = true;

  const player = getPlayer();
  const video = getVideo();
  if (!player || !video) return;

  const step = state.settings.volumeStep;
  const direction = e.deltaY > 0 ? -1 : 1;

  let currentVolume = 100;
  if (typeof player.getVolume === "function") {
    currentVolume = player.getVolume();
  } else {
    currentVolume = Math.round(video.volume * 100);
  }

  const newVolume = Math.max(0, Math.min(100, currentVolume + direction * step));

  if (typeof player.setVolume === "function") {
    player.setVolume(newVolume);
  } else {
    video.volume = newVolume / 100;
  }

  if (direction > 0) {
    if (typeof player.isMuted === "function" && player.isMuted()) {
      if (typeof player.unMute === "function") player.unMute();
    } else if (video.muted) {
      video.muted = false;
    }
  }

  const isCurrentlyMuted =
    typeof player.isMuted === "function" ? Boolean(player.isMuted()) : Boolean(video.muted);
  scheduleVolumePersist(newVolume, isCurrentlyMuted);

  // Display effective boosted percentage when volume boost is active
  const displayPercent = state.boostActive
    ? Math.round(newVolume * getBoostGain())
    : Math.round(newVolume);
  showVolumeOverlay(displayPercent);
}

/** @param {MouseEvent} e */
function onGestureMouseDown(e) {
  if (!isMasterEnabled() || !state.settings.volumeGestureEnabled) return;
  if (e.button !== 2) return;
  if (!isEventInsidePlayer(e, e.target)) return;
  state.rightMouseDown = true;
  state.scrolledWhileHeld = false;
  attachActiveWheelListener();
}

/** @param {MouseEvent} e */
function onGestureMouseUp(e) {
  if (e.button === 2 && state.rightMouseDown) {
    state.rightMouseDown = false;
    detachActiveWheelListener();
  }
}

/** @param {KeyboardEvent} e */
function onGestureKeyDown(e) {
  if (!isMasterEnabled() || !state.settings.speedControlEnabled) return;
  if (e.key === "Shift" && isWatchPage()) {
    shiftKeyHeld = true;
    attachActiveWheelListener();
  }
}

/** @param {KeyboardEvent} e */
function onGestureKeyUp(e) {
  if (e.key === "Shift" && shiftKeyHeld) {
    shiftKeyHeld = false;
    detachActiveWheelListener();
  }
}

function onGestureWindowBlur() {
  state.rightMouseDown = false;
  shiftKeyHeld = false;
  detachActiveWheelListener();
}

/** @param {MouseEvent} e */
function onGestureContextMenu(e) {
  if (!isMasterEnabled() || !state.settings.volumeGestureEnabled) return;
  if (!isEventInsidePlayer(e, e.target)) return;
  if (state.scrolledWhileHeld) {
    e.preventDefault();
    e.stopImmediatePropagation();
    state.scrolledWhileHeld = false;
  }
}

/**
 * Attaches capture gesture listeners on /watch pages when enabled.
 *
 * @returns {void}
 */
export function setupVolumeGesture() {
  if (!isMasterEnabled()) return;
  if (!state.settings.volumeGestureEnabled && !state.settings.speedControlEnabled) return;
  if (volumeGestureBound) return;
  volumeGestureBound = true;

  document.addEventListener("mousedown", onGestureMouseDown, true);
  document.addEventListener("mouseup", onGestureMouseUp, true);
  document.addEventListener("keydown", onGestureKeyDown, true);
  document.addEventListener("keyup", onGestureKeyUp, true);
  document.addEventListener("contextmenu", onGestureContextMenu, true);
  window.addEventListener("blur", onGestureWindowBlur);
  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("pagehide", flushPendingVolumePersist);
  }
}

/**
 * Completely detaches all gesture listeners (0 idle overhead on non-watch pages
 * or when disabled/paused).
 *
 * @returns {void}
 */
export function teardownVolumeGesture() {
  state.rightMouseDown = false;
  shiftKeyHeld = false;
  detachActiveWheelListener();
  flushPendingVolumePersist();
  if (!volumeGestureBound) return;
  volumeGestureBound = false;

  document.removeEventListener("mousedown", onGestureMouseDown, true);
  document.removeEventListener("mouseup", onGestureMouseUp, true);
  document.removeEventListener("keydown", onGestureKeyDown, true);
  document.removeEventListener("keyup", onGestureKeyUp, true);
  document.removeEventListener("contextmenu", onGestureContextMenu, true);
  window.removeEventListener("blur", onGestureWindowBlur);
  if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
    window.removeEventListener("pagehide", flushPendingVolumePersist);
  }
}

// ---------------------------------------------------------------------------
// GPU-Composited On-Screen Bezel Overlays
// ---------------------------------------------------------------------------

/**
 * Displays the upper-center volume OSD bezel.
 * Animates `#yt-adjust-volume-bar` via GPU `transform: scaleX()` instead of width,
 * switches icon between muted / normal / boosted states, and shows a Boost pill >100%.
 *
 * @param {number} percent - Effective volume percentage (0-300)
 * @returns {void}
 */
export function showVolumeOverlay(percent) {
  ensureUiStyles();
  let overlay = document.getElementById("yt-adjust-volume-overlay");

  if (!overlay) {
    overlay = document.createElement("div");
    overlay.id = "yt-adjust-volume-overlay";
    overlay.setAttribute("role", "status");
    overlay.setAttribute("aria-live", "off");

    const row = document.createElement("div");
    row.className = "yt-adjust-hud-row";

    const icon = createSvgIcon(
      15,
      [
        { attrs: { d: "M11 5L6 9H2v6h4l5 4V5z" } },
        { id: "yt-adjust-vol-wave1", attrs: { d: "M15.54 8.46a5 5 0 0 1 0 7.07" } },
        { id: "yt-adjust-vol-wave2", attrs: { d: "M19.07 4.93a10 10 0 0 1 0 14.14" } },
        { id: "yt-adjust-vol-mute", attrs: { d: "M22 9l-6 6M16 9l6 6" }, hidden: true },
      ],
      { strokeWidth: "2.1", className: "yt-adjust-hud-icon" }
    );

    row.appendChild(icon);

    const label = document.createElement("span");
    label.id = "yt-adjust-volume-label";
    row.appendChild(label);

    const boostTag = document.createElement("span");
    boostTag.id = "yt-adjust-volume-boost-tag";
    boostTag.className = "yt-adjust-hud-boost-tag";
    boostTag.textContent = "BOOST";
    row.appendChild(boostTag);

    overlay.appendChild(row);

    const barContainer = document.createElement("div");
    barContainer.className = "yt-adjust-hud-track";

    const barFill = document.createElement("div");
    barFill.id = "yt-adjust-volume-bar";
    barContainer.appendChild(barFill);
    overlay.appendChild(barContainer);

    const player = getPlayer();
    if (player) {
      player.appendChild(overlay);
    }
  }

  const label = document.getElementById("yt-adjust-volume-label");
  const bar = document.getElementById("yt-adjust-volume-bar");
  const wave1 = document.getElementById("yt-adjust-vol-wave1");
  const wave2 = document.getElementById("yt-adjust-vol-wave2");
  const muteSlash = document.getElementById("yt-adjust-vol-mute");
  const boostTag = document.getElementById("yt-adjust-volume-boost-tag");

  const isMuted = percent <= 0;
  const isBoosted = percent > 100;

  if (label) label.textContent = `${percent}%`;
  if (wave1) wave1.style.display = isMuted ? "none" : "";
  if (wave2) wave2.style.display = percent >= 50 ? "" : "none";
  if (muteSlash) muteSlash.style.display = isMuted ? "" : "none";
  if (boostTag && isBoosted) {
    boostTag.textContent = `${Math.round(getBoostGain() * 100)}%`;
  }

  if (overlay.classList) {
    if (isBoosted) {
      overlay.classList.add("yt-adjust-hud-boosted");
    } else {
      overlay.classList.remove("yt-adjust-hud-boosted");
    }
  }

  if (bar) {
    const scale = Math.max(0, Math.min(1, percent / 100));
    bar.style.transform = `scaleX(${scale})`;
    if (bar.classList) {
      if (isBoosted) {
        bar.classList.add("yt-adjust-bar-boosted");
      } else {
        bar.classList.remove("yt-adjust-bar-boosted");
      }
    }
  }

  if (overlay.classList) {
    overlay.classList.add("yt-adjust-hud-visible");
  }
  overlay.style.opacity = "1";

  if (state.volumeOverlayTimer) {
    clearTimeout(state.volumeOverlayTimer);
  }
  state.volumeOverlayTimer = setTimeout(() => {
    if (overlay) {
      if (overlay.classList) overlay.classList.remove("yt-adjust-hud-visible");
      overlay.style.opacity = "0";
    }
  }, VOLUME_OVERLAY_HIDE_MS);
}

/**
 * Displays a crisp upper-center bezel OSD with arbitrary short text (used for
 * playback speed updates and Alt+P PiP feedback).
 *
 * @param {string} text
 * @returns {void}
 */
export function showStatusOverlay(text) {
  ensureUiStyles();
  let overlay = document.getElementById("yt-adjust-speed-overlay");

  if (!overlay) {
    overlay = document.createElement("div");
    overlay.id = "yt-adjust-speed-overlay";
    overlay.setAttribute("role", "status");
    overlay.setAttribute("aria-live", "off");

    const label = document.createElement("span");
    label.id = "yt-adjust-speed-label";
    overlay.appendChild(label);

    const player = getPlayer();
    if (player) player.appendChild(overlay);
  }

  const label = document.getElementById("yt-adjust-speed-label");
  if (label) label.textContent = text;

  if (overlay.classList) {
    overlay.classList.add("yt-adjust-hud-visible");
  }
  overlay.style.opacity = "1";

  if (state.speedOverlayTimer) {
    clearTimeout(state.speedOverlayTimer);
  }
  state.speedOverlayTimer = setTimeout(() => {
    if (overlay) {
      if (overlay.classList) overlay.classList.remove("yt-adjust-hud-visible");
      overlay.style.opacity = "0";
    }
  }, SPEED_OVERLAY_HIDE_MS);
}

/**
 * Displays the playback speed bezel OSD.
 *
 * @param {number} speed
 * @returns {void}
 */
export function showSpeedOverlay(speed) {
  showStatusOverlay(formatSpeedLabel(speed));
}

// ---------------------------------------------------------------------------
// Speed Control & Player Control Bar Button
// ---------------------------------------------------------------------------

/**
 * Checks whether YouTube's native "Hold for 2x" Speedmaster overlay is visible.
 *
 * @returns {boolean}
 */
function isSpeedmasterOverlayActive() {
  const root = getPlayer() || document;
  if (!root || typeof root.querySelector !== "function") return false;
  const overlay = /** @type {HTMLElement | null} */ (root.querySelector(".ytp-speedmaster-overlay"));
  if (!overlay) return false;
  return (
    overlay.style?.display === "block" ||
    overlay.clientWidth > 0 ||
    overlay.offsetWidth > 0
  );
}

/**
 * Binds playbackRate persistence and bi-directional sync to the active <video>.
 *
 * @param {HTMLVideoElement | null} video
 * @returns {void}
 */
export function bindSpeedVideo(video) {
  if (!video) return;
  if (state._speedBoundVideo === video) return;
  state._speedBoundVideo = video;

  if (
    isMasterEnabled() &&
    state.settings.speedControlEnabled &&
    !isLiveStream() &&
    !isAdPlaying() &&
    state.customPlaybackRate &&
    Math.abs(state.customPlaybackRate - 1.0) >= 0.01
  ) {
    video.playbackRate = state.customPlaybackRate;
    video.defaultPlaybackRate = state.customPlaybackRate;
    updateSpeedButton(state.customPlaybackRate);
  } else {
    updateSpeedButton(video.playbackRate || 1.0);
  }

  video.addEventListener("loadedmetadata", () => {
    if (!isMasterEnabled() || !state.settings.speedControlEnabled || isAdPlaying() || isLiveStream()) {
      updateSpeedButton(video.playbackRate || 1.0);
      return;
    }
    if (state.customPlaybackRate && Math.abs(state.customPlaybackRate - 1.0) >= 0.01) {
      video.playbackRate = state.customPlaybackRate;
      video.defaultPlaybackRate = state.customPlaybackRate;
      updateSpeedButton(state.customPlaybackRate);
    } else {
      updateSpeedButton(video.playbackRate || 1.0);
    }
  });

  video.addEventListener("play", () => {
    if (!isMasterEnabled() || !state.settings.speedControlEnabled || isAdPlaying() || isLiveStream()) {
      return;
    }
    if (state.customPlaybackRate && Math.abs(state.customPlaybackRate - 1.0) >= 0.01) {
      if (Math.abs(video.playbackRate - state.customPlaybackRate) >= 0.01) {
        video.playbackRate = state.customPlaybackRate;
        video.defaultPlaybackRate = state.customPlaybackRate;
      }
      updateSpeedButton(state.customPlaybackRate);
    }
  });

  video.addEventListener("ratechange", () => {
    if (!isMasterEnabled() || isAdPlaying()) return;
    const currentRate = video.playbackRate;

    if (Math.abs(currentRate - 2.0) < 0.01 && isSpeedmasterOverlayActive()) {
      if (!state._speedmasterRestoreRate) {
        state._speedmasterRestoreRate = state.customPlaybackRate || 1.0;
      }
      updateSpeedButton(2.0);
      return;
    }
    if (state._speedmasterRestoreRate && Math.abs(currentRate - 2.0) >= 0.01) {
      const restoreRate = state._speedmasterRestoreRate;
      state._speedmasterRestoreRate = 0;
      state.customPlaybackRate = restoreRate;
      if (!isLiveStream() && Math.abs(currentRate - restoreRate) >= 0.01) {
        video.playbackRate = restoreRate;
        video.defaultPlaybackRate = restoreRate;
      }
      updateSpeedButton(restoreRate);
      return;
    }

    if (state.customPlaybackRate && Math.abs(currentRate - state.customPlaybackRate) < 0.01) {
      updateSpeedButton(currentRate);
      return;
    }

    const isTransientReset =
      (typeof video.readyState === "number" && video.readyState <= 1) ||
      (typeof video.currentTime === "number" &&
        video.currentTime < 1.5 &&
        Boolean(state._lastNavTime) &&
        Date.now() - (state._lastNavTime || 0) < 4000);
    if (
      state.settings.speedControlEnabled &&
      Math.abs(currentRate - 1.0) < 0.01 &&
      state.customPlaybackRate &&
      Math.abs(state.customPlaybackRate - 1.0) >= 0.01 &&
      isTransientReset
    ) {
      if (!isLiveStream() && typeof video.readyState === "number" && video.readyState >= 1) {
        video.playbackRate = state.customPlaybackRate;
        video.defaultPlaybackRate = state.customPlaybackRate;
        updateSpeedButton(state.customPlaybackRate);
      }
      return;
    }

    state.customPlaybackRate = currentRate;
    if (Math.abs(currentRate - 1.0) >= 0.01) {
      state._lastNonDefaultSpeed = currentRate;
    }
    video.defaultPlaybackRate = currentRate;
    updateSpeedButton(currentRate);
  });
}

/**
 * Injects the native-styled speed control button into YouTube's control bar.
 * - Left-click cycles +0.25x up to 3.0x then resets to 1.0x.
 * - Right-click (or middle-click) instantly toggles between 1.0x and the last custom speed.
 * - Wheel over the button adjusts by speedStep across 0.25x - 4.0x.
 *
 * @returns {void}
 */
export function injectSpeedButton() {
  if (!isMasterEnabled() || !state.settings.speedControlEnabled) return;

  if (document.getElementById("yt-adjust-speed-btn")) {
    const video = getVideo();
    bindSpeedVideo(video);
    const currentSpeed = video && video.playbackRate ? video.playbackRate : state.customPlaybackRate || 1;
    updateSpeedButton(currentSpeed);
    return;
  }

  const rightControlsLeft = /** @type {HTMLElement | null} */ (
    document.querySelector(".ytp-right-controls-left")
  );
  const settingsBtn = /** @type {HTMLElement | null} */ (
    document.querySelector(".ytp-settings-button")
  );
  if (!rightControlsLeft || !settingsBtn) return;

  ensureUiStyles();

  const btn = document.createElement("button");
  btn.id = "yt-adjust-speed-btn";
  btn.className = "ytp-button";
  btn.type = "button";
  btn.setAttribute("aria-label", "Playback speed");

  const svg = createSvgIcon(
    22,
    [
      { attrs: { d: "M4.93 19.07A10 10 0 1 1 19.07 19.07" } },
      { attrs: { d: "M12 12l4.5-4.5" } },
      { tag: "circle", attrs: { cx: "12", cy: "12", r: "2.2", fill: "currentColor" } },
    ],
    { strokeWidth: "2.2" }
  );

  const badge = document.createElement("span");
  badge.id = "yt-adjust-speed-badge";
  badge.textContent = "";

  btn.appendChild(svg);
  btn.appendChild(badge);

  btn.addEventListener(
    "wheel",
    (e) => {
      handleSpeedWheelAdjustment(e, true);
    },
    { capture: true, passive: false }
  );

  btn.addEventListener("click", () => {
    const video = getVideo();
    const current =
      video &&
      typeof video.playbackRate === "number" &&
      Number.isFinite(video.playbackRate) &&
      video.playbackRate > 0
        ? video.playbackRate
        : state.customPlaybackRate || 1.0;

    const nextSpeed =
      current >= 3.0 - 0.001
        ? 1.0
        : Math.min(3.0, Math.round((current + 0.25) * 100) / 100);
    applyPlaybackRate(nextSpeed, true);
  });

  // Right-click or middle-click: instant 1.0x <-> last custom speed toggle
  const toggleInstantReset = (/** @type {MouseEvent} */ e) => {
    if (typeof e.preventDefault === "function") e.preventDefault();
    if (typeof e.stopImmediatePropagation === "function") e.stopImmediatePropagation();
    const video = getVideo();
    const current =
      video && typeof video.playbackRate === "number" && video.playbackRate > 0
        ? video.playbackRate
        : state.customPlaybackRate || 1.0;
    const isDefault = Math.abs(current - 1.0) < 0.01;
    const target = isDefault ? state._lastNonDefaultSpeed || 1.5 : 1.0;
    applyPlaybackRate(target, true);
  };

  btn.addEventListener("contextmenu", toggleInstantReset);
  btn.addEventListener("auxclick", (e) => {
    if (e.button === 1) toggleInstantReset(e);
  });

  rightControlsLeft.insertBefore(btn, settingsBtn);

  const video = getVideo();
  bindSpeedVideo(video);
  const currentSpeed = video && video.playbackRate ? video.playbackRate : state.customPlaybackRate || 1.0;
  updateSpeedButton(currentSpeed);
}

/**
 * Updates speed button badge and tooltip via CSS classes (zero inline width thrashing).
 *
 * @param {number} speed
 * @returns {void}
 */
export function updateSpeedButton(speed) {
  const badge = /** @type {HTMLElement | null} */ (document.getElementById("yt-adjust-speed-badge"));
  const btn = /** @type {HTMLElement | null} */ (document.getElementById("yt-adjust-speed-btn"));
  if (!btn) return;

  const isDefault = Math.abs(speed - 1) < 0.01;
  const speedText = formatSpeedLabel(speed);

  if (isDefault) {
    if (badge) badge.textContent = "";
    if (btn.classList) btn.classList.remove("yt-adjust-speed-active");
    btn.title = "Speed: 1x · Click to cycle · Scroll to adjust · Right-click to toggle last speed";
  } else {
    if (badge) badge.textContent = speedText;
    if (btn.classList) btn.classList.add("yt-adjust-speed-active");
    btn.title = `Speed: ${speedText} · Click to cycle · Scroll to adjust · Right-click for 1x`;
  }
}
