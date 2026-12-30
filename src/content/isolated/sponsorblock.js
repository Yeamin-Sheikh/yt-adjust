// =============================================================================
// YT Adjust — Isolated World SponsorBlock Client (v2.6.0)
// =============================================================================
// Queries SponsorBlock via k-anonymous 4-char SHA-256 hash prefixes routed
// through the MV3 background service worker.
//
// Performance optimizations:
// 1. Sorts category arrays BEFORE constructing the API URL so SW Cache API and
//    HTTP cache never miss due to category ordering differences.
// 2. Passes videoId to background.js so the SW caches the full prefix bucket
//    for cross-video reuse while sending back only the single video's segments.
// 3. Reuses one TextEncoder, converts only the first 2 SHA-256 bytes, supports
//    client-side superset cache filtering, and avoids allocating an unused
//    AbortController when using the MV3 sendMessage path.
// =============================================================================

const SB_API_BASE = "https://sponsor.ajay.app/api";
const MAX_CACHE_ENTRIES = 50;
const MSG_TIMEOUT_MS = 5500;
const FETCH_TIMEOUT_MS = 5000;

/** @type {Map<string, SponsorBlockSegment[]>} */
export const segmentCache = new Map();

/** @type {Map<string, Promise<SponsorBlockSegment[]>>} */
const inFlightRequests = new Map();

const sharedTextEncoder = new TextEncoder();

/**
 * Inserts or refreshes an entry in the bounded LRU segment cache.
 *
 * @param {string} key
 * @param {SponsorBlockSegment[]} value
 */
export function setInSegmentCache(key, value) {
  if (segmentCache.has(key)) {
    segmentCache.delete(key);
  } else if (segmentCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = segmentCache.keys().next().value;
    if (oldestKey) segmentCache.delete(oldestKey);
  }
  segmentCache.set(key, value);
}

/**
 * Computes the leading hex characters of SHA-256(text) while converting only
 * the minimum required leading digest bytes (2 bytes for 4 hex chars).
 *
 * @param {string} text
 * @param {number} [prefixLength=4]
 * @returns {Promise<string>}
 */
