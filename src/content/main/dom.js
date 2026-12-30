// =============================================================================
// YT Adjust — Connected-Node DOM Caches, SVG Helper & Lazy CSS (v2.6.0)
// =============================================================================
// Eliminates redundant DOM traversals on hot paths and keeps stylesheets lazy:
// - UI styles inject once only when a watch-page overlay or control mounts.
// - Mini-player CSS injects once only when the user actually activates mini-player,
//   using :is(ytd-player, #movie_player) (Chrome 111+) to halve selector count.
// - All DOM nodes are constructed programmatically for YouTube TrustedHTML CSP.
// - CSS rules use compile-time folded string lines so esbuild emits zero wasted
//   indentation bytes while keeping source easy to read and maintain.
// =============================================================================

import { TOAST_DURATION_MS } from "./state.js";

const SVG_NS = "http://www.w3.org/2000/svg";

/** @type {YouTubePlayerElement | null} */
let _cachedMoviePlayer = null;
/** @type {HTMLElement | null} */
let _cachedYtdPlayer = null;
/** @type {HTMLVideoElement | null} */
let _cachedVideo = null;
/** @type {HTMLElement | null} */
let _cachedPlayerEl = null;
/** @type {HTMLElement | null} */
let _cachedFullBleedEl = null;
/** @type {HTMLElement | null} */
let _cachedWatchFlexy = null;

/**
 * Invalidates all cached DOM element references on SPA navigation so stale
 * detached nodes are never retained across watch sessions.
 *
 * @returns {void}
 */
export function clearDomCaches() {
  _cachedMoviePlayer = null;
  _cachedYtdPlayer = null;
  _cachedVideo = null;
  _cachedPlayerEl = null;
  _cachedFullBleedEl = null;
  _cachedWatchFlexy = null;
}

/**
 * Retrieves the YouTube player container element (#movie_player) via connected cache.
 *
 * @returns {YouTubePlayerElement | null}
 */
export function getPlayer() {
  if (
    _cachedMoviePlayer &&
    _cachedMoviePlayer.isConnected !== false &&
    _cachedMoviePlayer.parentElement &&
    _cachedMoviePlayer.id === "movie_player"
  ) {
    return _cachedMoviePlayer;
  }
  _cachedMoviePlayer = /** @type {YouTubePlayerElement | null} */ (
    document.getElementById("movie_player")
  );
  return _cachedMoviePlayer;
}

/**
 * Returns the cached standard layout #player host container when connected.
 *
 * @returns {HTMLElement | null}
 */
export function getPlayerHostEl() {
  if (_cachedPlayerEl && _cachedPlayerEl.isConnected !== false && _cachedPlayerEl.parentElement) {
    return _cachedPlayerEl;
  }
  _cachedPlayerEl = /** @type {HTMLElement | null} */ (document.querySelector("#player"));
  return _cachedPlayerEl;
}

/**
 * Returns the cached theater/full-bleed host container when connected.
 *
 * @returns {HTMLElement | null}
 */
export function getFullBleedHostEl() {
  if (
    _cachedFullBleedEl &&
    _cachedFullBleedEl.isConnected !== false &&
    _cachedFullBleedEl.parentElement
  ) {
    return _cachedFullBleedEl;
  }
  _cachedFullBleedEl = /** @type {HTMLElement | null} */ (
    document.querySelector("#full-bleed-container") ||
      document.querySelector("#player-full-bleed-container") ||
      document.querySelector("#player-theater-container")
  );
  return _cachedFullBleedEl;
}

/**
 * Returns the cached ytd-watch-flexy element when connected.
 *
 * @returns {HTMLElement | null}
 */
export function getWatchFlexyEl() {
  if (
    _cachedWatchFlexy &&
    _cachedWatchFlexy.isConnected !== false &&
    _cachedWatchFlexy.parentElement
  ) {
    return _cachedWatchFlexy;
  }
  _cachedWatchFlexy = /** @type {HTMLElement | null} */ (document.querySelector("ytd-watch-flexy"));
  return _cachedWatchFlexy;
}

/**
 * Returns the ytd-player custom element containing #movie_player.
 *
 * @returns {HTMLElement | null}
 */
export function getYtdPlayer() {
  const moviePlayer = getPlayer();
  if (!moviePlayer) {
    _cachedYtdPlayer = null;
    return null;
  }
  if (
    _cachedYtdPlayer &&
    _cachedYtdPlayer.isConnected !== false &&
    _cachedYtdPlayer.parentElement &&
    (typeof _cachedYtdPlayer.contains === "function"
      ? _cachedYtdPlayer.contains(moviePlayer)
      : moviePlayer.closest("ytd-player") === _cachedYtdPlayer)
  ) {
    return _cachedYtdPlayer;
  }
  _cachedYtdPlayer = /** @type {HTMLElement | null} */ (moviePlayer.closest("ytd-player"));
  return _cachedYtdPlayer;
}

