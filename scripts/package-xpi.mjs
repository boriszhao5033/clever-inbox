import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { deflateRawSync } from "node:zlib";

const ROOT = process.cwd();
const DIST = join(ROOT, "dist");
const PACKAGE_JSON = join(ROOT, "package.json");
const REQUIRED_ENTRIES = ["manifest.json", "background.js", "dashboard.html", "dashboard.js"];
const SELF_HOSTED_UPDATE_URL = "https://clever-inbox.mymemosync.com/downloads/updates.json";
const VALID_CHANNELS = ["selfhosted", "atn"];
const DOS_TIME = 0;
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function fail(message) {
  throw new Error(`package-xpi: ${message}`);
}

function parseChannel(argv) {
  let channel = "selfhosted";
  for (const arg of argv) {
    if (!arg.startsWith("--channel")) continue;
    const separator = arg.indexOf("=");
    const value = separator >= 0 ? arg.slice(separator + 1) : "";
    if (!VALID_CHANNELS.includes(value)) {
      fail(`unsupported --channel value "${value}"; expected "selfhosted" or "atn"`);
    }
    channel = value;
  }
  return channel;
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ byte) & 0xff];
  return (crc ^ 0xffffffff) >>> 0;
}

function collectFiles(dir, base) {
  const entries = readdirSync(dir, { withFileTypes: true }).sort((left, right) =>
    left.name.localeCompare(right.name, "en"),
  );
  const files = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...collectFiles(full, base));
    else if (entry.isFile()) files.push(relative(base, full).split(sep).join("/"));
  }
  return files;
}

function validateManifest(manifest, channel) {
  if (manifest.manifest_version !== 3) fail("dist/manifest.json manifest_version must be 3");
  const gecko = manifest.browser_specific_settings?.gecko;
  if (gecko?.id !== "clever-inbox@local.extension") fail("dist/manifest.json gecko.id is invalid");
  if (gecko?.strict_min_version !== "128.0") fail("dist/manifest.json strict_min_version is invalid");
  if (channel === "selfhosted" && gecko?.update_url !== SELF_HOSTED_UPDATE_URL) {
    fail(`dist/manifest.json gecko.update_url must be ${SELF_HOSTED_UPDATE_URL} for the selfhosted channel`);
  }
  const background = manifest.background;
  if (!Array.isArray(background?.scripts) || !background.scripts.includes("background.js")) {
    fail("dist/manifest.json background.scripts must include background.js");
  }
  if (background?.type !== "module") fail("dist/manifest.json background.type must be module");
  const visibleAscii = /^[\x20-\x7E]+$/;
  for (const [label, value] of [
    ["name", manifest.name],
    ["short_name", manifest.short_name],
    ["description", manifest.description],
    ["action.default_title", manifest.action?.default_title],
  ]) {
    if (typeof value !== "string" || !visibleAscii.test(value)) {
      fail(`dist/manifest.json ${label} must be non-empty visible ASCII`);
    }
  }
}

function main() {
  const channel = parseChannel(process.argv.slice(2));
  if (!existsSync(DIST) || !statSync(DIST).isDirectory()) {
    fail("dist/ directory is missing; run npm run build first");
  }
  const version = JSON.parse(readFileSync(PACKAGE_JSON, "utf8")).version;
  if (typeof version !== "string" || version.length === 0) fail("package.json version is missing");
  const fileNames = collectFiles(DIST, DIST).sort((left, right) => left.localeCompare(right, "en"));
  for (const required of REQUIRED_ENTRIES) {
    if (!fileNames.includes(required)) fail(`dist/ is missing ${required}`);
  }
  const manifest = JSON.parse(readFileSync(join(DIST, "manifest.json"), "utf8"));
  validateManifest(manifest, channel);

  let manifestOverride = null;
  if (channel === "atn") {
    const packaged = JSON.parse(JSON.stringify(manifest));
    delete packaged.browser_specific_settings.gecko.update_url;
    manifestOverride = Buffer.from(JSON.stringify(packaged, null, 2) + "\n", "utf8");
  }

  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const name of fileNames) {
    const source = name === "manifest.json" && manifestOverride !== null
      ? manifestOverride
      : readFileSync(join(DIST, ...name.split("/")));
    const data = source;
    const compressed = deflateRawSync(data);
    const crc = crc32(data);
    const nameBytes = Buffer.from(name, "utf8");

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBytes, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBytes);

    offset += local.length + nameBytes.length + compressed.length;
  }

  const centralSize = centralParts.reduce((total, part) => total + part.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(fileNames.length, 8);
  eocd.writeUInt16LE(fileNames.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  const archive = Buffer.concat([...localParts, ...centralParts, eocd]);
  const suffix = channel === "atn" ? "-atn" : "";
  const outputName = `clever-inbox-v${version}${suffix}.xpi`;
  const outputPath = join(ROOT, outputName);
  writeFileSync(outputPath, archive);
  console.log(`Wrote ${outputName}`);
  console.log(`Channel: ${channel}`);
  console.log(`Entries: ${fileNames.length}`);
  console.log(`Bytes: ${archive.length}`);
}

main();
