import { execFileSync, execSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import { beforeAll, describe, expect, it } from "vitest";
import { withBuildLock } from "../scripts/buildLock.mjs";
import { CleverInboxStore, ThunderbirdAdapter } from "../src/index";
import { bootstrapBackground, type BackgroundMessenger } from "../src/background/index";
import { detectMailClient } from "../src/ui/services/runtime";

const ROOT = process.cwd();
const VERSION = "1.1.0";
const XPI_NAME = `clever-inbox-v${VERSION}.xpi`;
const REQUIRED = ["manifest.json", "background.js", "dashboard.html", "dashboard.js", "prompts/factory-prompts.backup.md", "prompts/readonly-factory-backup.html"];

interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localOffset: number;
}

interface ManifestShape {
  manifest_version: number;
  version: string;
  name: string;
  short_name: string;
  description: string;
  action: { default_title: string };
  browser_specific_settings: { gecko: { id: string; strict_min_version: string; update_url?: string } };
  background: { scripts: string[] };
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

function extract(buffer: Buffer, entry: ZipEntry): Buffer {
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

function distManifestVersion(): string | null {
  const manifestPath = join(ROOT, "dist", "manifest.json");
  if (!existsSync(manifestPath)) return null;
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as { version?: unknown };
    return typeof manifest.version === "string" ? manifest.version : null;
  } catch {
    return null;
  }
}

function buildArchive(): Buffer {
  if (distManifestVersion() !== VERSION) {
    execSync("npm run build", { cwd: ROOT, stdio: "ignore", env: { ...process.env, NODE_ENV: "production" } });
  }
  let packagingFailed = false;
  try {
    execFileSync(process.execPath, [join(ROOT, "scripts", "package-xpi.mjs")], { cwd: ROOT, stdio: "ignore" });
  } catch {
    packagingFailed = true;
  }
  for (const staleVersion of ["0.1.1", "0.1.2", "0.1.3", "0.1.4", "0.1.5", "0.1.6", "0.1.7", "0.1.8", "0.1.9", "0.1.10", "0.1.11", "0.1.12", "0.1.13", "0.1.14", "0.1.15", "1.0.0", "1.0.1", "1.0.2", "1.0.3", "1.0.4", "1.0.5", "1.0.6", "1.0.7"]) {
    const stale = join(ROOT, `clever-inbox-v${staleVersion}.xpi`);
    if (existsSync(stale)) { try { rmSync(stale); } catch { /* keep locked older archive */ } }
  }
  const archive = readFileSync(join(ROOT, XPI_NAME));
  if (packagingFailed && (archive.length < 10_000 || archive.readUInt32LE(0) !== 0x04034b50)) {
    throw new Error("xpi packaging failed and no usable existing archive is available");
  }
  return archive;
}

function ensureArchive(): Buffer {
  return withBuildLock(buildArchive);
}

function createMessenger(): {
  messenger: BackgroundMessenger;
  created: Array<{ url: string }>;
  click: () => void;
} {
  const created: Array<{ url: string }> = [];
  const listeners: Array<() => void> = [];
  const messenger: BackgroundMessenger = {
    accounts: { list: async () => [] },
    messages: {
      list: async () => ({ messages: [] }),
      continueList: async () => ({ messages: [] }),
      get: async (messageId) => ({ id: messageId, author: "", subject: "", date: 0 }),
      getFull: async () => ({}),
    },
    messageDisplay: { open: async () => undefined },
    action: { onClicked: { addListener: (listener) => { listeners.push(listener); } } },
    tabs: { create: async (properties) => { created.push(properties); return undefined; } },
  };
  return {
    messenger,
    created,
    click: () => {
      const listener = listeners[0];
      if (listener === undefined) throw new Error("action.onClicked listener was not registered");
      listener();
    },
  };
}

const TEXT_EXTENSIONS = [".json", ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".css", ".html", ".htm", ".md", ".txt", ".svg", ".map"];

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

function assertNoReplacement(filePath: string): void {
  const text = readFileSync(filePath, "utf8");
  expect(text.includes("\uFFFD"), `${filePath} must not contain U+FFFD replacement characters`).toBe(false);
}

describe("Phase 5 xpi packaging", () => {
  let archive: Buffer = Buffer.alloc(0);
  let entries: ZipEntry[] = [];

  beforeAll(() => {
    archive = ensureArchive();
    entries = readCentralDirectory(archive);
  }, 180_000);

  it(`writes ${XPI_NAME} to the project root`, () => {
    expect(existsSync(join(ROOT, XPI_NAME))).toBe(true);
    expect(archive.length).toBeGreaterThan(10_000);
    expect(archive.readUInt32LE(0)).toBe(0x04034b50);
  });

  it("stores root-relative entries with valid signatures and assets", () => {
    expect(entries.length).toBeGreaterThan(4);
    for (const entry of entries) {
      expect(entry.name.includes("\\")).toBe(false);
      expect(entry.name.startsWith("dist/")).toBe(false);
      expect(entry.name.startsWith("/")).toBe(false);
    }
    const names = entries.map((entry) => entry.name);
    for (const required of REQUIRED) expect(names).toContain(required);
    expect(names.some((name) => name.endsWith(".css"))).toBe(true);
    expect(names.filter((name) => name.endsWith(".js")).length).toBeGreaterThanOrEqual(2);
  });

  it("round-trips manifest.json and dashboard.html without dist nesting", () => {
    const manifestEntry = entries.find((entry) => entry.name === "manifest.json");
    const dashboardEntry = entries.find((entry) => entry.name === "dashboard.html");
    expect(manifestEntry).toBeDefined();
    expect(dashboardEntry).toBeDefined();
    if (manifestEntry === undefined || dashboardEntry === undefined) return;
    const manifest = JSON.parse(extract(archive, manifestEntry).toString("utf8")) as ManifestShape;
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.version).toBe(VERSION);
    expect(manifest.browser_specific_settings.gecko.id).toBe("clever-inbox@local.extension");
    expect(manifest.browser_specific_settings.gecko.strict_min_version).toBe("128.0");
    expect(manifest.browser_specific_settings.gecko.update_url).toBe("https://clever-inbox.mymemosync.com/downloads/updates.json");
    expect(manifest.background.scripts).toEqual(["background.js"]);
    expect(manifest.name).toBe("Clever Inbox");
    expect(manifest.short_name).toBe("Clever Inbox");
    expect(manifest.action.default_title).toBe("Clever Inbox");
    for (const value of [manifest.name, manifest.short_name, manifest.description, manifest.action.default_title]) {
      expect(value).toMatch(/^[\x20-\x7E]+$/);
    }
    const dashboard = extract(archive, dashboardEntry).toString("utf8");
    expect(dashboard).toMatch(/<script[^>]*type="module"[^>]*src="\.\/dashboard\.js"/);
  });

  it("strips update_url in the atn channel without mutating disk manifests", () => {
    withBuildLock(() => {
      const atnName = `clever-inbox-v${VERSION}-atn.xpi`;
      const atnPath = join(ROOT, atnName);
      execFileSync(process.execPath, [join(ROOT, "scripts", "package-xpi.mjs"), "--channel=atn"], { cwd: ROOT, stdio: "ignore" });
      try {
        expect(existsSync(atnPath)).toBe(true);
        const atnArchive = readFileSync(atnPath);
        const atnEntries = readCentralDirectory(atnArchive);
        const manifestEntry = atnEntries.find((entry) => entry.name === "manifest.json");
        expect(manifestEntry).toBeDefined();
        if (manifestEntry === undefined) return;
        const packaged = JSON.parse(extract(atnArchive, manifestEntry).toString("utf8")) as ManifestShape;
        expect(packaged.version).toBe(VERSION);
        expect(packaged.browser_specific_settings.gecko.update_url).toBeUndefined();
        for (const diskManifest of [join(ROOT, "public", "manifest.json"), join(ROOT, "dist", "manifest.json")]) {
          const disk = JSON.parse(readFileSync(diskManifest, "utf8")) as ManifestShape;
          expect(disk.browser_specific_settings.gecko.update_url).toBe("https://clever-inbox.mymemosync.com/downloads/updates.json");
        }
      } finally {
        if (existsSync(atnPath)) rmSync(atnPath, { force: true });
      }
    });
  });  it("ships zero U+FFFD replacement characters in sources, dist, and packaged text entries", () => {
    for (const target of [join(ROOT, "public"), join(ROOT, "src"), join(ROOT, "dashboard.html")]) {
      for (const file of collectTextFiles(target)) assertNoReplacement(file);
    }
    for (const file of collectTextFiles(join(ROOT, "dist"))) assertNoReplacement(file);
    for (const entry of entries) {
      if (!isTextFile(entry.name)) continue;
      const text = extract(archive, entry).toString("utf8");
      expect(text.includes("\uFFFD"), `${entry.name} must not contain U+FFFD replacement characters`).toBe(false);
    }
  });

  it("ships zero dev harness or local fixture residue in any packaged text entry", () => {
    const forbidden = ["__ci_harness", "devHarnessClient", ".local-fixtures", "__CI_HARNESS__", "harness-dev-proxy-key"];
    for (const entry of entries) {
      const text = extract(archive, entry).toString("utf8");
      for (const needle of forbidden) {
        expect(text.includes(needle), `${entry.name} must not contain ${needle}`).toBe(false);
      }
    }
  });

  it("ships a pure English ASCII public manifest with Clever Inbox branding", () => {
    const manifest = JSON.parse(readFileSync(join(ROOT, "public", "manifest.json"), "utf8")) as ManifestShape;
    expect(manifest.name).toBe("Clever Inbox");
    expect(manifest.short_name).toBe("Clever Inbox");
    expect(manifest.action.default_title).toBe("Clever Inbox");
    expect(manifest.version).toBe(VERSION);
    for (const value of [manifest.name, manifest.short_name, manifest.description, manifest.action.default_title]) {
      expect(value).toMatch(/^[\x20-\x7E]+$/);
    }
  });

  it("ships encoding-clean sources with no replacement or GBK mojibake characters", () => {
    const replacement = String.fromCharCode(0xfffd);
    const gbkMojibake = String.fromCharCode(0x695f);
    const auditRoots = [join(ROOT, "public"), join(ROOT, "src"), join(ROOT, "docs"), join(ROOT, "scripts"), join(ROOT, "tests")];
    const files = new Set<string>();
    for (const root of auditRoots) {
      for (const file of collectTextFiles(root)) files.add(file);
    }
    for (const name of ["package.json", "dashboard.html", "README.md", "README.zh-CN.md", "AGENTS.md", "SPEC.md", "UI_SPEC.md", "UI_CONTRACT.md", "HANDOVER.md"]) {
      const file = join(ROOT, name);
      if (existsSync(file)) files.add(file);
    }
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      expect(text.includes(replacement), `${file} must not contain U+FFFD replacement characters`).toBe(false);
      expect(text.includes(gbkMojibake), `${file} must not contain GBK mojibake characters`).toBe(false);
    }
  });
});

describe("background bootstrap and mail client detection", () => {
  it("binds store, adapter, engine and queries and opens the dashboard on click", () => {
    const fake = createMessenger();
    const runtime = bootstrapBackground(fake.messenger);
    expect(runtime.store).toBeInstanceOf(CleverInboxStore);
    expect(runtime.adapter).toBeInstanceOf(ThunderbirdAdapter);
    expect(runtime.engine.syncNew).toBeTypeOf("function");
    expect(runtime.queries.getConfig).toBeTypeOf("function");
    fake.click();
    expect(fake.created).toEqual([{ url: "dashboard.html" }]);
  });

  it("detects messenger.accounts and browser.accounts but not a plain window", () => {
    expect(detectMailClient({})).toBe(false);
    expect(detectMailClient({ window: {}, document: {} })).toBe(false);
    expect(detectMailClient({ messenger: { accounts: {} } })).toBe(true);
    expect(detectMailClient({ browser: { accounts: [] } })).toBe(true);
  });
});
