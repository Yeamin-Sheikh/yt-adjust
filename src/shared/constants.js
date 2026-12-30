// =============================================================================
// YT Adjust — Shared Constants, Schema & Sanitizers (v2.6.0)
// =============================================================================
// Single source of truth imported by background, isolated, main, and popup
// bundles so settings defaults, valid enums, category accents, and storage
// contracts stay 100% lossless with v2.5.1 storage and never drift across worlds.
// =============================================================================

export const EXTENSION_VERSION = "2.6.0";

/** @type {ExtensionSettings} */
export const DEFAULT_SETTINGS = {
  extensionEnabled: true,
  qualityEnabled: true,
  quality: "hd1080",
  sponsorblockEnabled: true,
  sponsorblockCategories: ["sponsor", "selfpromo", "interaction"],
  sponsorblockNotify: true,
  volumeGestureEnabled: true,
  volumeStep: 5,
  speedControlEnabled: true,
  speedStep: 0.25,
  volumeBoostEnabled: true,
  volumeBoostLevel: 1.5,
  miniPlayerEnabled: true,
  pipEnabled: true,
  pipAutoOnTabSwitch: true,
  pauseOtherTabsEnabled: false,
};

/**
 * The 8 individual feature toggle keys tracked by the popup active-module pill.
 * extensionEnabled is the master power switch and is intentionally excluded so
 * the active counter reads "7/8 on" when active and "Paused" when bypassed.
 */
export const MODULE_TOGGLE_KEYS = /** @type {const} */ ([
  "qualityEnabled",
  "sponsorblockEnabled",
  "volumeGestureEnabled",
  "speedControlEnabled",
  "volumeBoostEnabled",
  "miniPlayerEnabled",
  "pipEnabled",
  "pauseOtherTabsEnabled",
]);

/** Set of recognized settings keys used to filter storage.onChanged noise. */
export const SETTINGS_KEY_SET = /* @__PURE__ */ new Set(
  /* @__PURE__ */ Object.keys(DEFAULT_SETTINGS)
);

export const VALID_QUALITIES = ["highres", "hd1440", "hd1080", "hd720", "large", "auto"];

export const VALID_SPEED_STEPS = [0.1, 0.25, 0.5];

export const VALID_BOOST_LEVELS = [1.5, 2, 3];

export const VALID_CATEGORIES = [
  "sponsor",
  "selfpromo",
  "interaction",
  "intro",
  "outro",
  "preview",
  "filler",
  "music_offtopic",
];

/** @type {Record<string, string>} */
export const CATEGORY_ACCENTS = {
  sponsor: "#22c55e",
  selfpromo: "#eab308",
  interaction: "#d946ef",
  intro: "#06b6d4",
  outro: "#3b82f6",
  preview: "#38bdf8",
  filler: "#a855f7",
  music_offtopic: "#f97316",
};

/** @type {Record<string, string>} */
export const CATEGORY_LABELS = {
  sponsor: "Sponsor",
  selfpromo: "Self-promo",
  interaction: "Interaction",
  intro: "Intro",
  outro: "Outro",
  preview: "Preview",
  filler: "Filler",
  music_offtopic: "Non-music",
};

export const STATS_STORAGE_KEY = "ytAdjustStats";

/** @type {ExtensionStats} */
export const DEFAULT_STATS = {
  skipsCount: 0,
  secondsSaved: 0,
};

/**
 * Reads a boolean setting while rejecting corrupted non-boolean values
 * (such as the string "false", which Boolean() would misinterpret as true).
 *
 * @param {unknown} value
 * @param {boolean} fallback
 * @returns {boolean}
 */
function readBool(value, fallback) {
  return typeof value === "boolean" ? value : fallback;
}

/**
 * Normalizes and validates raw storage values against DEFAULT_SETTINGS so Chrome
 * and Helium always receive strictly typed settings with zero schema drift.
 *
 * @param {unknown} raw
 * @returns {ExtensionSettings}
 */
