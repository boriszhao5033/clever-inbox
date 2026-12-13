#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { withBuildLock } from "./buildLock.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SITE_ORIGIN = "https://clever-inbox.mymemosync.com";
const DOWNLOADS_URL = `${SITE_ORIGIN}/downloads`;
const UPDATE_MANIFEST_URL = `${DOWNLOADS_URL}/updates.json`;
const GITHUB_REPO_URL = "https://github.com/Boriszhao5033/clever-inbox";
const EXTENSION_ID = "clever-inbox@local.extension";
const THUNDERBIRD_MIN_VERSION = "128.0";
const LATEST_FILE_NAME = "clever-inbox-latest.xpi";
const TSC_BIN = join(ROOT, "node_modules", "typescript", "bin", "tsc");
const VITE_BIN = join(ROOT, "node_modules", "vite", "bin", "vite.js");
const SITE_CONFIG = join(ROOT, "vite.site.config.ts");
const PACKAGE_XPI_SCRIPT = join(ROOT, "scripts", "package-xpi.mjs");
const SITE_DIST = join(ROOT, "site-dist");

function fail(message) {
  throw new Error(`build-site: ${message}`);
}

function ensure(condition, message) {
  if (!condition) fail(message);
}

function step(label) {
  console.log(`\n[build-site] ${label}`);
}