export async function sha256Prefix(text, prefixLength = 4) {
  const data = sharedTextEncoder.encode(text);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  const bytes = new Uint8Array(hashBuffer);
  const byteCount = Math.min(bytes.length, Math.ceil(prefixLength / 2));
  let hex = "";
  for (let i = 0; i < byteCount; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex.substring(0, prefixLength);
}

/**
 * Queries SponsorBlock skip segments for a given video ID and category list.
 *
 * @param {string} videoId
 * @param {string[]} categories
 * @returns {Promise<SponsorBlockSegment[]>}
 */
export async function fetchSegments(videoId, categories) {
  if (!videoId || typeof videoId !== "string" || !Array.isArray(categories) || categories.length === 0) {
    return [];
  }

  const sortedCategories = [...categories].sort();
  const cacheKey = `${videoId}:${sortedCategories.join(",")}`;
  if (segmentCache.has(cacheKey)) {
    return segmentCache.get(cacheKey) || [];
  }

  // Serve subset category queries directly from an already-cached superset in O(N)
  const prefix = `${videoId}:`;
  for (const [existingKey, existingSegments] of segmentCache.entries()) {
    if (existingKey.startsWith(prefix) && Array.isArray(existingSegments)) {
      const cachedCats = existingKey.slice(prefix.length).split(",");
      if (sortedCategories.every((cat) => cachedCats.includes(cat))) {
        const filtered = existingSegments.filter((s) => s && sortedCategories.includes(s.category));
        setInSegmentCache(cacheKey, filtered);
        return filtered;
      }
    }
  }

  const existingRequest = inFlightRequests.get(cacheKey);
  if (existingRequest) {
    return existingRequest;
  }

  const requestPromise = (async () => {
    try {
      const hashPrefix = await sha256Prefix(videoId);
      // Deterministic sorted categories ensure SW Cache API and HTTP cache hits
      const categoriesParam = encodeURIComponent(JSON.stringify(sortedCategories));
      const url = `${SB_API_BASE}/skipSegments/${hashPrefix}?categories=${categoriesParam}&actionTypes=${encodeURIComponent('["skip"]')}&trimUUIDs=5`;

      /** @type {any} */
      let data = null;

      if (
        typeof chrome !== "undefined" &&
        chrome.runtime &&
        typeof chrome.runtime.sendMessage === "function"
      ) {
        /** @type {ReturnType<typeof setTimeout> | null} */
        let msgTimeoutId = null;
        const msgTimeoutPromise = new Promise((resolve) => {
          msgTimeoutId = setTimeout(() => {
            resolve({ ok: false, status: 0, error: "AbortError" });
          }, MSG_TIMEOUT_MS);
        });

        const bgResponse = await Promise.race([
          chrome.runtime.sendMessage({
            type: "FETCH_SPONSORBLOCK",
            url,
            videoId,
          }),
          msgTimeoutPromise,
        ]);
        if (msgTimeoutId !== null) clearTimeout(msgTimeoutId);

        if (!bgResponse || typeof bgResponse !== "object") {
          return [];
        }

        if (bgResponse.error === "AbortError") {
          console.warn(`[YT Adjust] SponsorBlock request timed out for video ${videoId}`);
          return [];
        }

        if (bgResponse.status === 404) {
          setInSegmentCache(cacheKey, []);
          return [];
        }

        if (!bgResponse.ok) {
          return [];
        }

        data = bgResponse.data;
      } else {
        // Standalone VM unit-test fallback when chrome.runtime.sendMessage is absent
        const controller = new AbortController();
        const timeoutId = setTimeout(() => {
          controller.abort();
        }, FETCH_TIMEOUT_MS);
        try {
          const response = await fetch(url, { signal: controller.signal });
          clearTimeout(timeoutId);

          if (response.status === 404) {
            setInSegmentCache(cacheKey, []);
            return [];
          }
          if (!response.ok) {
            return [];
          }
          data = await response.json();
        } catch (fetchErr) {
          clearTimeout(timeoutId);
          throw fetchErr;
        }
      }

      if (!Array.isArray(data)) {
        console.warn("[YT Adjust] SponsorBlock response payload is not an array:", data);
        return [];
      }

      /** @type {SponsorBlockSegment[]} */
      let segments = [];
      for (let i = 0; i < data.length; i++) {
        const entry = data[i];
        if (entry && entry.videoID === videoId && Array.isArray(entry.segments)) {
          segments = entry.segments
            .filter(
              /**
               * @param {any} s
               * @returns {s is SponsorBlockSegment}
               */
              (s) =>
                Boolean(s) &&
                typeof s === "object" &&
                Array.isArray(s.segment) &&
                s.segment.length >= 2 &&
                typeof s.segment[0] === "number" &&
                typeof s.segment[1] === "number" &&
                Number.isFinite(s.segment[0]) &&
                Number.isFinite(s.segment[1]) &&
                s.segment[0] >= 0 &&
                s.segment[1] > s.segment[0]
            )
            .map(
              /** @param {SponsorBlockSegment} s */
              (s) => ({
                ...s,
                category: typeof s.category === "string" && s.category ? s.category : "sponsor",
                UUID:
                  typeof s.UUID === "string" && s.UUID
                    ? s.UUID
                    : `${s.segment[0]}-${s.segment[1]}`,
              })
            );
          break;
        }
      }

      segments.sort((a, b) => a.segment[0] - b.segment[0]);
      setInSegmentCache(cacheKey, segments);
      return segments;
    } catch (err) {
      if (err instanceof Error && err.message && err.message.includes("Extension context invalidated")) {
        return [];
      }
      if (err instanceof Error && err.name === "AbortError") {
        console.warn(`[YT Adjust] SponsorBlock request timed out for video ${videoId}`);
      } else {
        console.warn("[YT Adjust] Failed to fetch SponsorBlock segments:", err);
      }
      return [];
    } finally {
      inFlightRequests.delete(cacheKey);
    }
  })();

  inFlightRequests.set(cacheKey, requestPromise);
  return requestPromise;
}