export function sanitizeSettings(raw) {
  if (!raw || typeof raw !== "object") {
    return {
      ...DEFAULT_SETTINGS,
      sponsorblockCategories: [...DEFAULT_SETTINGS.sponsorblockCategories],
    };
  }

  const src = /** @type {Record<string, any>} */ (raw);
  const normalizedQuality = src.quality === "hd2160" ? "highres" : src.quality;
  const volumeStepNum = Number(src.volumeStep);
  const speedStepNum = Number(src.speedStep);
  const boostLevelNum = Number(src.volumeBoostLevel);

  /** @type {string[]} */
  let categories;
  if (Array.isArray(src.sponsorblockCategories)) {
    const seen = new Set();
    categories = [];
    for (const item of src.sponsorblockCategories) {
      if (typeof item === "string" && VALID_CATEGORIES.includes(item) && !seen.has(item)) {
        seen.add(item);
        categories.push(item);
      }
    }
  } else {
    categories = [...DEFAULT_SETTINGS.sponsorblockCategories];
  }

  return {
    extensionEnabled: readBool(src.extensionEnabled, DEFAULT_SETTINGS.extensionEnabled),
    qualityEnabled: readBool(src.qualityEnabled, DEFAULT_SETTINGS.qualityEnabled),
    quality:
      typeof normalizedQuality === "string" && VALID_QUALITIES.includes(normalizedQuality)
        ? normalizedQuality
        : DEFAULT_SETTINGS.quality,
    sponsorblockEnabled: readBool(src.sponsorblockEnabled, DEFAULT_SETTINGS.sponsorblockEnabled),
    sponsorblockCategories: categories,
    sponsorblockNotify: readBool(src.sponsorblockNotify, DEFAULT_SETTINGS.sponsorblockNotify),
    volumeGestureEnabled: readBool(src.volumeGestureEnabled, DEFAULT_SETTINGS.volumeGestureEnabled),
    volumeStep:
      typeof src.volumeStep === "number" &&
      Number.isFinite(volumeStepNum) &&
      volumeStepNum >= 1 &&
      volumeStepNum <= 10
        ? Math.round(volumeStepNum)
        : DEFAULT_SETTINGS.volumeStep,
    speedControlEnabled: readBool(src.speedControlEnabled, DEFAULT_SETTINGS.speedControlEnabled),
    speedStep:
      typeof src.speedStep === "number" &&
      Number.isFinite(speedStepNum) &&
      VALID_SPEED_STEPS.includes(speedStepNum)
        ? speedStepNum
        : DEFAULT_SETTINGS.speedStep,
    volumeBoostEnabled: readBool(src.volumeBoostEnabled, DEFAULT_SETTINGS.volumeBoostEnabled),
    volumeBoostLevel:
      Number.isFinite(boostLevelNum) && VALID_BOOST_LEVELS.includes(boostLevelNum)
        ? boostLevelNum
        : DEFAULT_SETTINGS.volumeBoostLevel,
    miniPlayerEnabled: readBool(src.miniPlayerEnabled, DEFAULT_SETTINGS.miniPlayerEnabled),
    pipEnabled: readBool(src.pipEnabled, DEFAULT_SETTINGS.pipEnabled),
    pipAutoOnTabSwitch: readBool(src.pipAutoOnTabSwitch, DEFAULT_SETTINGS.pipAutoOnTabSwitch),
    pauseOtherTabsEnabled: readBool(
      src.pauseOtherTabsEnabled,
      DEFAULT_SETTINGS.pauseOtherTabsEnabled
    ),
  };
}

/**
 * Zero-allocation structural equality check for two ExtensionSettings objects.
 * Replaces JSON.stringify comparisons on storage change and startup hot paths.
 *
 * @param {ExtensionSettings | null | undefined} a
 * @param {ExtensionSettings | null | undefined} b
 * @returns {boolean}
 */
export function shallowEqualSettings(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;

  if (
    a.extensionEnabled !== b.extensionEnabled ||
    a.qualityEnabled !== b.qualityEnabled ||
    a.quality !== b.quality ||
    a.sponsorblockEnabled !== b.sponsorblockEnabled ||
    a.sponsorblockNotify !== b.sponsorblockNotify ||
    a.volumeGestureEnabled !== b.volumeGestureEnabled ||
    a.volumeStep !== b.volumeStep ||
    a.speedControlEnabled !== b.speedControlEnabled ||
    a.speedStep !== b.speedStep ||
    a.volumeBoostEnabled !== b.volumeBoostEnabled ||
    a.volumeBoostLevel !== b.volumeBoostLevel ||
    a.miniPlayerEnabled !== b.miniPlayerEnabled ||
    a.pipEnabled !== b.pipEnabled ||
    a.pipAutoOnTabSwitch !== b.pipAutoOnTabSwitch ||
    a.pauseOtherTabsEnabled !== b.pauseOtherTabsEnabled
  ) {
    return false;
  }

  const catsA = a.sponsorblockCategories;
  const catsB = b.sponsorblockCategories;
  if (catsA === catsB) return true;
  if (!Array.isArray(catsA) || !Array.isArray(catsB) || catsA.length !== catsB.length) {
    return false;
  }
  for (let i = 0; i < catsA.length; i++) {
    if (catsA[i] !== catsB[i]) return false;
  }
  return true;
}

/**
 * Validates persisted local-only SponsorBlock impact stats, clamping negative
 * or non-finite values safely to zero.
 *
 * @param {unknown} raw
 * @returns {ExtensionStats}
 */
export function sanitizeStats(raw) {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_STATS };
  }
  const src = /** @type {Record<string, any>} */ (raw);
  const skips = Number(src.skipsCount);
  const seconds = Number(src.secondsSaved);
  return {
    skipsCount: Number.isFinite(skips) && skips > 0 ? Math.floor(skips) : 0,
    secondsSaved: Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 10) / 10 : 0,
  };
}
