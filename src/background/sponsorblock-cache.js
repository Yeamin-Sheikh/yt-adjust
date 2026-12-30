// =============================================================================
// YT Adjust — Background SponsorBlock Fetcher & Two-Tier Cache (v2.6.0)
// =============================================================================
// Why this lives in the MV3 Service Worker:
// Content scripts execute inside the https://www.youtube.com renderer process,
// where Chromium's cross-origin frame security rules block direct fetch() calls
// to https://sponsor.ajay.app even with manifest host_permissions.
//
// Performance architecture:
// 1. L1 ephemeral Map (max 30 entries) serves warm SW hits in <0.05ms with zero
//    disk I/O or JSON re-parsing; L2 Cache API (15-min TTL, max 60 entries)
//    persists across SW hibernation and Helium tab discards.
// 2. Always caches the FULL 4-char hash-prefix bucket so other videos sharing
//    that prefix hit cache, then filters down to the single requested videoId
//    inside the SW to cut runtime.sendMessage IPC payloads by ~50-100x.
// 3. Cache API writes run non-blockingly after the response is ready and evict
//    stale entries in parallel via Promise.all so disk I/O never stalls skips.
// =============================================================================

export const ALLOWED_SB_PREFIX = "https://sponsor.ajay.app/api/skipSegments/";
const SB_FETCH_TIMEOUT_MS = 5000;
const SB_CACHE_NAME = "yt-adjust-sb-v1";
const SB_CACHE_TTL_MS = 15 * 60 * 1000;
const SB_CACHE_MAX_ENTRIES = 60;
const SB_CACHE_TS_HEADER = "X-YT-Adjust-Cached-At";
const L1_MAX_ENTRIES = 30;

/**
 * Ephemeral L1 memory acceleration cache backed by L2 Cache API.
 * Strictly a hot-path cache, never persistent source-of-truth state.
 * @type {Map<string, { ts: number; payload: SponsorBlockProxyResponse }>}
 */
const l1Cache = new Map();

/**
 * Deduplicates concurrent in-flight network fetches for the same hash-prefix URL
 * across tabs and prefetch/navigation overlap.
 * @type {Map<string, Promise<SponsorBlockProxyResponse>>}
 */
const inFlightSbFetches = new Map();

/** @type {CacheStorage | null} */
let memoizedCachesRef = null;
/** @type {Promise<Cache> | null} */
let memoizedCachePromise = null;

/**
 * Returns a memoized Cache API handle, resetting automatically if `caches`
 * changes (e.g. across isolated VM test environments) or if open() rejects.
 *
 * @returns {Promise<Cache | null>}
 */
async function openSponsorBlockCache() {
  if (typeof caches === "undefined" || !caches || typeof caches.open !== "function") {
    return null;
  }
  if (memoizedCachesRef !== caches || !memoizedCachePromise) {
    memoizedCachesRef = caches;
    memoizedCachePromise = caches.open(SB_CACHE_NAME).catch(() => {
      memoizedCachePromise = null;
      return /** @type {any} */ (null);
    });
  }
  return memoizedCachePromise;
}

/**
 * Writes an entry into the bounded L1 LRU cache with refresh-on-update.
 *
 * @param {string} url
 * @param {SponsorBlockProxyResponse} payload
 * @param {number} [ts]
 */
function setL1(url, payload, ts = Date.now()) {
  if (l1Cache.has(url)) {
    l1Cache.delete(url);
  } else if (l1Cache.size >= L1_MAX_ENTRIES) {
    const oldest = l1Cache.keys().next().value;
    if (oldest) l1Cache.delete(oldest);
  }
  l1Cache.set(url, { ts, payload });
}

/**
 * Reads a fresh entry from L1 memory cache, evicting if expired.
 *
 * @param {string} url
 * @returns {SponsorBlockProxyResponse | null}
 */
function readL1(url) {
  const entry = l1Cache.get(url);
  if (!entry) return null;
  if (Date.now() - entry.ts > SB_CACHE_TTL_MS) {
    l1Cache.delete(url);
    return null;
  }
  // Refresh LRU order on hit
  l1Cache.delete(url);
  l1Cache.set(url, entry);
  return entry.payload;
}

/**
 * Filters a full hash-prefix bucket response down to a single videoId entry
 * before sending across chrome.runtime.sendMessage IPC. Preserves the array
 * payload contract so content scripts and legacy callers work identically.
 *
 * @param {SponsorBlockProxyResponse} result
 * @param {string | undefined} videoId
 * @returns {SponsorBlockProxyResponse}
 */
export function filterBucketForVideo(result, videoId) {
  if (!videoId || !result || !result.ok || !Array.isArray(result.data)) {
    return result;
  }
  for (let i = 0; i < result.data.length; i++) {
    const entry = result.data[i];
    if (entry && entry.videoID === videoId) {
      return {
        ok: true,
        status: result.status,
        data: [entry],
        filtered: true,
      };
    }
  }
  return {
    ok: true,
    status: result.status,
    data: [],
    filtered: true,
  };
}

