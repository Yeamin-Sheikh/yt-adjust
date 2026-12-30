// =============================================================================
// YT Adjust — O(1) Scroll Mini-Player & Theater Size-Button Guard (v2.6.0)
// =============================================================================
// Floats ytd-player in-place when scrolled past the video container using a
// cached document scroll threshold (_triggerThresholdY) so hot scroll frames
// perform zero DOM queries and zero forced getBoundingClientRect() layouts.
// Visual geometry and video containment are CSS-driven via [data-yt-adjust-mini="true"].
// =============================================================================

import { state, debugLog, isMasterEnabled, isWatchPage } from "./state.js";
import {
  getPlayer,
  getYtdPlayer,
  getVideo,
  getPlayerHostEl,
  getFullBleedHostEl,
  getWatchFlexyEl,
  ensureUiStyles,
  ensureVideoContainerStyles,
  createSvgIcon,
} from "./dom.js";

let miniPlayerScrollBound = false;
let isInternalResizeDispatch = false;
let isRestoringSizeButton = false;
/** Cached document scrollY threshold where player bottom crosses the 56px masthead. */
/** @type {number | null} */
let _triggerThresholdY = null;
/** @type {MutationObserver | null} */
let _sizeBtnObserver = null;
/** @type {MutationObserver | null} */
let _watchFlexyObserver = null;

/**
 * Invalidates the cached mini-player scroll trigger threshold.
 * Called on navigation, viewport resize, and Theater Mode toggle.
 *
 * @returns {void}
 */
export function invalidateMiniPlayerThreshold() {
  _triggerThresholdY = null;
}

/**
 * Returns whether an internal synthetic resize event is currently being dispatched.
 *
 * @returns {boolean}
 */
export function getIsInternalResizeDispatch() {
  return isInternalResizeDispatch;
}

/**
 * Sets the internal synthetic resize guard flag (shared with PiP exit restore).
 *
 * @param {boolean} val
 * @returns {void}
 */
export function setIsInternalResizeDispatch(val) {
  isInternalResizeDispatch = val;
}

/**
 * Disconnects tracked MutationObservers used on /watch pages so detached DOM
 * subtrees are never retained across navigations.
 *
 * @returns {void}
 */
export function disconnectWatchObservers() {
  if (_sizeBtnObserver) {
    try {
      _sizeBtnObserver.disconnect();
    } catch (_) {}
    _sizeBtnObserver = null;
  }
  if (_watchFlexyObserver) {
    try {
      _watchFlexyObserver.disconnect();
    } catch (_) {}
    _watchFlexyObserver = null;
  }
}

/**
 * Checks whether YouTube's watch page is currently in Theater Mode.
 *
 * @returns {boolean}
 */
export function isTheaterModeActive() {
  const watchFlexy = getWatchFlexyEl();
  if (watchFlexy && typeof watchFlexy.hasAttribute === "function") {
    if (watchFlexy.hasAttribute("theater") || watchFlexy.hasAttribute("full-bleed-player")) {
      return true;
    }
  }
  const ytdPlayer = getYtdPlayer();
  if (!ytdPlayer) return false;
  const player = getPlayerHostEl();
  const fullBleed = getFullBleedHostEl();
  if (
    fullBleed &&
    typeof fullBleed.contains === "function" &&
    fullBleed.contains(ytdPlayer) &&
    !(player && typeof player.contains === "function" && player.contains(ytdPlayer))
  ) {
    return true;
  }
  return false;
}

/**
 * Ensures YouTube's native Theater / Default view toggle button (.ytp-size-button)
 * remains visible and responsive on watch pages across Theater Mode and PiP exits.
 * Uses a single click fallback listener instead of multiple overlapping pointer/mouse handlers.
 *
 * @returns {void}
 */
