// =============================================================================
// YT Adjust — Zero-Dependency Release ZIP Packer
// =============================================================================
// Packages only runtime extension assets into releases/yt-adjust-v<version>.zip
// using Node's built-in zlib module so archives use deterministic POSIX forward
// slashes (required by Chrome Web Store) with zero dev/source/test bloat.
// =============================================================================

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

const RELEASE_FILES = [
  "manifest.json",
  "README.md",
  "dist/background.js",
  "dist/isolated.js",
  "dist/main.js",
  "dist/popup.js",
  "dist/popup.css",
  "popup/popup.html",
  "icons/icon16.png",
  "icons/icon48.png",
  "icons/icon128.png",
];

// Precompute standard IEEE 802.3 CRC-32 lookup table
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

/**
 * Computes CRC-32 checksum over a Buffer.
 * @param {Buffer} buf
 * @returns {number}
 */
function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Encodes a JS Date into MS-DOS time and date fields for ZIP headers.
 * @param {Date} date
 * @returns {{ dosTime: number; dosDate: number }}
 */
function toDosDateTime(date) {
  const year = Math.max(1980, date.getFullYear()) - 1980;
  const dosDate = (year << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const dosTime =
    (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  return { dosTime, dosDate };
}

/**
 * Builds a valid ZIP buffer containing the given { name, data, mtime } entries.
 * Uses deflate for text/code and store for already-compressed PNG assets.
 *
 * @param {Array<{ name: string; data: Buffer; mtime: Date }>} entries
 * @returns {Buffer}
 */
function createZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name.replace(/\\/g, "/"), "utf8");
    const crc = crc32(entry.data);
    const { dosTime, dosDate } = toDosDateTime(entry.mtime);

    const isPrecompressed = entry.name.endsWith(".png");
    const compressed = isPrecompressed ? entry.data : zlib.deflateRawSync(entry.data, { level: 9 });
    const method = isPrecompressed ? 0 : 8;

    // Local file header (30 bytes + filename)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed: 2.0
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(entry.data.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressed);

    // Central directory header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 filename flag
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(entry.data.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

function packRelease() {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, "manifest.json"), "utf8"));
  const version = manifest.version;
  const entries = [];

  for (const relPath of RELEASE_FILES) {
    const absPath = path.join(ROOT_DIR, relPath);
    if (!fs.existsSync(absPath)) {
      throw new Error(`Cannot pack release: missing required file ${relPath}. Run npm run build first.`);
    }
    const stat = fs.statSync(absPath);
    entries.push({
      name: relPath,
      data: fs.readFileSync(absPath),
      mtime: stat.mtime,
    });
  }

  const releasesDir = path.join(ROOT_DIR, "releases");
  fs.mkdirSync(releasesDir, { recursive: true });
  const zipPath = path.join(releasesDir, `yt-adjust-v${version}.zip`);
  const zipBuf = createZipBuffer(entries);
  fs.writeFileSync(zipPath, zipBuf);

  console.log(
    `Packed ${path.relative(ROOT_DIR, zipPath)} (${entries.length} files, ${(zipBuf.length / 1024).toFixed(2)} KB)`
  );
}

packRelease();
