import { useEffect, useState } from "react";

export interface ReleaseMeta {
  version: string;
  fileName: string;
  sizeBytes: number;
  sha256: string;
  builtAt: string;
}

export const FALLBACK_RELEASE_META: ReleaseMeta = {
  version: "1.1.0",
  fileName: "clever-inbox-v1.1.0.xpi",
  sizeBytes: 717619,
  sha256: "",
  builtAt: "",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === "string" ? value : undefined;
}

function readPositiveNumber(record: Record<string, unknown>, key: string): number | undefined {
  const value = record[key];
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

function mergeMeta(value: unknown): ReleaseMeta | null {
  if (!isRecord(value)) return null;
  const version = readString(value, "version");
  const fileName = readString(value, "fileName");
  const sizeBytes = readPositiveNumber(value, "sizeBytes");
  const sha256 = readString(value, "sha256");
  const builtAt = readString(value, "builtAt");
  if (sizeBytes === undefined) return null;
  return {
    version: version !== undefined && version.trim().length > 0 ? version.trim() : FALLBACK_RELEASE_META.version,
    fileName:
      fileName !== undefined && fileName.trim().length > 0 ? fileName.trim() : FALLBACK_RELEASE_META.fileName,
    sizeBytes,
    sha256: sha256 !== undefined ? sha256.trim() : FALLBACK_RELEASE_META.sha256,
    builtAt: builtAt !== undefined ? builtAt.trim() : FALLBACK_RELEASE_META.builtAt,
  };
}

export function readCompiledReleaseMeta(): ReleaseMeta {
  const compiled: unknown = __CI_RELEASE_META__;
  return mergeMeta(compiled) ?? FALLBACK_RELEASE_META;
}

export function isRealSha256(value: string): boolean {
  return /^[a-f0-9]{64}$/i.test(value.trim());
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "—";
  const kilobytes = bytes / 1024;
  if (kilobytes >= 1024) return `${(kilobytes / 1024).toFixed(1)} MB`;
  return `${kilobytes.toFixed(1)} KB`;
}

export function useReleaseMeta(): ReleaseMeta {
  const [meta, setMeta] = useState<ReleaseMeta>(() => readCompiledReleaseMeta());

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    async function load(): Promise<void> {
      try {
        const response = await fetch("./downloads/release-meta.json", {
          cache: "no-cache",
          signal: controller.signal,
        });
        if (!response.ok) return;
        const payload: unknown = await response.json();
        const next = mergeMeta(payload);
        if (!cancelled && next !== null) setMeta(next);
      } catch {
        // Offline, local dev, or metadata not generated yet: keep safe defaults silently.
      }
    }
    void load();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, []);

  return meta;
}