export function ensureSizeButtonVisible() {
  if (isRestoringSizeButton) return;
  const player = getPlayer();
  if (!player) return;

  const anyPlayer = /** @type {any} */ (player);

  if (typeof anyPlayer.setSizeStyle === "function" && !anyPlayer._ytAdjustSizeStyleWrapped) {
    const origSetSizeStyle = anyPlayer.setSizeStyle;
    anyPlayer._ytAdjustSizeStyleWrapped = true;
    /**
     * @this {any}
     * @param {boolean} [showSizeButton]
     * @param {boolean} [isTheater]
     */
    anyPlayer.setSizeStyle = function (showSizeButton, isTheater) {
      const allowForceShow = isWatchPage() && !state.miniPlayerActive && !document.fullscreenElement;
      const effectiveShow = allowForceShow ? true : Boolean(showSizeButton);
      const effectiveTheater = typeof isTheater === "boolean" ? isTheater : isTheaterModeActive();
      return origSetSizeStyle.call(this, effectiveShow, effectiveTheater);
    };
  }

  const sizeBtn = /** @type {HTMLElement | null} */ (
    typeof player.querySelector === "function" ? player.querySelector(".ytp-size-button") : null
  );

  if (!isWatchPage() || state.miniPlayerActive || document.fullscreenElement) {
    if (sizeBtn && sizeBtn.dataset && sizeBtn.dataset.ytAdjustForcedDisplay === "true") {
      isRestoringSizeButton = true;
      try {
        sizeBtn.style.display = "";
        delete sizeBtn.dataset.ytAdjustForcedDisplay;
      } finally {
        isRestoringSizeButton = false;
      }
    }
    return;
  }

  isRestoringSizeButton = true;
  try {
    const isTheater = isTheaterModeActive();
    if (typeof anyPlayer.setSizeStyle === "function") {
      try {
        anyPlayer.setSizeStyle(true, isTheater);
      } catch (_) {}
    }

    if (!sizeBtn) return;

    if (typeof sizeBtn.removeAttribute === "function") {
      sizeBtn.removeAttribute("hidden");
      if (sizeBtn.getAttribute("aria-hidden") === "true") {
        sizeBtn.removeAttribute("aria-hidden");
      }
    }
    if ("disabled" in sizeBtn && /** @type {HTMLButtonElement} */ (sizeBtn).disabled) {
      /** @type {HTMLButtonElement} */ (sizeBtn).disabled = false;
    }
    if (sizeBtn.style && sizeBtn.style.display === "none") {
      sizeBtn.style.display = "";
    }

    if (
      !(sizeBtn.offsetWidth > 0) &&
      typeof window !== "undefined" &&
      typeof window.getComputedStyle === "function"
    ) {
      const computed = window.getComputedStyle(sizeBtn);
      if (computed && computed.display === "none") {
        const refBtn = /** @type {HTMLElement | null} */ (
          player.querySelector(".ytp-fullscreen-button") ||
            player.querySelector(".ytp-settings-button")
        );
        const refDisplay = refBtn ? window.getComputedStyle(refBtn).display : "";
        const targetDisplay = refDisplay && refDisplay !== "none" ? refDisplay : "inline-block";
        if (typeof sizeBtn.style.setProperty === "function") {
          sizeBtn.style.setProperty("display", targetDisplay, "important");
        } else {
          sizeBtn.style.display = targetDisplay;
        }
        if (sizeBtn.dataset) {
          sizeBtn.dataset.ytAdjustForcedDisplay = "true";
        }
      }
    }

    if (sizeBtn.dataset && sizeBtn.dataset.ytAdjustSizeBtnBound !== "true") {
      sizeBtn.dataset.ytAdjustSizeBtnBound = "true";

      if (typeof MutationObserver === "function") {
        if (_sizeBtnObserver) {
          try {
            _sizeBtnObserver.disconnect();
          } catch (_) {}
        }
        _sizeBtnObserver = new MutationObserver(() => {
          if (
            !isRestoringSizeButton &&
            isWatchPage() &&
            !state.miniPlayerActive &&
            !document.fullscreenElement &&
            (sizeBtn.style?.display === "none" ||
              (typeof sizeBtn.hasAttribute === "function" && sizeBtn.hasAttribute("hidden")))
          ) {
            ensureSizeButtonVisible();
          }
        });
        _sizeBtnObserver.observe(sizeBtn, {
          attributes: true,
          attributeFilter: ["style", "hidden", "class"],
        });
      }

      // Single click listener checks whether YouTube toggled theater mode cleanly
      sizeBtn.addEventListener("click", () => {
        const theaterBefore = isTheaterModeActive();
        setTimeout(() => {
          if (!isWatchPage() || document.fullscreenElement) return;
          if (isTheaterModeActive() === theaterBefore) {
            const watchFlexy = getWatchFlexyEl();
            const mp = getPlayer();
            try {
              const evt = new CustomEvent("yt-set-theater-mode-enabled", {
                detail: { enabled: !theaterBefore },
                bubbles: true,
                composed: true,
              });
              (mp || watchFlexy || document).dispatchEvent(evt);
            } catch (_) {}
          }
          ensureSizeButtonVisible();
        }, 0);
      });
    }
  } finally {
    isRestoringSizeButton = false;
  }
}

/**
 * Observes ytd-watch-flexy theater attribute changes to refresh scroll threshold
 * and preserve .ytp-size-button visibility.
 *
 * @returns {void}
 */
export function bindWatchFlexyTheaterObserver() {
  const watchFlexy = getWatchFlexyEl();
  if (!watchFlexy || !watchFlexy.dataset) return;
  if (watchFlexy.dataset.ytAdjustTheaterObsBound === "true") return;
  watchFlexy.dataset.ytAdjustTheaterObsBound = "true";
  if (typeof MutationObserver === "function") {
    if (_watchFlexyObserver) {
      try {
        _watchFlexyObserver.disconnect();
      } catch (_) {}
    }
    _watchFlexyObserver = new MutationObserver(() => {
      invalidateMiniPlayerThreshold();
      syncMiniPlayerTheaterToggle();
      ensureSizeButtonVisible();
    });
    _watchFlexyObserver.observe(watchFlexy, {
      attributes: true,
      attributeFilter: ["theater", "full-bleed-player"],
    });
  }
}

function onMiniPlayerFullscreenChange() {
  invalidateMiniPlayerThreshold();
  if (document.fullscreenElement && state.miniPlayerActive) {
    deactivateMiniPlayer();
  }
  ensureSizeButtonVisible();
}

/**
 * Updates preserved container minHeight and placeholder height on window resize
 * while mini-player is active, and invalidates the cached scroll threshold.
 *
 * @returns {void}
 */