/**
 * Reads a fresh cached SponsorBlock bucket from L2 Cache API and promotes it
 * into L1 memory cache.
 *
 * @param {string} url
 * @returns {Promise<SponsorBlockProxyResponse | null>}
 */
export async function readCachedSponsorBlock(url) {
  const cache = await openSponsorBlockCache();
  if (!cache) return null;
  try {
    const cached = await cache.match(url);
    if (!cached) return null;

    const cachedAt = Number(cached.headers.get(SB_CACHE_TS_HEADER) || "0");
    if (!Number.isFinite(cachedAt) || Date.now() - cachedAt > SB_CACHE_TTL_MS) {
      cache.delete(url).catch(() => {});
      return null;
    }

    const payload = /** @type {SponsorBlockProxyResponse} */ (await cached.json());
    if (payload && typeof payload === "object" && typeof payload.ok === "boolean") {
      setL1(url, payload, cachedAt);
      return payload;
    }
  } catch (_) {}
  return null;
}

/**
 * Writes a validated SponsorBlock hash-prefix bucket into the bounded L2 Cache
 * API store, evicting the oldest quarter of entries in parallel when full.
 *
 * @param {string} url
 * @param {SponsorBlockProxyResponse} payload
 * @returns {Promise<void>}
 */
export async function writeCachedSponsorBlock(url, payload) {
  if (typeof Response === "undefined") return;
  const cache = await openSponsorBlockCache();
  if (!cache) return;

  try {
    const keys = await cache.keys();
    if (keys.length >= SB_CACHE_MAX_ENTRIES) {
      const evictCount = Math.max(1, Math.floor(SB_CACHE_MAX_ENTRIES / 4));
      await Promise.all(keys.slice(0, evictCount).map((key) => cache.delete(key)));
    }
    const syntheticResponse = new Response(JSON.stringify(payload), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        [SB_CACHE_TS_HEADER]: String(Date.now()),
      },
    });
    await cache.put(url, syntheticResponse);
  } catch (_) {}
}

/**
 * Fetches SponsorBlock skipSegments for a validated hash-prefix URL using
 * L1 memory cache -> L2 Cache API -> in-flight deduplication -> 5s fetch.
 * When videoId is supplied, filters the IPC payload down to that video only.
 *
 * @param {string} url
 * @param {string} [videoId]
 * @returns {Promise<SponsorBlockProxyResponse>}
 */
export async function handleSponsorBlockFetch(url, videoId) {
  if (typeof url !== "string" || !url.startsWith(ALLOWED_SB_PREFIX)) {
    return {
      ok: false,
      status: 0,
      data: null,
      error: "InvalidUrlError",
      message: "Blocked URL outside SponsorBlock skipSegments endpoint",
    };
  }

  // Fast-path 1: Warm L1 in-memory cache (<0.05ms, zero disk I/O)
  const l1Hit = readL1(url);
  if (l1Hit) {
    return filterBucketForVideo(l1Hit, videoId);
  }

  // Fast-path 2: Persistent L2 Cache API (survives SW hibernation & Helium discards)
  const l2Hit = await readCachedSponsorBlock(url);
  if (l2Hit) {
    return filterBucketForVideo(l2Hit, videoId);
  }

  // Fast-path 3: Deduplicate concurrent fetches for the same hash-prefix bucket
  let fetchPromise = inFlightSbFetches.get(url);
  if (!fetchPromise) {
    fetchPromise = (async () => {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => {
        controller.abort();
      }, SB_FETCH_TIMEOUT_MS);

      try {
        const response = await fetch(url, {
          method: "GET",
          signal: controller.signal,
          credentials: "omit",
          cache: "default",
        });
        clearTimeout(timeoutId);

        // HTTP 404 means no segments exist for any video in this hash-prefix bucket
        if (response.status === 404) {
          /** @type {SponsorBlockProxyResponse} */
          const notFoundResult = { ok: true, status: 404, data: [] };
          setL1(url, notFoundResult);
          writeCachedSponsorBlock(url, notFoundResult).catch(() => {});
          return notFoundResult;
        }

        if (!response.ok) {
          return { ok: false, status: response.status, data: null };
        }

        const data = await response.json();
        /** @type {SponsorBlockProxyResponse} */
        const okResult = { ok: true, status: 200, data };
        setL1(url, okResult);
        // Non-blocking L2 persistence keeps SponsorBlock response latency minimal
        writeCachedSponsorBlock(url, okResult).catch(() => {});
        return okResult;
      } catch (err) {
        clearTimeout(timeoutId);
        const isAbort = Boolean(
          err && typeof err === "object" && "name" in err && err.name === "AbortError"
        );
        const errMsg =
          err && typeof err === "object" && "message" in err && typeof err.message === "string"
            ? err.message
            : String(err);
        return {
          ok: false,
          status: 0,
          data: null,
          error: isAbort ? "AbortError" : "NetworkError",
          message: errMsg,
        };
      } finally {
        inFlightSbFetches.delete(url);
      }
    })();

    inFlightSbFetches.set(url, fetchPromise);
  }

  const bucketResult = await fetchPromise;
  return filterBucketForVideo(bucketResult, videoId);
}
