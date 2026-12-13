import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CleverInboxStore } from "../src/index";
import { ALL_SLOTS, KEY_TEMPLATE_FILENAME, importKeyFileText } from "../src/ui/services/keyFile";
import {
  DEFAULT_DEEPSEEK_BASE_URL,
  DEFAULT_DEEPSEEK_MODEL,
  KEY_CONFIG_FILENAME,
  generateKeyConfigJson,
  generateKeyConfigObject,
  maskApiKeyForPreview,
} from "../site/src/lib/keyConfigGenerator";
import { withBuildLock } from "../scripts/buildLock.mjs";

const ROOT = process.cwd();
const VERSION = "1.1.0";
const XPI_NAME = `clever-inbox-v${VERSION}.xpi`;
const ATN_XPI_NAME = `clever-inbox-v${VERSION}-atn.xpi`;
const LATEST_XPI_NAME = "clever-inbox-latest.xpi";
const EXTENSION_ID = "clever-inbox@local.extension";
const SITE_ORIGIN = "https://clever-inbox.mymemosync.com";
const DOWNLOADS_ORIGIN = `${SITE_ORIGIN}/downloads`;
const UPDATES_URL = `${DOWNLOADS_ORIGIN}/updates.json`;
const GITHUB_REPO_URL = "https://github.com/Boriszhao5033/clever-inbox";
const TEST_API_KEY = "sk-deepseek-test-key-1234567890";

interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localOffset: number;
}

function findEocd(buffer: Buffer): number {
  for (let offset = buffer.length - 22; offset >= 0; offset -= 1) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) return offset;
  }
  throw new Error("EOCD record not found");
}