/**
 * Retrieves the active HTML5 video element within the YouTube player.
 *
 * @returns {HTMLVideoElement | null}
 */
export function getVideo() {
  const player = getPlayer();
  if (
    _cachedVideo &&
    _cachedVideo.isConnected !== false &&
    _cachedVideo.parentElement &&
    (!player || _cachedVideo.closest("#movie_player") === player)
  ) {
    return _cachedVideo;
  }
  if (!player) {
    _cachedVideo = /** @type {HTMLVideoElement | null} */ (
      document.querySelector("video.html5-main-video") || document.querySelector("video")
    );
    return _cachedVideo;
  }
  _cachedVideo = /** @type {HTMLVideoElement | null} */ (
    player.querySelector("video.html5-main-video") ||
      player.querySelector("video") ||
      document.querySelector("video")
  );
  return _cachedVideo;
}

/**
 * Checks whether the player is currently showing a pre-roll or mid-roll ad.
 *
 * @returns {boolean}
 */
export function isAdPlaying() {
  const player = getPlayer();
  if (!player) return false;
  if (player.classList && typeof player.classList.contains === "function") {
    return player.classList.contains("ad-showing") || player.classList.contains("ad-interrupting");
  }
  if (typeof player.className === "string" && player.className.includes("ad-")) {
    return (
      player.className.includes("ad-showing") || player.className.includes("ad-interrupting")
    );
  }
  return false;
}

/**
 * Checks whether the active YouTube player is streaming a live broadcast.
 *
 * @returns {boolean}
 */
export function isLiveStream() {
  const player = getPlayer();
  if (!player) return false;
  if (typeof player.getVideoData === "function") {
    try {
      const data = player.getVideoData();
      if (data && data.isLive) return true;
    } catch (_) {}
  }
  if (typeof player.querySelector === "function") {
    if (player.querySelector(".ytp-live")) return true;
  }
  return false;
}

/**
 * Returns true if a video element belongs to an inline hover thumbnail preview.
 *
 * @param {HTMLVideoElement | Element | null} target
 * @returns {boolean}
 */
export function isInlinePreviewVideo(target) {
  return Boolean(
    target &&
      typeof target.closest === "function" &&
      target.closest("ytd-video-preview, #inline-preview-player, ytd-MovingThumbnailRenderer")
  );
}

/**
 * Builds a TrustedHTML-safe SVG icon programmatically with minimal boilerplate.
 *
 * @param {number} size
 * @param {Array<{ tag?: "path" | "circle"; attrs: Record<string, string>; id?: string; hidden?: boolean }>} shapes
 * @param {{ strokeWidth?: string; className?: string }} [opts]
 * @returns {SVGElement}
 */
export function createSvgIcon(size, shapes, opts) {
  const svg = document.createElementNS(SVG_NS, "svg");
  const s = String(size);
  svg.setAttribute("width", s);
  svg.setAttribute("height", s);
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  if (opts?.strokeWidth) svg.setAttribute("stroke-width", opts.strokeWidth);
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  if (opts?.className) svg.setAttribute("class", opts.className);
  svg.setAttribute("aria-hidden", "true");

  for (let i = 0; i < shapes.length; i++) {
    const spec = shapes[i];
    const node = document.createElementNS(SVG_NS, spec.tag || "path");
    if (spec.id) node.id = spec.id;
    const entries = Object.entries(spec.attrs);
    for (let j = 0; j < entries.length; j++) {
      node.setAttribute(entries[j][0], entries[j][1]);
    }
    if (spec.hidden) node.style.display = "none";
    svg.appendChild(node);
  }
  return svg;
}

/**
 * Appends a <style> tag safely into document head/root once per ID.
 *
 * @param {string} id
 * @param {string} cssText
 * @returns {void}
 */
function injectStyleOnce(id, cssText) {
  if (document.getElementById(id)) return;
  const style = document.createElement("style");
  style.id = id;
  style.textContent = cssText;
  const target = document.head || document.documentElement || document.body;
  if (target && typeof target.appendChild === "function") {
    target.appendChild(style);
  }
}

/**
 * Injects the shared YT Adjust on-page UI stylesheet lazily once per document.
 *
 * @returns {void}
 */
