/**
 * YT Adjust: Settings Backup & Stats Formatting Helpers (v2.6.0)
 * ===============================================================
 * Provides pure JSON Export/Import serialization with schema sanitization and
 * human-readable SponsorBlock time-saved formatting without external libraries.
 */

import {
  DEFAULT_SETTINGS,
  EXTENSION_VERSION,
  sanitizeSettings,
} from "../shared/constants.js";

/**
 * Formats a cumulative seconds count into a compact tabular-friendly string
 * (e.g. "0s", "42s", "4m 12s", "1h 8m").
 *
 * @param {number} totalSeconds
 * @returns {string}
 */
export function formatSavedTime(totalSeconds) {
  const safe = Number.isFinite(totalSeconds) && totalSeconds > 0 ? Math.round(totalSeconds) : 0;
  if (safe < 60) return `${safe}s`;

  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;

  if (hours > 0) {
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  }
  return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
}

/**
 * Formats SponsorBlock impact statistics cleanly for the stats strip and idle bar.
 *
 * @param {{ skipsCount?: number, secondsSaved?: number } | null | undefined} stats
 * @param {boolean} [compact=false]
 * @returns {string}
 */
export function formatStatsSummary(stats, compact = false) {
  const rawSkips = stats && typeof stats.skipsCount === "number" ? stats.skipsCount : 0;
  const skips = Number.isFinite(rawSkips) && rawSkips > 0 ? Math.floor(rawSkips) : 0;
  const rawSeconds = stats && typeof stats.secondsSaved === "number" ? stats.secondsSaved : 0;
  const savedText = formatSavedTime(rawSeconds);
  if (compact) {
    const unit = skips === 1 ? "skip" : "skips";
    return `${skips} ${unit} \u00b7 ${savedText} saved`;
  }
  const unit = skips === 1 ? "segment" : "segments";
  return `${skips} ${unit} skipped \u00b7 ${savedText} saved`;
}

/**
 * Serializes current extension settings into a versioned JSON backup string.
 *
 * @param {ExtensionSettings} settings
 * @returns {string}
 */
export function serializeSettingsBackup(settings) {
  const sanitized = sanitizeSettings(settings);
  return JSON.stringify(
    {
      app: "YT Adjust",
      version: EXTENSION_VERSION,
      exportedAt: new Date().toISOString(),
      settings: sanitized,
    },
    null,
    2
  );
}

/**
 * Parses and validates an imported JSON settings backup.
 * Supports both versioned `{ settings: { ... } }` envelopes and flat settings
 * objects while stripping unknown or malformed fields through sanitizeSettings().
 *
 * @param {string} jsonText
 * @returns {{ ok: true, settings: ExtensionSettings } | { ok: false, error: string }}
 */
export function parseSettingsBackup(jsonText) {
  if (typeof jsonText !== "string" || jsonText.trim().length === 0) {
    return { ok: false, error: "Backup file is empty" };
  }

  /** @type {unknown} */
  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch (_) {
    return { ok: false, error: "Invalid JSON file" };
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, error: "Backup must be a JSON object" };
  }

  const envelope = /** @type {Record<string, any>} */ (parsed);
  const candidate =
    envelope.settings && typeof envelope.settings === "object" && !Array.isArray(envelope.settings)
      ? envelope.settings
      : envelope;

  // Require at least one known setting key so arbitrary JSON files are rejected cleanly
  const knownKeys = Object.keys(DEFAULT_SETTINGS);
  const hasKnownKey = knownKeys.some((key) => Object.prototype.hasOwnProperty.call(candidate, key));
  if (!hasKnownKey) {
    return { ok: false, error: "No YT Adjust settings found in file" };
  }

  return {
    ok: true,
    settings: sanitizeSettings(candidate),
  };
}

/**
 * Triggers a client-side JSON file download for the user's current settings.
 *
 * @param {ExtensionSettings} settings
 * @returns {boolean} True if download trigger succeeded
 */
export function downloadSettingsBackup(settings) {
  if (
    typeof Blob === "undefined" ||
    typeof URL === "undefined" ||
    typeof URL.createObjectURL !== "function" ||
    typeof document === "undefined" ||
    typeof document.createElement !== "function"
  ) {
    return false;
  }

  const json = serializeSettingsBackup(settings);
  const blob = new Blob([json], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `yt-adjust-settings-v${EXTENSION_VERSION}.json`;
  link.style.display = "none";

  const body = document.body;
  if (body && typeof body.appendChild === "function") {
    body.appendChild(link);
    link.click();
    link.remove();
  } else {
    link.click();
  }

  if (typeof setTimeout === "function") {
    setTimeout(() => {
      try {
        URL.revokeObjectURL(url);
      } catch (_) {}
    }, 1000);
  }
  return true;
}