function readCentralDirectory(buffer: Buffer): ZipEntry[] {
  const eocd = findEocd(buffer);
  const total = buffer.readUInt16LE(eocd + 10);
  const directorySize = buffer.readUInt32LE(eocd + 12);
  const directoryOffset = buffer.readUInt32LE(eocd + 16);
  expect(directoryOffset + directorySize).toBe(eocd);
  const entries: ZipEntry[] = [];
  let cursor = directoryOffset;
  for (let index = 0; index < total; index += 1) {
    expect(buffer.readUInt32LE(cursor)).toBe(0x02014b50);
    const method = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const name = buffer.toString("utf8", cursor + 46, cursor + 46 + nameLength);
    entries.push({ name, method, compressedSize, uncompressedSize, localOffset });
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  expect(cursor).toBe(directoryOffset + directorySize);
  return entries;
}

function extractEntry(buffer: Buffer, entry: ZipEntry): Buffer {
  const local = entry.localOffset;
  expect(buffer.readUInt32LE(local)).toBe(0x04034b50);
  const nameLength = buffer.readUInt16LE(local + 26);
  const extraLength = buffer.readUInt16LE(local + 28);
  const start = local + 30 + nameLength + extraLength;
  const payload = buffer.subarray(start, start + entry.compressedSize);
  const data = entry.method === 0 ? Buffer.from(payload) : inflateRawSync(payload);
  expect(data.length).toBe(entry.uncompressedSize);
  return data;
}

function readPackagedManifest(archive: Buffer): Record<string, unknown> {
  const entry = readCentralDirectory(archive).find((candidate) => candidate.name === "manifest.json");
  if (entry === undefined) throw new Error("manifest.json entry is missing from the archive");
  return requiredRecord(JSON.parse(extractEntry(archive, entry).toString("utf8")), "manifest.json");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requiredRecord(value: unknown, label: string): Record<string, unknown> {
  if (!isRecord(value)) throw new Error(`${label} must be an object`);
  return value;
}

function requiredString(record: Record<string, unknown>, key: string, label: string): string {
  const value = record[key];
  if (typeof value !== "string" || value.length === 0) throw new Error(`${label}.${key} must be a non-empty string`);
  return value;
}

function requiredNumber(record: Record<string, unknown>, key: string, label: string): number {
  const value = record[key];
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`${label}.${key} must be a finite number`);
  return value;
}

function sha256Of(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("hex");
}

function readJsonUnknown(absolutePath: string): unknown {
  return JSON.parse(readFileSync(absolutePath, "utf8"));
}

function utf8BomPresent(buffer: Buffer): boolean {
  return buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf;
}

const TEXT_EXTENSIONS = [".json", ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".css", ".html", ".htm", ".md", ".txt", ".yml", ".yaml", ".svg"];

function isTextFile(name: string): boolean {
  const lower = name.toLowerCase();
  return TEXT_EXTENSIONS.some((extension) => lower.endsWith(extension));
}

function collectTextFiles(target: string): string[] {
  if (!existsSync(target)) return [];
  const stat = statSync(target);
  if (!stat.isDirectory()) return isTextFile(target) ? [target] : [];
  const files: string[] = [];
  for (const entry of readdirSync(target, { withFileTypes: true })) {
    const child = join(target, entry.name);
    if (entry.isDirectory()) files.push(...collectTextFiles(child));
    else if (isTextFile(entry.name)) files.push(child);
  }
  return files;
}

describe("Phase 5.22 local key generator interop with the real key file importer", () => {
  const store = new CleverInboxStore("Phase522KeyInterop");

  afterAll(async () => {
    await store.delete();
  });

  it("shares one canonical key-configuration file name", () => {
    expect(KEY_CONFIG_FILENAME).toBe("clever-inbox.keys.json");
    expect(KEY_CONFIG_FILENAME).toBe(KEY_TEMPLATE_FILENAME);
    expect(DEFAULT_DEEPSEEK_BASE_URL).toBe("https://api.deepseek.com");
    expect(DEFAULT_DEEPSEEK_MODEL).toBe("deepseek-flash");
    expect(ALL_SLOTS).toEqual([
      "tier1",
      "tier2",
      "tier3",
      "vision",
      "table_organize",
      "rule_plan",
      "config_optimize",
      "chat",
      "data_repair",
      "email_translate",
    ]);
  });

  it("imports a browser-generated JSON key file losslessly into all ten slots", async () => {
    const rawText = generateKeyConfigJson({ apiKey: TEST_API_KEY });
    const result = await importKeyFileText(rawText, store);
    expect(result.importedCount).toBe(ALL_SLOTS.length);
    expect(result.importedCount).toBe(10);
    expect(result.transientPrimary).toEqual({
      slot: "tier1",
      baseUrl: "https://api.deepseek.com",
      apiKey: TEST_API_KEY,
      model: "deepseek-flash",
    });

    const namedKeys = await store.listNamedKeys();
    expect(namedKeys).toHaveLength(1);
    const primary = namedKeys[0];
    expect(primary).toBeDefined();
    if (primary === undefined) return;
    expect(primary.name).toBe("Primary");
    expect(primary.baseUrl).toBe("https://api.deepseek.com");
    expect(primary.hasApiKey).toBe(true);

    const bindings = await store.listSlotBindings();
    expect(bindings).toHaveLength(ALL_SLOTS.length);
    const bySlot = new Map(bindings.map((binding) => [binding.slot, binding] as const));
    const tier1 = bySlot.get("tier1");
    expect(tier1).toBeDefined();
    if (tier1 === undefined) return;
    expect(tier1.keyId).toBe(primary.id);
    expect(tier1.model).toBe("deepseek-flash");
    expect(tier1.usePrimarySlot).toBeUndefined();
    for (const slot of ALL_SLOTS) {
      if (slot === "tier1") continue;
      const binding = bySlot.get(slot);
      expect(binding, `${slot} binding must exist`).toBeDefined();
      if (binding === undefined) continue;
      expect(binding.usePrimarySlot).toBe(true);
      expect(binding.keyId).toBe(primary.id);
    }
  });

  it("emits a valid pre-configuration template when the API key is left blank", () => {
    const parsed: unknown = JSON.parse(generateKeyConfigJson());
    const root = requiredRecord(parsed, "keyConfig");
    const primaryConfig = requiredRecord(root["primary"], "primary");
    expect(requiredString(primaryConfig, "baseUrl", "primary")).toBe("https://api.deepseek.com");
    expect(requiredString(primaryConfig, "model", "primary")).toBe("deepseek-flash");
    expect(primaryConfig["apiKey"]).toBe("");
    expect(root["usePrimaryForAll"]).toBe(true);
    const slots = requiredRecord(root["slots"], "slots");
    expect(Object.keys(slots).sort()).toEqual(
      ALL_SLOTS.filter((slot) => slot !== "tier1").slice().sort(),
    );
    for (const slot of ALL_SLOTS) {
      if (slot === "tier1") continue;
      const entry = requiredRecord(slots[slot], `slots.${slot}`);
      expect(entry["usePrimarySlot"]).toBe(true);
      expect(entry["baseUrl"]).toBe("");
      expect(entry["apiKey"]).toBe("");
      expect(entry["model"]).toBe("");
    }
    expect(generateKeyConfigObject().primary.apiKey).toBe("");
  });

  it("masks preview secrets without ever exposing the full key", () => {
    const masked = maskApiKeyForPreview("sk-abcdef1234567890");
    expect(masked.startsWith("sk-")).toBe(true);
    expect(masked.endsWith("7890")).toBe(true);
    expect(masked).not.toContain("abcdef123456");
    expect(masked).not.toBe("sk-abcdef1234567890");
    expect(masked.length).toBeLessThan("sk-abcdef1234567890".length);
    expect(maskApiKeyForPreview("")).toBe("");
  });
});

describe("Phase 5.22 build:site artifacts, anti-hijack _headers and byte-exact updates.json", () => {
  let versionedArchive: Buffer = Buffer.alloc(0);
  let sha256 = "";

  beforeAll(() => {
    execFileSync(process.execPath, [join(ROOT, "scripts", "build-site.mjs")], {
      cwd: ROOT,
      stdio: "ignore",
      env: { ...process.env, NODE_ENV: "production" },
    });
    versionedArchive = readFileSync(join(ROOT, "site-dist", "downloads", XPI_NAME));
    sha256 = sha256Of(versionedArchive);
  }, 180_000);

  it("produces the bilingual site without leaking the extension manifest", () => {
    const indexPath = join(ROOT, "site-dist", "index.html");
    expect(existsSync(indexPath)).toBe(true);
    const indexText = readFileSync(indexPath, "utf8");
    expect(indexText).toContain("ci-site-theme");
    expect(indexText).toContain("data-theme");
    expect(indexText).toMatch(/<script[^>]*>[\s\S]*prefers-color-scheme[\s\S]*<\/script>/);
    expect(existsSync(join(ROOT, "site-dist", "manifest.json"))).toBe(false);
    expect(utf8BomPresent(readFileSync(indexPath))).toBe(false);
  });

  it("ships anti-hijack download headers in a BOM-free _headers file", () => {
    const headersPath = join(ROOT, "site-dist", "_headers");
    expect(existsSync(headersPath)).toBe(true);
    const raw = readFileSync(headersPath);
    expect(utf8BomPresent(raw)).toBe(false);
    const text = raw.toString("utf8");
    const xpiSectionStart = text.indexOf("/downloads/*.xpi");
    const updatesSectionStart = text.indexOf("/downloads/updates.json");
    expect(xpiSectionStart).toBeGreaterThanOrEqual(0);
    expect(updatesSectionStart).toBeGreaterThan(xpiSectionStart);
    const xpiSection = text.slice(xpiSectionStart, updatesSectionStart);
    expect(xpiSection).toContain("Content-Type: application/octet-stream");
    expect(xpiSection).toContain("Content-Disposition: attachment");
    expect(xpiSection).toContain("X-Content-Type-Options: nosniff");
    const updatesSection = text.slice(updatesSectionStart);
    expect(updatesSection).toContain("Content-Type: application/json; charset=utf-8");
    expect(updatesSection).toContain("Access-Control-Allow-Origin: *");
  });

  it("publishes byte-identical archives at the root and under site-dist/downloads", () => {
    const rootArchive = readFileSync(join(ROOT, XPI_NAME));
    const latestArchive = readFileSync(join(ROOT, "site-dist", "downloads", LATEST_XPI_NAME));
    expect(rootArchive.equals(versionedArchive)).toBe(true);
    expect(latestArchive.equals(versionedArchive)).toBe(true);
    expect(versionedArchive.length).toBeGreaterThan(10_000);
    expect(versionedArchive.readUInt32LE(0)).toBe(0x04034b50);
  });

  it("writes updates.json whose sha256 is byte-for-byte identical to the packaged XPI", () => {
    expect(sha256).toMatch(/^[a-f0-9]{64}$/);
    const updatesRoot = requiredRecord(readJsonUnknown(join(ROOT, "site-dist", "downloads", "updates.json")), "updates.json");
    const addons = requiredRecord(updatesRoot["addons"], "addons");
    const addon = requiredRecord(addons[EXTENSION_ID], `addons.${EXTENSION_ID}`);
    const updates = addon["updates"];
    if (!Array.isArray(updates) || updates.length === 0) throw new Error("updates must be a non-empty array");
    const first = requiredRecord(updates[0], "updates[0]");
    expect(requiredString(first, "version", "updates[0]")).toBe(VERSION);
    expect(requiredString(first, "update_link", "updates[0]")).toBe(`${DOWNLOADS_ORIGIN}/${XPI_NAME}`);
    expect(requiredString(first, "update_hash", "updates[0]")).toBe(`sha256:${sha256}`);
    const applications = requiredRecord(first["applications"], "updates[0].applications");
    const gecko = requiredRecord(applications["gecko"], "updates[0].applications.gecko");
    expect(requiredString(gecko, "strict_min_version", "gecko")).toBe("128.0");
  });

  it("keeps SHA256SUMS, release-meta and the compiled JS bundle in sync with the real archive", () => {
    const sums = readFileSync(join(ROOT, "site-dist", "downloads", "SHA256SUMS.txt"), "utf8");
    expect(sums).toBe(`${sha256}  ${XPI_NAME}\n${sha256}  ${LATEST_XPI_NAME}\n`);

    const meta = requiredRecord(readJsonUnknown(join(ROOT, "site-dist", "downloads", "release-meta.json")), "release-meta.json");
    expect(requiredString(meta, "sha256", "release-meta.json")).toBe(sha256);
    expect(requiredNumber(meta, "sizeBytes", "release-meta.json")).toBe(versionedArchive.length);
    expect(requiredString(meta, "version", "release-meta.json")).toBe(VERSION);
    expect(requiredString(meta, "downloadUrl", "release-meta.json")).toBe(`${DOWNLOADS_ORIGIN}/${XPI_NAME}`);
    expect(requiredString(meta, "updateManifestUrl", "release-meta.json")).toBe(UPDATES_URL);
    expect(requiredString(meta, "githubReleaseUrl", "release-meta.json")).toBe(`${GITHUB_REPO_URL}/releases/download/v${VERSION}/${XPI_NAME}`);

    const assetsDir = join(ROOT, "site-dist", "assets");
    expect(existsSync(assetsDir)).toBe(true);
    const jsBundles = readdirSync(assetsDir).filter((name) => name.endsWith(".js"));
    expect(jsBundles.length).toBeGreaterThan(0);
    const bundleText = jsBundles.map((name) => readFileSync(join(assetsDir, name), "utf8")).join("\n");
    expect(bundleText).toContain(sha256);
    expect(bundleText).toContain(VERSION);
  });

  it("keeps every website-only string out of the extension bundle and the packaged XPI", () => {
    const forbidden = ["keygen-download-btn", "hero-lattice-canvas", "vite.site.config"];
    const distFiles = collectTextFiles(join(ROOT, "dist"));
    expect(distFiles.length).toBeGreaterThan(0);
    for (const file of distFiles) {
      const text = readFileSync(file, "utf8");
      for (const needle of forbidden) {
        expect(text.includes(needle), `${file} must not contain ${needle}`).toBe(false);
      }
    }
    for (const entry of readCentralDirectory(versionedArchive)) {
      if (!isTextFile(entry.name)) continue;
      const text = extractEntry(versionedArchive, entry).toString("utf8");
      for (const needle of forbidden) {
        expect(text.includes(needle), `${entry.name} must not contain ${needle}`).toBe(false);
      }
    }
  });
});

describe("Phase 5.22 dual-channel packaging strips update_url from the ATN archive only", () => {
  it("removes update_url in memory while the on-disk manifests and default archive keep it", () => {
    const atnPath = join(ROOT, ATN_XPI_NAME);
    try {
      withBuildLock(() => {
        execFileSync(process.execPath, [join(ROOT, "scripts", "package-xpi.mjs"), "--channel=atn"], {
          cwd: ROOT,
          stdio: "ignore",
        });
      });
      expect(existsSync(atnPath)).toBe(true);
      const atnManifest = readPackagedManifest(readFileSync(atnPath));
      expect(requiredString(atnManifest, "version", "atn manifest")).toBe(VERSION);
      const atnGecko = requiredRecord(
        requiredRecord(atnManifest["browser_specific_settings"], "browser_specific_settings")["gecko"],
        "browser_specific_settings.gecko",
      );
      expect(requiredString(atnGecko, "id", "atn gecko")).toBe(EXTENSION_ID);
      expect(atnGecko["update_url"]).toBeUndefined();

      for (const manifestPath of [join(ROOT, "public", "manifest.json"), join(ROOT, "dist", "manifest.json")]) {
        const manifest = requiredRecord(readJsonUnknown(manifestPath), manifestPath);
        const gecko = requiredRecord(
          requiredRecord(manifest["browser_specific_settings"], `${manifestPath}.browser_specific_settings`)["gecko"],
          `${manifestPath}.gecko`,
        );
        expect(gecko["update_url"]).toBe(UPDATES_URL);
      }
      const defaultGecko = requiredRecord(
        requiredRecord(readPackagedManifest(readFileSync(join(ROOT, XPI_NAME)))["browser_specific_settings"], "default gecko root")["gecko"],
        "default packaged gecko",
      );
      expect(defaultGecko["update_url"]).toBe(UPDATES_URL);
    } finally {
      if (existsSync(atnPath)) rmSync(atnPath, { force: true });
    }
  });
});

describe("Phase 5.22 canonical domains, open-source repository and GitHub Actions workflows", () => {
  const rootFiles = [
    "README.md",
    "README.zh-CN.md",
    "AGENTS.md",
    "SPEC.md",
    "UI_SPEC.md",
    "UI_CONTRACT.md",
    "HANDOVER.md",
    "package.json",
    "public/manifest.json",
  ];

  function auditFiles(): string[] {
    const files = new Set<string>();
    for (const name of rootFiles) {
      const absolute = join(ROOT, name);
      if (existsSync(absolute)) files.add(absolute);
    }
    for (const dir of [join(ROOT, "docs"), join(ROOT, "src", "docs"), join(ROOT, "public", "manuals"), join(ROOT, "site", "src"), join(ROOT, ".github", "workflows")]) {
      for (const file of collectTextFiles(dir)) files.add(file);
    }
    return Array.from(files).sort((left, right) => left.localeCompare(right, "en"));
  }

  it("keeps every audited file UTF-8 without BOM and free of replacement characters", () => {
    const files = auditFiles();
    expect(files.length).toBeGreaterThan(20);
    for (const file of files) {
      const raw = readFileSync(file);
      expect(utf8BomPresent(raw), `${file} must not start with a UTF-8 BOM`).toBe(false);
      const text = raw.toString("utf8");
      expect(text.includes("\uFFFD"), `${file} must not contain U+FFFD`).toBe(false);
    }
  });

  it("uses no placeholder domains or placeholder repositories", () => {
    const banned = ["example.com", "your-org", "your-repo", "username/clever-inbox", "mymemosync.example"];
    for (const file of auditFiles()) {
      const text = readFileSync(file, "utf8");
      for (const needle of banned) {
        expect(text.includes(needle), `${file} must not contain placeholder ${needle}`).toBe(false);
      }
    }
  });

  it("points every portal, update-manifest and repository reference at the canonical URLs", () => {
    const urlPattern = /https?:\/\/[^\s"'<>`)\]]+/g;
    const updatesPattern = /https:\/\/[^\s"'<>`)]*updates\.json/g;
    for (const file of auditFiles()) {
      const text = readFileSync(file, "utf8");
      for (const match of text.matchAll(urlPattern)) {
        const url = match[0];
        if (url.includes("mymemosync")) {
          expect(url.startsWith(SITE_ORIGIN), `${file} must use ${SITE_ORIGIN} instead of ${url}`).toBe(true);
        }
        if (url.startsWith("https://github.com/")) {
          expect(url.startsWith(GITHUB_REPO_URL), `${file} must use ${GITHUB_REPO_URL} instead of ${url}`).toBe(true);
        }
        if (url.startsWith("https://raw.githubusercontent.com/")) {
          expect(url.startsWith("https://raw.githubusercontent.com/Boriszhao5033/clever-inbox/"), `${file} must use the canonical raw repository URL instead of ${url}`).toBe(true);
        }
      }
      for (const match of text.matchAll(updatesPattern)) {
        expect(match[0], `${file} must reference the canonical update manifest`).toBe(UPDATES_URL);
      }
    }
    const pkg = requiredRecord(readJsonUnknown(join(ROOT, "package.json")), "package.json");
    expect(requiredString(pkg, "homepage", "package.json")).toBe(SITE_ORIGIN);
    const repository = requiredRecord(pkg["repository"], "package.json.repository");
    expect(requiredString(repository, "url", "package.json.repository")).toBe(`${GITHUB_REPO_URL}.git`);
    const manifest = requiredRecord(readJsonUnknown(join(ROOT, "public", "manifest.json")), "public/manifest.json");
    const gecko = requiredRecord(
      requiredRecord(manifest["browser_specific_settings"], "public manifest browser_specific_settings")["gecko"],
      "public manifest gecko",
    );
    expect(requiredString(gecko, "update_url", "public manifest gecko")).toBe(UPDATES_URL);
  });

  it("ships complete CI and release workflows wired to the v1.1.0 release pipeline", () => {
    const ci = readFileSync(join(ROOT, ".github", "workflows", "ci.yml"), "utf8");
    expect(ci).toMatch(/node-version:\s*['"]?22['"]?/);
    for (const needle of ["npm ci", "npm run typecheck", "npm test", "npm run build:site"]) {
      expect(ci.includes(needle), `ci.yml must contain ${needle}`).toBe(true);
    }
    const release = readFileSync(join(ROOT, ".github", "workflows", "release.yml"), "utf8");
    expect(release).toContain("contents: write");
    expect(release).toContain("softprops/action-gh-release@v2");
    expect(release).toContain("--channel=atn");
    expect(release).toContain("SHA256SUMS.txt");
    expect(ci.includes("\uFFFD")).toBe(false);
    expect(release.includes("\uFFFD")).toBe(false);
  });
});