export function ensureUiStyles() {
  injectStyleOnce(
    "yt-adjust-ui-styles",
    ".ytp-progress-bar-container:hover #yt-adjust-seekbar-overlay>div{transform:scaleY(1.4)!important;opacity:.95!important}" +
      "#yt-adjust-volume-overlay,#yt-adjust-speed-overlay{position:absolute;top:10%;left:50%;transform:translateX(-50%);background:rgba(15,15,15,.78);border:1px solid rgba(255,255,255,.1);border-radius:9999px;padding:8px 18px;color:#f1f1f1;font-family:\"YouTube Noto\",Roboto,Arial,Helvetica,sans-serif;font-size:15px;font-weight:500;font-variant-numeric:tabular-nums;letter-spacing:0;z-index:99999;pointer-events:none;display:flex;flex-direction:column;align-items:center;gap:5px;min-width:78px;opacity:0;contain:layout style paint;transition:opacity .14s cubic-bezier(.23,1,.32,1)}" +
      "#yt-adjust-volume-overlay.yt-adjust-hud-visible,#yt-adjust-speed-overlay.yt-adjust-hud-visible{opacity:1}" +
      ".yt-adjust-hud-row{display:flex;align-items:center;gap:6px;line-height:1.1}" +
      ".yt-adjust-hud-icon{color:#f1f1f1;opacity:.92;flex-shrink:0}" +
      ".yt-adjust-hud-boost-tag{display:none;font-size:10px;font-weight:600;letter-spacing:.02em;padding:1px 5px;border-radius:9999px;background:rgba(255,0,51,.24);color:#ff6b6b}" +
      "#yt-adjust-volume-overlay.yt-adjust-hud-boosted .yt-adjust-hud-boost-tag{display:inline-block}" +
      ".yt-adjust-hud-track{width:76px;height:3px;background:rgba(255,255,255,.22);border-radius:9999px;overflow:hidden}" +
      "#yt-adjust-volume-bar{width:100%;height:100%;background:#f1f1f1;border-radius:9999px;transform-origin:left center;transform:scaleX(0);transition:transform .08s cubic-bezier(.23,1,.32,1),background-color .12s ease}" +
      "#yt-adjust-volume-bar.yt-adjust-bar-boosted{background:#ff0033}" +
      "@keyframes yt-adj-toast-countdown{from{transform:scaleX(1)}to{transform:scaleX(0)}}" +
      ".yt-adjust-toast{position:absolute;bottom:62px;right:16px;background:rgba(24,24,24,.95);color:#f1f1f1;border:1px solid rgba(255,255,255,.1);border-radius:8px;padding:9px 10px 11px 14px;font-size:13px;font-family:\"YouTube Noto\",Roboto,Arial,Helvetica,sans-serif;font-weight:400;font-variant-numeric:tabular-nums;z-index:9999;opacity:0;transform:translateY(6px);display:flex;align-items:center;gap:9px;overflow:hidden;box-shadow:0 4px 16px rgba(0,0,0,.48);contain:layout style paint;transition:opacity .16s cubic-bezier(.23,1,.32,1),transform .16s cubic-bezier(.23,1,.32,1)}" +
      ".yt-adjust-toast::before{content:\"\";width:8px;height:8px;border-radius:50%;flex-shrink:0;background:var(--yt-adj-accent,#22c55e)}" +
      `.yt-adjust-toast-progress{position:absolute;left:0;right:0;bottom:0;height:2px;background:var(--yt-adj-accent,#22c55e);opacity:.85;transform-origin:left center;animation:yt-adj-toast-countdown ${TOAST_DURATION_MS}ms linear forwards;pointer-events:none}` +
      ".yt-adjust-toast:hover .yt-adjust-toast-progress,.yt-adjust-toast:focus-within .yt-adjust-toast-progress{animation-play-state:paused}" +
      ".yt-adjust-toast-undo{background:transparent;color:#3ea6ff;border:none;border-radius:18px;padding:5px 10px;font-size:13px;font-weight:500;font-family:inherit;cursor:pointer;pointer-events:auto;line-height:1.2;transition:background-color .14s ease}" +
      ".yt-adjust-toast-undo:hover{background:rgba(62,166,255,.16)}" +
      ".yt-adjust-toast-undo:focus-visible{outline:2px solid #3ea6ff;outline-offset:1px}" +
      "#yt-adjust-speed-btn{display:inline-flex;align-items:center;justify-content:center;width:40px;min-width:40px;height:40px;padding:0;gap:0;background:none;border:none;cursor:pointer;color:#f1f1f1;opacity:.9;vertical-align:middle;border-radius:20px;transition:opacity .14s ease}" +
      "#yt-adjust-speed-btn:hover{opacity:1!important}" +
      "#yt-adjust-speed-btn.yt-adjust-speed-active{width:auto;min-width:44px;padding:0 7px;gap:4px;opacity:1;color:#fff}" +
      "#yt-adjust-speed-btn::before{width:calc(100% + 4px)!important;height:calc(var(--yt-delhi-pill-height,48px) - 8px)!important;left:50%!important;top:50%!important;transform:translate(-50%,-50%)!important;border-radius:20px!important}" +
      "#yt-adjust-speed-badge{display:none;font-size:13px;font-weight:500;font-variant-numeric:tabular-nums;font-family:\"YouTube Noto\",Roboto,Arial,Helvetica,sans-serif;line-height:1;pointer-events:none;color:inherit}" +
      "#yt-adjust-speed-btn.yt-adjust-speed-active #yt-adjust-speed-badge{display:inline}" +
      "#yt-adjust-boost-btn{cursor:pointer;width:36px;height:36px;border-radius:50%;background:transparent;margin:6px 0 6px 6px;display:inline-flex;align-items:center;justify-content:center;border:none;padding:0;color:rgba(255,255,255,.88);vertical-align:middle;transition:background-color .14s ease,color .14s ease}" +
      "#yt-adjust-boost-btn:hover{background:rgba(255,255,255,.12);color:#fff}" +
      "#yt-adjust-boost-btn.yt-adjust-boost-active{background:rgba(255,0,51,.22);color:#ff4e45}" +
      "#yt-adjust-boost-btn.yt-adjust-boost-active:hover{background:rgba(255,0,51,.32)}" +
      "@media(prefers-reduced-motion:reduce){#yt-adjust-volume-overlay,#yt-adjust-speed-overlay,#yt-adjust-volume-bar,.yt-adjust-toast,.yt-adjust-toast-undo,#yt-adjust-speed-btn,#yt-adjust-boost-btn,#yt-adjust-seekbar-overlay>div{transition:none!important}.yt-adjust-toast-progress{animation:none!important}}"
  );
}