function readJson(relativePath) {
  const fullPath = join(ROOT, relativePath);
  ensure(existsSync(fullPath), `missing ${relativePath}`);
  try {
    return JSON.parse(readFileSync(fullPath, "utf8"));
  } catch (error) {
    fail(`cannot parse ${relativePath}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function runNode(scriptPath, args, extraEnv = {}) {
  ensure(existsSync(scriptPath), `missing executable script ${scriptPath}`);
  execFileSync(process.execPath, [scriptPath, ...args], {
    cwd: ROOT,
    stdio: "inherit",
    env: { ...process.env, NODE_ENV: "production", ...extraEnv },
  });
}

function writeUtf8(relativePath, text) {
  writeFileSync(join(ROOT, relativePath), text, { encoding: "utf8" });
}

function sha256OfFile(fullPath) {
  return createHash("sha256").update(readFileSync(fullPath)).digest("hex");
}

function main() {
  step("1/14 verifying package.json and public/manifest.json");
  const pkg = readJson("package.json");
  const manifest = readJson("public/manifest.json");
  const version = typeof pkg.version === "string" ? pkg.version.trim() : "";
  ensure(version.length > 0, "package.json version is empty");
  const manifestVersion = typeof manifest.version === "string" ? manifest.version.trim() : "";
  ensure(
    manifestVersion === version,
    `version mismatch: package.json=${version || "(empty)"} public/manifest.json=${manifestVersion || "(empty)"}`,
  );
  const gecko = manifest.browser_specific_settings?.gecko;
  ensure(gecko?.id === EXTENSION_ID, `public/manifest.json gecko.id must be ${EXTENSION_ID}`);
  ensure(
    gecko?.strict_min_version === THUNDERBIRD_MIN_VERSION,
    `public/manifest.json gecko.strict_min_version must be ${THUNDERBIRD_MIN_VERSION}`,
  );
  console.log(`[build-site] version=${version} id=${EXTENSION_ID} minVersion=${THUNDERBIRD_MIN_VERSION}`);

  step("2/14 type-checking the whole repository (tsc --noEmit)");
  runNode(TSC_BIN, ["--noEmit"]);

  step("3/14 building the extension production bundle (vite build)");
  runNode(VITE_BIN, ["build"]);
  ensure(existsSync(join(ROOT, "dist", "manifest.json")), "dist/manifest.json was not produced");

  step("4/14 packaging the self-hosted XPI (scripts/package-xpi.mjs)");
  runNode(PACKAGE_XPI_SCRIPT, []);

  step("5/14 hashing the packaged XPI");
  const xpiFileName = `clever-inbox-v${version}.xpi`;
  const xpiPath = join(ROOT, xpiFileName);
  ensure(existsSync(xpiPath), `expected archive ${xpiFileName} was not produced`);
  const xpiBuffer = readFileSync(xpiPath);
  const sizeBytes = xpiBuffer.length;
  ensure(sizeBytes > 0, `${xpiFileName} is empty`);
  const sha256 = createHash("sha256").update(xpiBuffer).digest("hex");
  ensure(/^[a-f0-9]{64}$/.test(sha256), "sha256 must be 64 lowercase hexadecimal characters");
  const builtAt = new Date().toISOString();
  console.log(`[build-site] ${xpiFileName} ${sizeBytes} bytes sha256=${sha256}`);

  step("6/14 assembling release metadata");
  const releaseMeta = {
    version,
    fileName: xpiFileName,
    sizeBytes,
    sha256,
    builtAt,
    downloadUrl: `${DOWNLOADS_URL}/${xpiFileName}`,
    latestUrl: `${DOWNLOADS_URL}/${LATEST_FILE_NAME}`,
    updateManifestUrl: UPDATE_MANIFEST_URL,
    githubReleaseUrl: `${GITHUB_REPO_URL}/releases/download/v${version}/${xpiFileName}`,
  };

  step("7/14 building the website with the release metadata compiled in");
  runNode(VITE_BIN, ["build", "--config", SITE_CONFIG], {
    CI_RELEASE_META_JSON: JSON.stringify(releaseMeta),
  });
  ensure(existsSync(join(SITE_DIST, "index.html")), "site-dist/index.html was not produced");

  step("8/14 copying the XPI into site-dist/downloads");
  const downloadsDir = join(SITE_DIST, "downloads");
  mkdirSync(downloadsDir, { recursive: true });
  const versionedSiteXpi = join(downloadsDir, xpiFileName);
  const latestSiteXpi = join(downloadsDir, LATEST_FILE_NAME);
  copyFileSync(xpiPath, versionedSiteXpi);
  copyFileSync(xpiPath, latestSiteXpi);

  step("9/14 re-verifying copied archive hashes");
  const copiedSha = sha256OfFile(versionedSiteXpi);
  ensure(copiedSha === sha256, `copied ${xpiFileName} sha256 ${copiedSha} does not match ${sha256}`);
  const latestSha = sha256OfFile(latestSiteXpi);
  ensure(latestSha === sha256, `copied ${LATEST_FILE_NAME} sha256 ${latestSha} does not match ${sha256}`);
  ensure(
    statSync(versionedSiteXpi).size === sizeBytes && statSync(latestSiteXpi).size === sizeBytes,
    "copied archive size does not match the packaged archive",
  );

  step("10/14 writing site-dist/downloads/updates.json");
  const updatesDocument = {
    addons: {
      [EXTENSION_ID]: {
        updates: [
          {
            version,
            update_link: releaseMeta.downloadUrl,
            update_hash: `sha256:${sha256}`,
            applications: {
              gecko: {
                strict_min_version: THUNDERBIRD_MIN_VERSION,
              },
            },
          },
        ],
      },
    },
  };
  writeUtf8("site-dist/downloads/updates.json", `${JSON.stringify(updatesDocument, null, 2)}\n`);

  step("11/14 writing site-dist/downloads/SHA256SUMS.txt");
  writeUtf8(
    "site-dist/downloads/SHA256SUMS.txt",
    `${sha256}  ${xpiFileName}\n${sha256}  ${LATEST_FILE_NAME}\n`,
  );

  step("12/14 writing site-dist/downloads/release-meta.json");
  writeUtf8("site-dist/downloads/release-meta.json", `${JSON.stringify(releaseMeta, null, 2)}\n`);

  step("13/14 writing site-dist/_headers");
  const headers = [
    "/downloads/*.xpi",
    "  Content-Type: application/octet-stream",
    "  Content-Disposition: attachment",
    "  X-Content-Type-Options: nosniff",
    "  Cache-Control: public, max-age=3600",
    "",
    "/downloads/updates.json",
    "  Content-Type: application/json; charset=utf-8",
    "  Cache-Control: public, max-age=300",
    "  Access-Control-Allow-Origin: *",
  ].join("\n");
  writeUtf8("site-dist/_headers", `${headers}\n`);

  step("14/14 release artifacts summary");
  console.log(`  version        : ${version}`);
  console.log(`  extension id   : ${EXTENSION_ID}`);
  console.log(`  xpi file       : ${xpiFileName}`);
  console.log(`  size           : ${sizeBytes} bytes (${(sizeBytes / 1024).toFixed(1)} KB)`);
  console.log(`  sha256         : ${sha256}`);
  console.log(`  download url   : ${releaseMeta.downloadUrl}`);
  console.log(`  latest url     : ${releaseMeta.latestUrl}`);
  console.log(`  updates url    : ${releaseMeta.updateManifestUrl}`);
  console.log(`  github release : ${releaseMeta.githubReleaseUrl}`);
  console.log("  generated files:");
  for (const relativePath of [
    "site-dist/index.html",
    "site-dist/_headers",
    `site-dist/downloads/${xpiFileName}`,
    `site-dist/downloads/${LATEST_FILE_NAME}`,
    "site-dist/downloads/updates.json",
    "site-dist/downloads/SHA256SUMS.txt",
    "site-dist/downloads/release-meta.json",
  ]) {
    ensure(existsSync(join(ROOT, relativePath)), `expected generated file ${relativePath} is missing`);
    console.log(`    - ${relativePath}`);
  }
  console.log("\n[build-site] done");
}

withBuildLock(main);