export function onMiniPlayerWindowResize() {
  if (isInternalResizeDispatch) return;
  invalidateMiniPlayerThreshold();
  if (!state.miniPlayerActive) return;

  const ytdPlayer = getYtdPlayer();
  if (!ytdPlayer) return;

  const player = getPlayerHostEl();
  const playerStyle =
    player && typeof window.getComputedStyle === "function"
      ? window.getComputedStyle(player)
      : null;
  const isStandard = Boolean(
    player &&
      player.contains(ytdPlayer) &&
      playerStyle?.display !== "none" &&
      (player.offsetHeight > 0 || player.offsetHeight === undefined)
  );
  const anchor = state._miniPlayerAnchor || (isStandard ? player : ytdPlayer.parentElement);
  if (!anchor) return;

  const video = getVideo();
  const aspectRatio =
    video && video.videoWidth && video.videoHeight ? video.videoHeight / video.videoWidth : 9 / 16;

  const containerWidth = anchor.clientWidth || anchor.offsetWidth;
  if (containerWidth > 0) {
    let newHeight = Math.round(containerWidth * aspectRatio);
    if (!isStandard && typeof window !== "undefined" && window.innerHeight > 0) {
      const maxTheaterHeight = Math.max(480, window.innerHeight - 169);
      newHeight = Math.min(newHeight, maxTheaterHeight);
    }
    if (isStandard) {
      if (player) player.style.minHeight = `${newHeight}px`;
      const playerOuter = /** @type {HTMLElement | null} */ (
        document.querySelector("#player-container-outer")
      );
      if (playerOuter) playerOuter.style.minHeight = `${newHeight}px`;
    } else if (state._miniPlayerAnchor && state._miniPlayerAnchor !== ytdPlayer.parentElement) {
      state._miniPlayerAnchor.style.minHeight = `${newHeight}px`;
    }
    if (ytdPlayer.parentElement) {
      ytdPlayer.parentElement.style.minHeight = `${newHeight}px`;
    }
    const placeholder = document.getElementById("yt-adjust-player-placeholder");
    if (placeholder) {
      placeholder.style.height = `${newHeight}px`;
    }
    state._savedVideoStyles = null;
  }
}

/**
 * Synchronizes reserved layout height and placeholder if the user toggles Theater
 * Mode while the mini-player is already floating.
 *
 * @param {HTMLElement} [ytdPlayerArg]
 * @returns {void}
 */
export function syncMiniPlayerTheaterToggle(ytdPlayerArg) {
  if (!state.miniPlayerActive) return;
  const ytdPlayer = ytdPlayerArg || getYtdPlayer();
  if (!ytdPlayer || !ytdPlayer.parentElement) return;

  const player = getPlayerHostEl();
  const fullBleed = getFullBleedHostEl();

  if (
    state._miniPlayerAnchor &&
    typeof state._miniPlayerAnchor.contains === "function" &&
    state._miniPlayerAnchor.contains(ytdPlayer)
  ) {
    return;
  }

  invalidateMiniPlayerThreshold();
  const placeholder = document.getElementById("yt-adjust-player-placeholder");
  const currentHeightStr =
    placeholder?.style.height || state._miniPlayerAnchor?.style.minHeight || "560px";

  if (fullBleed && fullBleed.contains(ytdPlayer)) {
    if (player) {
      player.style.minHeight = state._savedLayoutStyles?.playerMinHeight || "";
      player.style.position = state._savedLayoutStyles?.playerPosition || "";
      player.style.zIndex = state._savedLayoutStyles?.playerZIndex || "";
    }
    const playerOuter = /** @type {HTMLElement | null} */ (
      document.querySelector("#player-container-outer")
    );
    if (playerOuter) {
      playerOuter.style.minHeight = state._savedLayoutStyles?.playerOuterMinHeight || "";
    }

    const maxTheaterH =
      typeof window !== "undefined" && window.innerHeight > 0
        ? Math.max(480, window.innerHeight - 169)
        : 695;
    const width = fullBleed.clientWidth || fullBleed.offsetWidth || 1280;
    const theaterH = Math.min(maxTheaterH, Math.round((width * 9) / 16));

    fullBleed.style.minHeight = `${theaterH}px`;
    fullBleed.style.position = "relative";
    fullBleed.style.zIndex = "9999";
    ytdPlayer.parentElement.style.minHeight = `${theaterH}px`;
    ytdPlayer.parentElement.style.zIndex = "9999";
    if (placeholder) {
      placeholder.style.height = `${theaterH}px`;
      if (placeholder.parentElement !== ytdPlayer.parentElement) {
        ytdPlayer.parentElement.insertBefore(placeholder, ytdPlayer);
      }
    }
    state._miniPlayerAnchor = fullBleed;
    state._savedVideoStyles = null;
  } else if (player && player.contains(ytdPlayer)) {
    if (fullBleed) {
      fullBleed.style.minHeight = state._savedLayoutStyles?.fullBleedMinHeight || "";
      fullBleed.style.position = state._savedLayoutStyles?.fullBleedPosition || "";
      fullBleed.style.zIndex = state._savedLayoutStyles?.fullBleedZIndex || "";
    }
    const playerFullBleed = /** @type {HTMLElement | null} */ (
      document.querySelector("#player-full-bleed-container")
    );
    if (playerFullBleed) {
      playerFullBleed.style.minHeight = state._savedLayoutStyles?.playerFullBleedMinHeight || "";
    }

    const width = player.clientWidth || player.offsetWidth || 854;
    const stdH = width > 0 ? Math.round((width * 9) / 16) : parseInt(currentHeightStr, 10) || 480;

    player.style.minHeight = `${stdH}px`;
    player.style.position = "relative";
    player.style.zIndex = "9999";
    const playerOuter = /** @type {HTMLElement | null} */ (
      document.querySelector("#player-container-outer")
    );
    if (playerOuter) {
      playerOuter.style.minHeight = `${stdH}px`;
    }
    ytdPlayer.parentElement.style.minHeight = `${stdH}px`;
    ytdPlayer.parentElement.style.zIndex = "9999";
    if (placeholder) {
      placeholder.style.height = `${stdH}px`;
      if (placeholder.parentElement !== ytdPlayer.parentElement) {
        ytdPlayer.parentElement.insertBefore(placeholder, ytdPlayer);
      }
    }
    state._miniPlayerAnchor = player;
    state._savedVideoStyles = null;
  }
}