/**
 * Injects mini-player CSS lazily ONLY when mini-player activates.
 *
 * @returns {void}
 */
export function ensureVideoContainerStyles() {
  injectStyleOnce(
    "yt-adjust-video-fix",
    "ytd-player[data-yt-adjust-mini=\"true\"]{position:fixed!important;top:72px!important;right:16px!important;width:480px!important;max-width:calc(100vw - 32px)!important;height:270px!important;z-index:9999!important;background-color:#000!important;border:1px solid rgba(255,255,255,.14)!important;border-radius:12px!important;box-shadow:0 8px 28px rgba(0,0,0,.58)!important;overflow:hidden!important;will-change:transform;transform:translateZ(0);backface-visibility:hidden}" +
      "#movie_player[data-yt-adjust-mini=\"true\"],ytd-player[data-yt-adjust-mini=\"true\"] #movie_player,:is(ytd-player,#movie_player)[data-yt-adjust-mini=\"true\"] .html5-video-container{width:100%!important;height:100%!important}" +
      ":is(ytd-player,#movie_player)[data-yt-adjust-mini=\"true\"] .html5-video-container video.html5-main-video{width:100%!important;height:100%!important;left:0!important;top:0!important;object-fit:contain!important}" +
      ":is(ytd-player,#movie_player)[data-yt-adjust-mini=\"true\"] :is(.branding-img-container,.branding-img,.branding-context-container,.iv-branding,.annotation-type-custom.iv-branding,.ytp-featured-watermark,.ytp-ce-element,.ytp-cards-teaser,.ytp-cards-button,.ytp-paid-content-overlay,.ytp-suggested-action,.ytp-tooltip-image,.ytp-tooltip-edu,.ytp-tooltip-title,.ytp-tooltip-bg,.ytp-fine-scrubbing-container,.ytp-storyboard-framepreview){display:none!important;opacity:0!important;pointer-events:none!important;visibility:hidden!important}" +
      ":is(ytd-player,#movie_player)[data-yt-adjust-mini=\"true\"] .ytp-chrome-bottom{width:calc(100% - 24px)!important;left:12px!important}" +
      ":is(ytd-player,#movie_player)[data-yt-adjust-mini=\"true\"] .ytp-chapter-container{display:none!important}" +
      "#yt-adjust-mp-controls{position:absolute;top:8px;right:8px;z-index:10000;display:flex;align-items:center;gap:6px;opacity:0;transition:opacity .14s cubic-bezier(.23,1,.32,1)}" +
      "ytd-player[data-yt-adjust-mini=\"true\"]:hover #yt-adjust-mp-controls,ytd-player[data-yt-adjust-mini=\"true\"]:focus-within #yt-adjust-mp-controls,#yt-adjust-mp-controls:focus-within{opacity:1}" +
      ".yt-adjust-mp-btn{background:rgba(15,15,15,.72);color:#f1f1f1;border:1px solid rgba(255,255,255,.14);border-radius:50%;width:28px;height:28px;padding:0;cursor:pointer;display:flex;align-items:center;justify-content:center;transition:background-color .14s ease}" +
      ".yt-adjust-mp-btn:hover{background:rgba(15,15,15,.94)}" +
      ".yt-adjust-mp-btn:focus-visible{outline:2px solid #3ea6ff;outline-offset:2px}" +
      "@media(prefers-reduced-motion:reduce){#yt-adjust-mp-controls,.yt-adjust-mp-btn{transition:none!important}}"
  );
}
