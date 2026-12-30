// =============================================================================
// YT Adjust — Cross-Tab Pause Relay (v2.6.0)
// =============================================================================
// Relays pause commands to other active YouTube watch tabs while strictly
// respecting Helium/Chromium tab hibernation (skipping tab.discarded and
// unloaded tabs) and avoiding waking non-watch YouTube tabs when tab.url is
// available via host_permissions.
// =============================================================================

/**
 * Queries YouTube tabs using MV3 async/await while staying compatible with
 * callback-only test mocks.
 *
 * @returns {Promise<chrome.tabs.Tab[]>}
 */
async function queryYouTubeTabs() {
  if (typeof chrome === "undefined" || !chrome.tabs || typeof chrome.tabs.query !== "function") {
    return [];
  }

  return new Promise((resolve) => {
    let settled = false;
    /** @param {chrome.tabs.Tab[] | undefined} tabs */
    const finish = (tabs) => {
      if (settled) return;
      settled = true;
      resolve(Array.isArray(tabs) ? tabs : []);
    };

    try {
      const maybePromise = /** @type {any} */ (
        chrome.tabs.query({ url: "https://*.youtube.com/*" }, (tabs) => {
          if (chrome.runtime && chrome.runtime.lastError) {
            finish([]);
            return;
          }
          finish(tabs);
        })
      );
      if (maybePromise && typeof maybePromise.then === "function") {
        maybePromise.then(finish, () => finish([]));
      }
    } catch (_) {
      finish([]);
    }
  });
}

/**
 * Sends a PAUSE_TAB_VIDEO command to other non-discarded YouTube watch tabs.
 *
 * @param {number | null} senderTabId
 * @param {string} sourceInstanceId
 * @returns {Promise<void>}
 */
export async function broadcastPauseToOtherTabs(senderTabId, sourceInstanceId) {
  const tabs = await queryYouTubeTabs();
  if (tabs.length === 0) return;

  for (const tab of tabs) {
    if (!tab || typeof tab.id !== "number") continue;
    if (senderTabId !== null && tab.id === senderTabId) continue;
    // Skip hibernated/discarded tabs in Helium and Chromium Memory Saver
    if (tab.discarded || tab.status === "unloaded") continue;
    // When host_permissions exposes tab.url, skip non-watch tabs (Home, Search, Feed)
    if (typeof tab.url === "string" && tab.url.length > 0 && !tab.url.includes("/watch")) {
      continue;
    }

    try {
      const maybePromise = /** @type {any} */ (
        chrome.tabs.sendMessage(
          tab.id,
          { type: "PAUSE_TAB_VIDEO", tabId: sourceInstanceId },
          () => {
            // Suppress connection warnings on unloaded or non-watch tabs
            void (chrome.runtime && chrome.runtime.lastError);
          }
        )
      );
      if (maybePromise && typeof maybePromise.catch === "function") {
        maybePromise.catch(() => {});
      }
    } catch (_) {}
  }
}
