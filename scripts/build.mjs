// =============================================================================
// YT Adjust — esbuild Bundler & Test Bundle Helper
// =============================================================================
// Compiles modular ES sources under src/ into ultra-lean, minified IIFE bundles
// in dist/ so the repository root loads directly as an unpacked Chrome/Helium
// extension with zero runtime dependencies.
//
// Also exports buildTestBundle(entryPath) synchronously (with zero top-level
// await so both ESM `import` and CommonJS `require` work in Node tests).
// =============================================================================

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const ROOT_DIR = path.resolve(__dirname, "..");
export const DIST_DIR = path.join(ROOT_DIR, "dist");

/** Production bundle manifest mapping src/ entrypoints to dist/ outputs. */
export const BUILD_TARGETS = [
  { name: "background", entry: "src/background/index.js", outfile: "dist/background.js", kind: "js" },
  { name: "isolated", entry: "src/content/isolated/index.js", outfile: "dist/isolated.js", kind: "js" },
  { name: "main", entry: "src/content/main/index.js", outfile: "dist/main.js", kind: "js" },
  { name: "popup-js", entry: "src/popup/index.js", outfile: "dist/popup.js", kind: "js" },
  { name: "popup-css", entry: "src/popup/popup.css", outfile: "dist/popup.css", kind: "css" },
];

/**
 * Compiles a single src/ JS entrypoint into an unminified in-memory test bundle
 * with __YT_ADJUST_TEST__ enabled so VM unit tests can inspect internal exports
 * without shipping any test hooks in production dist/ files.
 *
 * @param {string} entryPath - Path relative to repo root or absolute path
 * @returns {string} Compiled JavaScript source ready for vm.runInContext
 */
export function buildTestBundle(entryPath) {
  const resolvedEntry = path.isAbsolute(entryPath)
    ? entryPath
    : path.resolve(ROOT_DIR, entryPath);

  const result = esbuild.buildSync({
    entryPoints: [resolvedEntry],
    bundle: true,
    write: false,
    format: "iife",
    target: "chrome111",
    minify: false,
    legalComments: "none",
    define: {
      __YT_ADJUST_TEST__: "true",
    },
  });

  if (!result.outputFiles || result.outputFiles.length === 0) {
    throw new Error(`buildTestBundle produced no output for ${entryPath}`);
  }
  return result.outputFiles[0].text;
}

/**
 * Builds all production bundles (or a filtered subset when `only` is supplied).
 *
 * @param {{ only?: string[]; allowMissing?: boolean }} [options]
 * @returns {{ built: Array<{ name: string; outfile: string; bytes: number }>; elapsedMs: number }}
 */
export function buildProduction(options = {}) {
  const start = performance.now();
  fs.mkdirSync(DIST_DIR, { recursive: true });

  const targets =
    Array.isArray(options.only) && options.only.length > 0
      ? BUILD_TARGETS.filter((t) => options.only.includes(t.name))
      : BUILD_TARGETS;

  const manifest = JSON.parse(
    fs.readFileSync(path.join(ROOT_DIR, "manifest.json"), "utf8")
  );
  const versionBanner = `/* YT Adjust (v${manifest.version}) */`;

  const built = [];

  for (const target of targets) {
    const absEntry = path.join(ROOT_DIR, target.entry);
    const absOut = path.join(ROOT_DIR, target.outfile);

    if (!fs.existsSync(absEntry)) {
      if (options.allowMissing) {
        continue;
      }
      throw new Error(`Missing build entrypoint: ${target.entry}`);
    }

    if (target.kind === "css") {
      esbuild.buildSync({
        entryPoints: [absEntry],
        outfile: absOut,
        bundle: true,
        minify: true,
        target: "chrome111",
        legalComments: "none",
      });
    } else {
      esbuild.buildSync({
        entryPoints: [absEntry],
        outfile: absOut,
        bundle: true,
        format: "iife",
        target: "chrome111",
        minify: true,
        legalComments: "none",
        banner: { js: versionBanner },
        define: {
          __YT_ADJUST_TEST__: "false",
        },
      });
    }

    const bytes = fs.statSync(absOut).size;
    built.push({ name: target.name, outfile: target.outfile, bytes });
  }

  const elapsedMs = Math.round((performance.now() - start) * 10) / 10;
  return { built, elapsedMs };
}

// Run CLI build only when invoked directly (`node scripts/build.mjs`)
const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectRun) {
  const args = process.argv.slice(2);
  const allowMissing = args.includes("--allow-missing");
  const onlyArg = args.find((a) => a.startsWith("--only="));
  const only = onlyArg ? onlyArg.slice("--only=".length).split(",").filter(Boolean) : undefined;

  const { built, elapsedMs } = buildProduction({ only, allowMissing });
  let totalBytes = 0;
  for (const item of built) {
    totalBytes += item.bytes;
    console.log(
      `  built ${item.outfile.padEnd(20)} ${(item.bytes / 1024).toFixed(2).padStart(7)} KB (${item.bytes} B)`
    );
  }
  console.log(
    `YT Adjust build complete: ${built.length} file(s), ${(totalBytes / 1024).toFixed(2)} KB total in ${elapsedMs}ms`
  );
}
