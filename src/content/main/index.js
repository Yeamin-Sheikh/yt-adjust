// =============================================================================
// YT Adjust — Main World Content Script Entry (v2.6.0)
// =============================================================================
// Modular MV3 MAIN-world entry bundled by esbuild into dist/main.js.
// Test hooks inside __YT_ADJUST_TEST__ are dead-code-eliminated in production.
// =============================================================================

import { EXTENSION_VERSION } from "../../shared/constants.js";
import { state } from "./state.js";
import { isAdPlaying, isLiveStream, ensureVideoContainerStyles } from "./dom.js";
import {
  applyQuality,
  setQualityViaMenu,
  isPremiumQualityOption,
  findQualityOption,
  dismissPremiumModal,
  resolveBestAvailableQuality,
} from "./quality.js";
import {
  startSegmentMonitor,
  stopSegmentMonitor,
  renderSeekbarOverlay,
  showSkipToast,
  dismissSkipToast,
} from "./sponsorblock.js";
import {
  setupVolumeGesture,
  teardownVolumeGesture,
  showVolumeOverlay,
  showSpeedOverlay,
  injectSpeedButton,
  bindSpeedVideo,
} from "./controls.js";
import {
  ensureAudioPipeline,
  toggleBoost,
  cycleBoostLevel,
  injectBoostButton,
} from "./boost.js";
import {
  setupMiniPlayer,
  teardownMiniPlayer,
  activateMiniPlayer,
  deactivateMiniPlayer,
  onMiniPlayerScroll,
  syncMiniPlayerTheaterToggle,
  ensureSizeButtonVisible,
  scrollBackToVideo,
} from "./miniplayer.js";
import {
  setupPictureInPicture,
  teardownPictureInPicture,
  bindPipVideo,
  checkPipReturn,
  exitAutoPip,
  forceExitYouTubePipState,
  togglePictureInPicture,
} from "./pip.js";
import {
  setupMultiTabSync,
  teardownMultiTabSync,
  pausePlaybackFromOtherTab,
  onDocumentVideoPlay,
  onDocumentVideoTimeUpdate,
  onDocumentVideoPauseOrEnded,
} from "./tabsync.js";
import {
  handleSegmentsUpdate,
  handleSettingsUpdate,
  collectPlayerLiveState,
  handlePlayerAction,
  onNavigate,
  init,
} from "./bridge.js";

if (typeof __YT_ADJUST_TEST__ !== "undefined" && __YT_ADJUST_TEST__) {
  globalThis.__ytAdjustExports = {
    EXTENSION_VERSION,
    state,
    setupMiniPlayer,
    teardownMiniPlayer,
    ensureVideoContainerStyles,
    activateMiniPlayer,
    deactivateMiniPlayer,
    onMiniPlayerScroll,
    syncMiniPlayerTheaterToggle,
    ensureSizeButtonVisible,
    scrollBackToVideo,
    applyQuality,
    setQualityViaMenu,
    isPremiumQualityOption,
    findQualityOption,
    dismissPremiumModal,
    resolveBestAvailableQuality,
    ensureAudioPipeline,
    toggleBoost,
    cycleBoostLevel,
    injectBoostButton,
    showSkipToast,
    dismissSkipToast,
    renderSeekbarOverlay,
    startSegmentMonitor,
    stopSegmentMonitor,
    showVolumeOverlay,
    showSpeedOverlay,
    injectSpeedButton,
    setupVolumeGesture,
    teardownVolumeGesture,
    bindSpeedVideo,
    setupPictureInPicture,
    teardownPictureInPicture,
    bindPipVideo,
    checkPipReturn,
    exitAutoPip,
    forceExitYouTubePipState,
    togglePictureInPicture,
    setupMultiTabSync,
    teardownMultiTabSync,
    pausePlaybackFromOtherTab,
    onDocumentVideoPlay,
    onDocumentVideoTimeUpdate,
    onDocumentVideoPauseOrEnded,
    isAdPlaying,
    isLiveStream,
    handleSegmentsUpdate,
    handleSettingsUpdate,
    collectPlayerLiveState,
    handlePlayerAction,
    onNavigate,
    init,
  };
}

if (
  !(
    typeof __YT_ADJUST_TEST__ !== "undefined" &&
    __YT_ADJUST_TEST__ &&
    globalThis.__YT_ADJUST_SKIP_AUTO_INIT__
  )
) {
  init();
}

console.log("[YT Adjust] Main world script loaded (v2.6.0)");
