// =============================================================================
// YT Adjust — Background Service Worker Entry (v2.6.0)
// =============================================================================
// Stateless MV3 event router. All listeners register synchronously at top level
// so Chromium/Helium can wake the service worker cleanly on demand.
// =============================================================================

import {
  filterBucketForVideo,
  handleSponsorBlockFetch,
  readCachedSponsorBlock,
  writeCachedSponsorBlock,
} from "./sponsorblock-cache.js";
import { broadcastPauseToOtherTabs } from "./tabs.js";

if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.onMessage) {
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || typeof message !== "object") {
      return false;
    }

    if (message.type === "PAUSE_OTHER_TABS") {
      const senderTabId =
        sender && sender.tab && typeof sender.tab.id === "number" ? sender.tab.id : null;
      const sourceInstanceId = typeof message.tabId === "string" ? message.tabId : "";
      broadcastPauseToOtherTabs(senderTabId, sourceInstanceId).catch(() => {});
      sendResponse({ ok: true });
      return false;
    }

    if (message.type !== "FETCH_SPONSORBLOCK") {
      return false;
    }

    const targetVideoId =
      typeof message.videoId === "string" && message.videoId.length > 0
        ? message.videoId
        : undefined;

    (async () => {
      try {
        const result = await handleSponsorBlockFetch(message.url, targetVideoId);
        sendResponse(result);
      } catch (err) {
        const errMsg =
          err && typeof err === "object" && "message" in err
            ? String(/** @type {{ message?: unknown }} */ (err).message)
            : String(err);
        sendResponse({
          ok: false,
          status: 0,
          data: null,
          error: "UnhandledError",
          message: errMsg,
        });
      }
    })();

    // Return true synchronously to keep the MV3 message channel open for async sendResponse
    return true;
  });
}

if (typeof __YT_ADJUST_TEST__ !== "undefined" && __YT_ADJUST_TEST__) {
  globalThis.__ytAdjustExports = {
    handleSponsorBlockFetch,
    readCachedSponsorBlock,
    writeCachedSponsorBlock,
    filterBucketForVideo,
    broadcastPauseToOtherTabs,
  };
}
