#!/usr/bin/env node
// One-command dev loop: builds the site, serves it with `zola serve`, and
// recompiles cooklang recipes on change.
//
// `zola serve` already rebuilds on edits to templates, content and static/, but
// it knows nothing about the cooklang step, which is why continuous rebuilds
// never worked. This script bridges the two: a .cook edit becomes a .md
// rewrite, and zola picks the .md up from there.
//
// Extra arguments are forwarded to `zola serve`, e.g. `npm run dev -- --port 8080`.

import { spawn } from "node:child_process";
import { existsSync, watch } from "node:fs";
import { rm } from "node:fs/promises";
import { basename, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const contentDir = join(repoRoot, "content");
const recipeDir = join(contentDir, "recipes");
const rustDir = join(repoRoot, "build-md");
const rustManifest = join(rustDir, "Cargo.toml");
const buildMd = join(rustDir, "target", "release", "build-md");
const vendorScript = join(repoRoot, "scripts", "vendor.mjs");

// Editors and git often emit a burst of events for a single save.
const debounceMs = 75;

const watchers = [];

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: repoRoot, stdio: "inherit" });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`${command} ${args.join(" ")} exited with code ${code}`));
      }
    });
  });
}

function report(label, error) {
  console.error(`\n[dev] ${label} failed: ${error.message}\n`);
}

const queue = new Map();
let flushTimer = null;

function schedule(key, task) {
  queue.set(key, task);
  clearTimeout(flushTimer);
  flushTimer = setTimeout(flush, debounceMs);
}

async function flush() {
  const tasks = [...queue.values()];
  queue.clear();

  for (const [label, task] of tasks) {
    try {
      await task();
    } catch (error) {
      report(label, error);
    }
  }
}

function markdownFor(cookFile) {
  return join(dirname(cookFile), `${basename(cookFile, ".cook")}.md`);
}

async function compileRecipe(cookFile) {
  const markdownFile = markdownFor(cookFile);

  if (!existsSync(cookFile)) {
    await rm(markdownFile, { force: true });
    console.log(`[dev] removed ${relative(repoRoot, markdownFile)}`);
    return;
  }

  await run(buildMd, [cookFile]);
  console.log(`[dev] rebuilt ${relative(repoRoot, markdownFile)}`);
}

async function rebuildRust() {
  await run("cargo", ["build", "--release", "--manifest-path", rustManifest]);
  await run(buildMd, [recipeDir]);
}

function watchDir(target, options, handler) {
  watchers.push(watch(target, options, handler));
}

function watchRecipes() {
  watchDir(contentDir, { recursive: true }, (_event, fileName) => {
    if (!fileName?.endsWith(".cook")) return;
    const cookFile = join(contentDir, fileName);
    schedule(fileName, () => compileRecipe(cookFile));
  });
}

function watchRust() {
  // Only the sources and the manifest; build-md/target would otherwise feed
  // every cargo build back into the watcher.
  watchDir(join(rustDir, "src"), { recursive: true }, () => schedule("build-md", rebuildRust));
  watchDir(rustManifest, {}, () => schedule("build-md", rebuildRust));
}

function startZola() {
  const zola = spawn("zola", ["serve", ...process.argv.slice(2)], {
    cwd: repoRoot,
    stdio: "inherit",
  });

  zola.on("error", (error) => {
    report("zola serve", error);
    shutdown(1);
  });
  zola.on("exit", (code) => shutdown(code ?? 0));

  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => {
      zola.kill(signal);
      shutdown(0);
    });
  }
}

let shuttingDown = false;

// The watchers hold the event loop open, so shutting down has to close them
// explicitly or Ctrl-C would leave this process hanging around.
function shutdown(code) {
  if (shuttingDown) return;
  shuttingDown = true;

  clearTimeout(flushTimer);
  for (const watcher of watchers) watcher.close();
  process.exit(code);
}

async function main() {
  await run(process.execPath, [vendorScript]);
  await run("cargo", ["build", "--release", "--manifest-path", rustManifest]);
  await run(buildMd, [recipeDir]);

  console.log("[dev] watching content/**/*.cook and build-md/src");
  watchRecipes();
  watchRust();
  startZola();
}

main().catch((error) => {
  report("startup", error);
  shutdown(1);
});
