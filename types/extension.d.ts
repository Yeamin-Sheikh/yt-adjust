/**
 * Ambient type definitions for YT Adjust Chrome Extension (v2.6.0).
 * Chrome extension APIs come directly from `@types/chrome`.
 * This file defines YouTube custom player APIs, Web Audio/PiP extensions,
 * SponsorBlock contracts, live popup control payloads, and test build defines.
 */

/** Compile-time esbuild define: false in production dist/, true in VM test bundles. */
declare const __YT_ADJUST_TEST__: boolean | undefined;

interface Window {
  webkitAudioContext?: typeof AudioContext;
}

declare var __YT_ADJUST_SKIP_AUTO_INIT__: boolean | undefined;
declare var __ytAdjustExports: Record<string, any> | undefined;

interface HTMLVideoElement {
  requestVideoFrameCallback(
    callback: (now: DOMHighResTimeStamp, metadata: Record<string, any>) => void
  ): number;
  cancelVideoFrameCallback(handle: number): void;
  autoPictureInPicture?: boolean;
  disablePictureInPicture?: boolean;
}

interface MediaSession {
  setActionHandler(
    action: MediaSessionAction | "enterpictureinpicture",
    handler: ((details: MediaSessionActionDetails) => void) | null
  ): void;
}

interface YouTubePlayerElement extends HTMLElement {
  getPlaybackQualityLabel?: () => string;
  getVolume?: () => number;
  setVolume?: (volume: number) => void;
  isMuted?: () => boolean;
  unMute?: () => void;
  mute?: () => void;
  getPlaybackQuality?: () => string;
  setPlaybackQuality?: (quality: string) => void;
  setPlaybackQualityRange?: (quality: string, maxQuality?: string) => void;
  getAvailableQualityLevels?: () => string[];
  setPlaybackRate?: (suggestedRate: number) => void;
  getPlaybackRate?: () => number;
  getVideoData?: () => { video_id?: string; title?: string; [key: string]: any };
  getCurrentTime?: () => number;
  getDuration?: () => number;
  getPlayerState?: () => number;
  seekTo?: (seconds: number, allowSeekAhead?: boolean) => void;
  playVideo?: () => void;
  pauseVideo?: () => void;
  setInternalSize?: () => void;
  setSize?: (width: number, height: number) => void;
  setSizeStyle?: (showSizeButton: boolean, isTheater?: boolean) => void;
  wakeUpControls?: () => void;
}

interface DocumentEventMap {
  "yt-navigate-start": CustomEvent<{
    response?: any;
    endpoint?: any;
  }>;
  "yt-navigate-finish": CustomEvent<{
    response?: any;
    endpoint?: any;
  }>;
}

type ExtensionSettings = {
  extensionEnabled: boolean;
  qualityEnabled: boolean;
  quality: string;
  sponsorblockEnabled: boolean;
  sponsorblockNotify: boolean;
  sponsorblockCategories: string[];
  volumeGestureEnabled: boolean;
  volumeStep: number;
  speedControlEnabled: boolean;
  speedStep: number;
  volumeBoostEnabled: boolean;
  volumeBoostLevel: number;
  miniPlayerEnabled: boolean;
  pipEnabled: boolean;
  pipAutoOnTabSwitch: boolean;
  pauseOtherTabsEnabled: boolean;
};

type ExtensionStats = {
  skipsCount: number;
  secondsSaved: number;
};

interface PlayerLiveState {
  onWatchPage: boolean;
  videoId: string | null;
  title: string;
  paused: boolean;
  isLive: boolean;
  isAd: boolean;
  quality: string;
  qualityLabel: string;
  availableQualities: string[];
  playbackRate: number;
  volume: number;
  muted: boolean;
  boostActive: boolean;
  boostLevel: number;
  pipActive: boolean;
  miniPlayerActive: boolean;
  segmentsCount: number;
  skippedCount: number;
}

type PlayerActionType =
  | "SET_SPEED"
  | "SET_QUALITY"
  | "TOGGLE_BOOST"
  | "CYCLE_BOOST"
  | "TOGGLE_PIP"
  | "TOGGLE_PLAY"
  | "TOGGLE_MUTE"
  | "SCROLL_TO_TOP";

interface SponsorBlockSegment {
  category: string;
  actionType: string;
  segment: [number, number];
  UUID: string;
  videoDuration?: number;
}

interface SponsorBlockApiResponseEntry {
  videoID: string;
  hash: string;
  segments: SponsorBlockSegment[];
}

interface SponsorBlockProxyResponse {
  ok: boolean;
  status: number;
  data: any;
  filtered?: boolean;
  error?: string;
  message?: string;
}
