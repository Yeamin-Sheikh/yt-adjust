// =============================================================================
// YT Adjust — Modular Syntax Checker
// =============================================================================
// Dynamically validates JS/MJS syntax across src/, dist/, and scripts/ using
// Node's built-in parser (`node --check`) without hardcoding file lists.
// =============================================================================

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

const SCAN_DIRS = ["src", "dist", "scripts"];

/**
 * Recursively collects all .js and .mjs files under a directory.
 * @param {string} dir
 * @param {string[]} out
 */
function collectJsFiles(dir, out) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectJsFiles(fullPath, out);
    } else if (entry.isFile() && (entry.name.endsWith(".js") || entry.name.endsWith(".mjs"))) {
      out.push(fullPath);
    }
  }
}

const files = [];
for (const dir of SCAN_DIRS) {
  collectJsFiles(path.join(ROOT_DIR, dir), files);
}

if (files.length === 0) {
  console.error("No JavaScript files found to check.");
  process.exit(1);
}

let failures = 0;
for (const file of files) {
  try {
    execFileSync(process.execPath, ["--check", file], { stdio: "pipe" });
  } catch (err) {
    failures++;
    console.error(`Syntax error in ${path.relative(ROOT_DIR, file)}:`);
    const stderr = err && typeof err === "object" && "stderr" in err ? String(err.stderr) : String(err);
    console.error(stderr);
  }
}

if (failures > 0) {
  console.error(`Syntax check failed: ${failures}/${files.length} file(s) had errors.`);
  process.exit(1);
}

console.log(`Syntax check passed: ${files.length} file(s) verified.`);