/**
 * Handler for YouTube's yt-set-theater-mode-enabled custom event.
 *
 * @returns {void}
 */
export function onMiniPlayerTheaterToggle() {
  invalidateMiniPlayerThreshold();
  syncMiniPlayerTheaterToggle();
  ensureSizeButtonVisible();
  setTimeout(ensureSizeButtonVisible, 80);
}

/**
 * Parses a YouTube `t` or `start` timestamp string (e.g. "95", "1m30s", "1h2m3s") into seconds.
 *
 * @param {string | null} rawTime
 * @returns {number}
 */
export function parseYouTubeTimeParam(rawTime) {
  if (!rawTime || typeof rawTime !== "string") return NaN;
  const trimmed = rawTime.trim().toLowerCase();
  if (/^\d+(\.\d+)?s?$/.test(trimmed)) {
    return parseFloat(trimmed);
  }
  const hmsMatch = trimmed.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s?)?$/);
  if (hmsMatch && (hmsMatch[1] || hmsMatch[2] || hmsMatch[3])) {
    const hours = hmsMatch[1] ? parseInt(hmsMatch[1], 10) : 0;
    const minutes = hmsMatch[2] ? parseInt(hmsMatch[2], 10) : 0;
    const secs = hmsMatch[3] ? parseFloat(hmsMatch[3]) : 0;
    return hours * 3600 + minutes * 60 + secs;
  }
  return NaN;
}

/**
 * Intercepts same-video comment/description timestamp clicks while mini-player
 * is active so seeking happens in-place without closing the mini-player.
 *
 * @param {MouseEvent} e
 * @returns {void}
 */
