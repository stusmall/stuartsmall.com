#!/usr/bin/env node
// Copies third-party front-end assets out of node_modules and into
// static/vendor/, the directory zola publishes as-is. Run with `npm run vendor`.
//
// Everything generated lands under static/vendor/ so it stays visually
// separate from hand-written assets, and the whole subtree is gitignored, so a
// fresh clone only needs `npm install` to get a complete static/ directory.

import { copyFile, mkdir, readFile, readdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const nodeModules = join(repoRoot, "node_modules");
const staticDir = join(repoRoot, "static");

// `package` is the name under node_modules, `dir` is where it lands in
// static/vendor/.  The relative positions inside each bundle matter: both
// stylesheets load their webfonts through a ../ relative path, so css/ and the
// font directory have to keep the same relationship they have in the package.
// Flattening them makes the browser request URLs that were never published.
const bundles = [
  {
    package: "bootstrap",
    dir: "bootstrap",
    files: [
      ["dist/css/bootstrap.min.css", "css/bootstrap.min.css"],
      ["dist/js/bootstrap.min.js", "js/bootstrap.min.js"],
    ],
  },
  {
    // Not `font-awesome`: that package is frozen at 4.7.0 and deprecated.
    // This is the scoped package Font Awesome moved to at v5.
    package: "@fortawesome/fontawesome-free",
    dir: "font-awesome",
    files: [["css/all.min.css", "css/all.min.css"]],
    fonts: "webfonts",
  },
];

// Returns true when the destination was actually rewritten. Skipping identical
// content keeps mtimes stable so `zola serve` does not rebuild for nothing.
async function copyIfChanged(source, destination) {
  const [contents, existing] = await Promise.all([
    readFile(source),
    readFile(destination).catch(() => null),
  ]);

  if (existing !== null && existing.equals(contents)) {
    return false;
  }

  await mkdir(dirname(destination), { recursive: true });
  await copyFile(source, destination);
  return true;
}

const missing = [];
let copied = 0;
let unchanged = 0;

async function vendor(source, destination) {
  try {
    if (await copyIfChanged(source, destination)) {
      copied += 1;
      console.log(`vendored ${destination.slice(repoRoot.length + 1)}`);
    } else {
      unchanged += 1;
    }
  } catch (error) {
    if (error.code === "ENOENT") {
      missing.push(source.slice(nodeModules.length + 1));
      return;
    }
    throw error;
  }
}

for (const bundle of bundles) {
  const packageRoot = join(nodeModules, bundle.package);
  const destRoot = join(staticDir, "vendor", bundle.dir);

  for (const [from, to] of bundle.files ?? []) {
    await vendor(join(packageRoot, from), join(destRoot, to));
  }

  if (bundle.fonts) {
    const fontSource = join(packageRoot, bundle.fonts);
    let entries;
    try {
      entries = await readdir(fontSource);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      missing.push(`${bundle.package}/${bundle.fonts}`);
      continue;
    }

    for (const entry of entries) {
      await vendor(join(fontSource, entry), join(destRoot, bundle.fonts, entry));
    }
  }
}

if (missing.length > 0) {
  console.error(
    `Missing vendored assets:\n${missing.map((path) => `  - node_modules/${path}`).join("\n")}\n` +
      "Run `npm install` to fetch them."
  );
  process.exit(1);
}

console.log(`vendor: ${copied} copied, ${unchanged} up to date`);