function onMiniPlayerTimestampClick(e) {
  if (!state.miniPlayerActive || !isMasterEnabled() || !state.settings.miniPlayerEnabled) return;
  if (!e || e.defaultPrevented) return;
  if (typeof e.button === "number" && e.button !== 0) return;
  if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;

  const target = e.target instanceof Element ? e.target : null;
  if (!target) return;
  const anchor = /** @type {HTMLAnchorElement | null} */ (
    target.tagName === "A"
      ? target
      : typeof target.closest === "function"
        ? target.closest("a")
        : null
  );
  if (!anchor) return;
  const anchorTarget =
    anchor.target || (typeof anchor.getAttribute === "function" ? anchor.getAttribute("target") : "");
  if (anchorTarget === "_blank") return;

  const href =
    anchor.href || (typeof anchor.getAttribute === "function" ? anchor.getAttribute("href") : "") || "";
  if (!href || !href.includes("/watch")) return;

  const currentVideoId = state.currentVideoId || new URLSearchParams(location.search).get("v");
  if (!currentVideoId) return;

  let seconds = NaN;
  try {
    const parsedUrl = new URL(href, location.origin || "https://www.youtube.com");
    if (parsedUrl.pathname !== "/watch") return;
    if (parsedUrl.searchParams.get("v") !== currentVideoId) return;
    const tVal = parsedUrl.searchParams.get("t") || parsedUrl.searchParams.get("start");
    seconds = parseYouTubeTimeParam(tVal);
  } catch (_) {
    if (!href.includes(`v=${currentVideoId}`)) return;
    const timeMatch = href.match(/[?&](?:t|start)=([^&#]+)/);
    seconds = timeMatch ? parseYouTubeTimeParam(timeMatch[1]) : NaN;
  }

  if (!Number.isFinite(seconds) || seconds < 0) return;

  if (typeof e.preventDefault === "function") e.preventDefault();
  if (typeof e.stopImmediatePropagation === "function") e.stopImmediatePropagation();

  const player = getPlayer();
  const video = getVideo();
  if (player && typeof player.seekTo === "function") {
    try {
      player.seekTo(seconds, true);
    } catch (_) {}
  }
  if (video) {
    video.currentTime = seconds;
  }
}

/**
 * Attaches passive scroll, resize, fullscreen, and timestamp-click listeners for
 * the mini-player. Defers injecting mini-player CSS until first activation.
 *
 * @returns {void}
 */
export function setupMiniPlayer() {
  if (!isMasterEnabled() || !state.settings.miniPlayerEnabled) return;
  if (miniPlayerScrollBound) return;

  document.addEventListener("scroll", onMiniPlayerScroll, { passive: true });
  window.addEventListener("resize", onMiniPlayerWindowResize, { passive: true });
  document.addEventListener("fullscreenchange", onMiniPlayerFullscreenChange);
  document.addEventListener("click", onMiniPlayerTimestampClick, true);
  miniPlayerScrollBound = true;
}

/**
 * Resolves the active visible flow container hosting ytd-player.
 *
 * @param {HTMLElement} ytdPlayer
 * @returns {HTMLElement | null}
 */
function getPlayerFlowAnchor(ytdPlayer) {
  /**
   * @param {HTMLElement | null} el
   * @returns {boolean}
   */
  const isVisible = (el) => {
    if (!el) return false;
    if (typeof el.offsetHeight === "number") {
      return el.offsetHeight > 0;
    }
    if (typeof window.getComputedStyle === "function") {
      const style = window.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") return false;
    }
    return true;
  };

  if (
    state.miniPlayerActive &&
    state._miniPlayerAnchor &&
    (typeof state._miniPlayerAnchor.contains !== "function" ||
      state._miniPlayerAnchor.contains(ytdPlayer)) &&
    isVisible(state._miniPlayerAnchor)
  ) {
    return state._miniPlayerAnchor;
  }

  const player = getPlayerHostEl();
  const fullBleed = getFullBleedHostEl();

  if (player && player.contains(ytdPlayer) && isVisible(player)) return player;
  if (fullBleed && fullBleed.contains(ytdPlayer) && isVisible(fullBleed)) return fullBleed;
  if (isVisible(fullBleed)) return fullBleed;
  if (isVisible(player)) return player;

  const placeholder = document.getElementById("yt-adjust-player-placeholder");
  if (placeholder && isVisible(placeholder)) return placeholder;

  return ytdPlayer.parentElement || null;
}

/**
 * O(1) zero-reflow scroll handler for the floating mini-player.
 * Measures the anchor's document bottom ONCE to derive _triggerThresholdY, then
 * evaluates every subsequent scroll tick using pure arithmetic (0 DOM queries,
 * 0 getBoundingClientRect() reflows). Falls back cleanly when window.scrollY is
 * absent in synthetic VM test harnesses.
 *
 * @returns {void}
 */
export function onMiniPlayerScroll() {
  if (!isMasterEnabled() || !state.settings.miniPlayerEnabled) return;
  if (!isWatchPage()) {
    if (state.miniPlayerActive) deactivateMiniPlayer();
    return;
  }

  if (document.fullscreenElement) {
    if (state.miniPlayerActive) deactivateMiniPlayer();
    return;
  }

  const hasScrollY = typeof window !== "undefined" && typeof window.scrollY === "number";
  const scrollY = hasScrollY ? window.scrollY : -1;

  // O(1) fast-path: near top of page while inactive
  if (!state.miniPlayerActive && !state.miniPlayerDismissed && hasScrollY && scrollY < 40) {
    return;
  }

  // O(1) fast-path: deep in comments while active
  if (state.miniPlayerActive && hasScrollY && scrollY > 1400) {
    return;
  }

  // O(1) cached threshold path: 0 DOM queries and 0 forced layouts per scroll frame
  if (hasScrollY && _triggerThresholdY !== null && _triggerThresholdY > 0) {
    const projectedBottom = _triggerThresholdY + 56 - scrollY;
    if (projectedBottom < 56) {
      if (!state.miniPlayerDismissed && !state.miniPlayerActive && !document.pictureInPictureElement) {
        activateMiniPlayer();
      }
    } else if (projectedBottom >= 80) {
      if (state.miniPlayerActive) {
        deactivateMiniPlayer();
      }
      state.miniPlayerDismissed = false;
    }
    return;
  }

  const ytdPlayer = getYtdPlayer();
  if (!ytdPlayer) return;

  if (state.miniPlayerActive) {
    syncMiniPlayerTheaterToggle(ytdPlayer);
  }

  const refElement = getPlayerFlowAnchor(ytdPlayer);
  if (!refElement) return;

  const rect = refElement.getBoundingClientRect();
  if (rect.height === 0 && rect.bottom === 0) return;

  // Cache threshold when running in a real scrollable viewport
  if (hasScrollY && rect.height > 0) {
    const docThreshold = Math.round(rect.bottom + scrollY - 56);
    if (docThreshold > 0) {
      _triggerThresholdY = docThreshold;
    }
  }

  if (rect.bottom < 56) {
    if (!state.miniPlayerDismissed && !state.miniPlayerActive && !document.pictureInPictureElement) {
      activateMiniPlayer();
    }
  } else if (rect.bottom >= 80) {
    if (state.miniPlayerActive) {
      deactivateMiniPlayer();
    }
    state.miniPlayerDismissed = false;
  }
}

/**
 * Scrolls smoothly back to the top of the watch page and exits mini-player.
 *
 * @returns {void}
 */
export function scrollBackToVideo() {
  state.miniPlayerDismissed = false;
  if (state.miniPlayerActive) {
    deactivateMiniPlayer();
  }
  if (typeof window !== "undefined" && typeof window.scrollTo === "function") {
    try {
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (_) {
      window.scrollTo(0, 0);
    }
  }
}

/**
 * Applies in-place floating mini-player styling without DOM reparenting.
 * Batches all layout reads before DOM/style writes to avoid interleaved reflows.
 *
 * @returns {void}
 */
export function activateMiniPlayer() {
  if (state.miniPlayerActive) return;
  if (!isWatchPage()) return;
  if (document.fullscreenElement) return;

  const ytdPlayer = getYtdPlayer();
  if (!ytdPlayer || !ytdPlayer.parentElement) return;

  const playerContainer = ytdPlayer.parentElement;
  const player = getPlayerHostEl();
  const fullBleed = getFullBleedHostEl();
  const moviePlayer = getPlayer();
  const container = /** @type {HTMLElement | null} */ (
    document.querySelector(".html5-video-container")
  );
  const video = getVideo();

  // --- READ PHASE (all layout reads grouped before any DOM/style writes) ---
  const playerStyle =
    player && typeof window.getComputedStyle === "function"
      ? window.getComputedStyle(player)
      : null;
  const isStandardPlayer = Boolean(
    player &&
      player.contains(ytdPlayer) &&
      playerStyle?.display !== "none" &&
      (player.offsetHeight > 0 || player.offsetHeight === undefined)
  );
  const playerOuter = isStandardPlayer
    ? /** @type {HTMLElement | null} */ (document.querySelector("#player-container-outer"))
    : null;
  const playerFullBleed = /** @type {HTMLElement | null} */ (
    document.querySelector("#player-full-bleed-container")
  );
  const playerTheater = /** @type {HTMLElement | null} */ (
    document.querySelector("#player-theater-container")
  );

  const ytdRect = ytdPlayer.getBoundingClientRect();
  const playerRect = isStandardPlayer && player ? player.getBoundingClientRect() : null;
  const fullBleedRect = !isStandardPlayer && fullBleed ? fullBleed.getBoundingClientRect() : null;
  const height =
    playerRect && playerRect.height > 0
      ? playerRect.height
      : fullBleedRect && fullBleedRect.height > 0
        ? ytdRect.height > 0
          ? Math.min(fullBleedRect.height, ytdRect.height)
          : fullBleedRect.height
        : ytdRect.height > 0
          ? ytdRect.height
          : ytdPlayer.offsetHeight || 560;

  // Snapshot pre-existing inline styles before mutation
  state._savedLayoutStyles = {
    playerMinHeight: player ? player.style.minHeight : "",
    playerPosition: player ? player.style.position : "",
    playerZIndex: player ? player.style.zIndex : "",
    playerOuterMinHeight: playerOuter ? playerOuter.style.minHeight : "",
    playerContainerMinHeight: playerContainer ? playerContainer.style.minHeight : "",
    playerContainerPosition: playerContainer ? playerContainer.style.position : "",
    playerContainerZIndex: playerContainer ? playerContainer.style.zIndex : "",
    fullBleedMinHeight: fullBleed ? fullBleed.style.minHeight : "",
    fullBleedPosition: fullBleed ? fullBleed.style.position : "",
    fullBleedZIndex: fullBleed ? fullBleed.style.zIndex : "",
    playerFullBleedMinHeight: playerFullBleed ? playerFullBleed.style.minHeight : "",
    playerTheaterMinHeight: playerTheater ? playerTheater.style.minHeight : "",
  };

  if (moviePlayer && !state._savedMoviePlayerStyles) {
    state._savedMoviePlayerStyles = {
      width: moviePlayer.style.width || "",
      height: moviePlayer.style.height || "",
    };
  }
  if (container && !state._savedContainerStyles) {
    state._savedContainerStyles = {
      width: container.style.width || "",
      height: container.style.height || "",
    };
  }
  if (video && !state._savedVideoStyles) {
    state._savedVideoStyles = {
      width: video.style.width || "",
      height: video.style.height || "",
      left: video.style.left || "",
      top: video.style.top || "",
      objectFit: video.style.objectFit || "",
    };
  }

  // --- WRITE PHASE ---
  ensureUiStyles();
  ensureVideoContainerStyles();

  if (isStandardPlayer) {
    if (player) {
      player.style.minHeight = `${height}px`;
      player.style.position = "relative";
      player.style.zIndex = "9999";
    }
    if (playerOuter) {
      playerOuter.style.minHeight = `${height}px`;
    }
    state._miniPlayerAnchor = player;
  } else if (fullBleed) {
    fullBleed.style.minHeight = `${height}px`;
    fullBleed.style.position = "relative";
    fullBleed.style.zIndex = "9999";
    state._miniPlayerAnchor = fullBleed;
  } else {
    state._miniPlayerAnchor = playerContainer;
  }

  if (playerContainer) {
    playerContainer.style.minHeight = `${height}px`;
    playerContainer.style.zIndex = "9999";
  }

  let placeholder = document.getElementById("yt-adjust-player-placeholder");
  if (!placeholder && ytdPlayer.parentElement) {
    placeholder = document.createElement("div");
    placeholder.id = "yt-adjust-player-placeholder";
    Object.assign(placeholder.style, {
      width: "100%",
      height: `${height}px`,
      display: "block",
      boxSizing: "border-box",
      pointerEvents: "none",
      visibility: "hidden",
    });
    ytdPlayer.parentElement.insertBefore(placeholder, ytdPlayer);
  }

  // CSS [data-yt-adjust-mini="true"] carries floating geometry, hairline border, shadow & GPU layer;
  // keep minimal position/zIndex properties synced on ytdPlayer.style for direct style inspection.
  ytdPlayer.style.position = "fixed";
  ytdPlayer.style.zIndex = "9999";
  if (typeof ytdPlayer.setAttribute === "function") {
    ytdPlayer.setAttribute("data-yt-adjust-mini", "true");
  }

  if (moviePlayer) {
    if (typeof moviePlayer.setAttribute === "function") {
      moviePlayer.setAttribute("data-yt-adjust-mini", "true");
    }
    moviePlayer.style.width = "100%";
    moviePlayer.style.height = "100%";
  }

  if (container) {
    container.style.width = "100%";
    container.style.height = "100%";
  }

  if (video) {
    Object.assign(video.style, {
      width: "100%",
      height: "100%",
      left: "0px",
      top: "0px",
      objectFit: "contain",
    });
  }

  // Hover/focus-revealed corner controls: Back to video (up arrow) + Close (X)
  if (!document.getElementById("yt-adjust-mp-controls")) {
    const controls = document.createElement("div");
    controls.id = "yt-adjust-mp-controls";

    const topBtn = document.createElement("button");
    topBtn.id = "yt-adjust-mp-top";
    topBtn.className = "yt-adjust-mp-btn";
    topBtn.type = "button";
    topBtn.setAttribute("aria-label", "Back to video");
    topBtn.title = "Back to video";
    topBtn.appendChild(createSvgIcon(14, [{ attrs: { d: "M12 19V5M5 12l7-7 7 7" } }], { strokeWidth: "2.4" }));
    topBtn.addEventListener("click", scrollBackToVideo);

    const closeBtn = document.createElement("button");
    closeBtn.id = "yt-adjust-mp-close";
    closeBtn.className = "yt-adjust-mp-btn";
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "Close mini-player");
    closeBtn.title = "Close mini-player";
    closeBtn.appendChild(
      createSvgIcon(14, [{ attrs: { d: "M18 6L6 18" } }, { attrs: { d: "M6 6l12 12" } }], { strokeWidth: "2.4" })
    );
    closeBtn.addEventListener("click", () => {
      state.miniPlayerDismissed = true;
      deactivateMiniPlayer();
    });

    controls.appendChild(topBtn);
    controls.appendChild(closeBtn);
    ytdPlayer.appendChild(controls);
  }

  state.miniPlayerActive = true;

  if (moviePlayer && typeof moviePlayer.setInternalSize === "function") {
    try {
      moviePlayer.setInternalSize();
    } catch (_) {}
  }

  ensureSizeButtonVisible();
  debugLog("Mini-player activated");
}

/**
 * Ensures restored video and #movie_player never exceed their active container bounds.
 *
 * @param {HTMLElement} ytdPlayer
 * @param {HTMLElement | null} moviePlayer
 * @param {HTMLVideoElement | null} video
 * @param {Record<string, string> | null | undefined} savedVideoStyles
 * @param {Record<string, string> | null | undefined} savedMoviePlayerStyles
 * @returns {void}
 */
function enforcePlayerContainment(
  ytdPlayer,
  moviePlayer,
  video,
  savedVideoStyles,
  savedMoviePlayerStyles
) {
  if (!video) return;

  const player = getPlayerHostEl();
  const fullBleed = getFullBleedHostEl();
  const isStandard = Boolean(
    player && player.contains(ytdPlayer) && (player.clientHeight > 0 || player.offsetHeight > 0)
  );
  const anchorEl = isStandard
    ? player
    : fullBleed && (fullBleed.clientHeight > 0 || fullBleed.offsetHeight > 0)
      ? fullBleed
      : ytdPlayer.parentElement || player || fullBleed;

  const cWidth = anchorEl ? anchorEl.clientWidth || anchorEl.offsetWidth || 0 : 0;
  const cHeight = anchorEl ? anchorEl.clientHeight || anchorEl.offsetHeight || 0 : 0;
  if (!(cWidth > 0 && cHeight > 0)) return;

  if (moviePlayer && moviePlayer.style.height) {
    const mpH = parseFloat(moviePlayer.style.height);
    if (!Number.isNaN(mpH) && mpH > cHeight + 2) {
      const savedMpHeightStr = savedMoviePlayerStyles?.height || "";
      const savedMpH = savedMpHeightStr ? parseFloat(savedMpHeightStr) : NaN;
      moviePlayer.style.height =
        !Number.isNaN(savedMpH) && savedMpH <= cHeight + 2 ? savedMpHeightStr : "";
    }
  }

  const curW = parseFloat(video.style.width);
  const curH = parseFloat(video.style.height);
  const exceedsContainer =
    (!Number.isNaN(curH) && curH > cHeight + 2) || (!Number.isNaN(curW) && curW > cWidth + 2);
  const missingPixelDims =
    !savedVideoStyles &&
    (Number.isNaN(curW) ||
      Number.isNaN(curH) ||
      video.style.width.endsWith("%") ||
      video.style.height.endsWith("%"));

  if (exceedsContainer || missingPixelDims) {
    const videoAspect =
      video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : 16 / 9;
    let fitW = cWidth;
    let fitH = Math.round(cWidth / videoAspect);
    if (fitH > cHeight) {
      fitH = cHeight;
      fitW = Math.round(cHeight * videoAspect);
    }
    video.style.width = `${fitW}px`;
    video.style.height = `${fitH}px`;
    video.style.left = `${Math.max(0, Math.round((cWidth - fitW) / 2))}px`;
    video.style.top = `${Math.max(0, Math.round((cHeight - fitH) / 2))}px`;
    video.style.objectFit = savedVideoStyles?.objectFit || "contain";
  }
}

/**
 * Restores ytd-player in-place and clears mini-player styles cleanly in a single
 * batched write pass followed by one player layout recalc.
 *
 * @returns {void}
 */
export function deactivateMiniPlayer() {
  if (!state.miniPlayerActive) return;
  state.miniPlayerActive = false;

  const savedVideoStyles = state._savedVideoStyles;
  const savedContainerStyles = state._savedContainerStyles;
  const savedMoviePlayerStyles = state._savedMoviePlayerStyles;
  const savedLayoutStyles = state._savedLayoutStyles;

  state._savedVideoStyles = null;
  state._savedContainerStyles = null;
  state._savedMoviePlayerStyles = null;
  state._savedLayoutStyles = null;

  const ytdPlayer = getYtdPlayer();
  if (ytdPlayer) {
    if (typeof ytdPlayer.removeAttribute === "function") {
      ytdPlayer.removeAttribute("data-yt-adjust-mini");
    }
    ytdPlayer.style.position = "";
    ytdPlayer.style.zIndex = "";

    const playerContainer = ytdPlayer.parentElement;
    if (playerContainer) {
      playerContainer.style.minHeight = savedLayoutStyles?.playerContainerMinHeight || "";
      playerContainer.style.position = savedLayoutStyles?.playerContainerPosition || "";
      playerContainer.style.zIndex = savedLayoutStyles?.playerContainerZIndex || "";
    }

    const player = getPlayerHostEl();
    if (player) {
      player.style.minHeight = savedLayoutStyles?.playerMinHeight || "";
      player.style.position = savedLayoutStyles?.playerPosition || "";
      player.style.zIndex = savedLayoutStyles?.playerZIndex || "";
    }

    const playerOuter = /** @type {HTMLElement | null} */ (
      document.querySelector("#player-container-outer")
    );
    if (playerOuter) {
      playerOuter.style.minHeight = savedLayoutStyles?.playerOuterMinHeight || "";
    }

    const fullBleed = getFullBleedHostEl();
    if (fullBleed) {
      fullBleed.style.position = savedLayoutStyles?.fullBleedPosition || "";
      fullBleed.style.zIndex = savedLayoutStyles?.fullBleedZIndex || "";
      fullBleed.style.minHeight = savedLayoutStyles?.fullBleedMinHeight || "";
    }

    const playerFullBleed = /** @type {HTMLElement | null} */ (
      document.querySelector("#player-full-bleed-container")
    );
    if (playerFullBleed && playerFullBleed !== fullBleed && playerFullBleed !== playerContainer) {
      playerFullBleed.style.minHeight = savedLayoutStyles?.playerFullBleedMinHeight || "";
    }

    const playerTheater = /** @type {HTMLElement | null} */ (
      document.querySelector("#player-theater-container")
    );
    if (playerTheater && playerTheater !== fullBleed && playerTheater !== playerContainer) {
      playerTheater.style.minHeight = savedLayoutStyles?.playerTheaterMinHeight || "";
    }

    state._miniPlayerAnchor = null;

    const placeholder = document.getElementById("yt-adjust-player-placeholder");
    if (placeholder) placeholder.remove();

    const container = /** @type {HTMLElement | null} */ (
      document.querySelector(".html5-video-container")
    );
    if (container) {
      container.style.width = savedContainerStyles?.width || "";
      container.style.height = savedContainerStyles?.height || "";
    }

    const moviePlayer = getPlayer();
    if (moviePlayer) {
      if (typeof moviePlayer.removeAttribute === "function") {
        moviePlayer.removeAttribute("data-yt-adjust-mini");
      }
      moviePlayer.style.width = savedMoviePlayerStyles?.width || "";
      moviePlayer.style.height = savedMoviePlayerStyles?.height || "";
    }

    const video = getVideo();
    if (video) {
      if (savedVideoStyles && savedVideoStyles.width && savedVideoStyles.height) {
        video.style.width = savedVideoStyles.width;
        video.style.height = savedVideoStyles.height;
        video.style.left = savedVideoStyles.left;
        video.style.top = savedVideoStyles.top;
        video.style.objectFit = savedVideoStyles.objectFit;
      } else {
        video.style.width = "";
        video.style.height = "";
        video.style.left = "";
        video.style.top = "";
        video.style.objectFit = "";
      }
    }

    // Prefer targeted moviePlayer.setInternalSize() over full-page synthetic window resize
    if (moviePlayer && typeof moviePlayer.setInternalSize === "function") {
      try {
        moviePlayer.setInternalSize();
      } catch (_) {}
    } else if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
      isInternalResizeDispatch = true;
      try {
        const resizeEvt = typeof Event === "function" ? new Event("resize") : null;
        if (resizeEvt) window.dispatchEvent(resizeEvt);
      } catch (_) {
      } finally {
        isInternalResizeDispatch = false;
      }
    }

    enforcePlayerContainment(
      ytdPlayer,
      moviePlayer,
      video,
      savedVideoStyles,
      savedMoviePlayerStyles
    );
  }

  const controls = document.getElementById("yt-adjust-mp-controls");
  if (controls) controls.remove();
  const closeBtn = document.getElementById("yt-adjust-mp-close");
  if (closeBtn) closeBtn.remove();

  ensureSizeButtonVisible();
}

/**
 * Removes all mini-player listeners and cleans up active mini-player UI.
 *
 * @returns {void}
 */
export function teardownMiniPlayer() {
  invalidateMiniPlayerThreshold();
  if (miniPlayerScrollBound) {
    document.removeEventListener("scroll", onMiniPlayerScroll);
    window.removeEventListener("resize", onMiniPlayerWindowResize);
    document.removeEventListener("fullscreenchange", onMiniPlayerFullscreenChange);
    document.removeEventListener("click", onMiniPlayerTimestampClick, true);
    miniPlayerScrollBound = false;
  }
  deactivateMiniPlayer();
  const placeholder = document.getElementById("yt-adjust-player-placeholder");
  if (placeholder) placeholder.remove();
  state.miniPlayerDismissed = false;
}
