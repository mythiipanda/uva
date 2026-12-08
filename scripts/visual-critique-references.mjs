import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

export const REFERENCE_CACHE_SCHEMA_VERSION = 1;

export async function loadReferenceRegistry(registryPath = path.join(process.cwd(), "scripts/reference-photo-registry.json")) {
  const registry = JSON.parse(await readFile(registryPath, "utf8"));
  if (registry.schemaVersion !== 1) throw new Error(`unsupported reference registry schema ${registry.schemaVersion}`);
  if (!Array.isArray(registry.views) || registry.views.length < 5) throw new Error("reference registry must contain at least five views");
  return registry;
}

function extensionFor(url, mime) {
  if (mime === "image/png") return ".png";
  if (mime === "image/jpeg") return ".jpg";
  const suffix = new URL(url).pathname.match(/\.[a-z0-9]+$/i)?.[0]?.toLowerCase();
  return suffix && suffix.length <= 6 ? suffix : ".img";
}

function mimeForBuffer(buffer, url) {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return "image/png";
  const pathname = new URL(url).pathname.toLowerCase();
  if (pathname.endsWith(".jpg") || pathname.endsWith(".jpeg")) return "image/jpeg";
  if (pathname.endsWith(".png")) return "image/png";
  return "application/octet-stream";
}

function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

async function fileBytes(filePath) {
  try {
    return await readFile(filePath);
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

/**
 * Resolve or download all reference binaries into an ignored cache directory.
 * Offline mode never fetches and fails closed when a cache object is absent or
 * hash-mismatched. Hash fields are optional while a new public source is being
 * registered, but are enforced whenever present.
 */
export async function ensureReferenceCache(registry, cacheDir, { offline = false } = {}) {
  await mkdir(cacheDir, { recursive: true });
  const entries = [];
  const failures = [];
  for (const view of registry.views) {
    const reference = view.reference;
    if (!reference?.downloadUrl || !reference.sourcePageUrl || !reference.license) {
      failures.push({ viewId: view.id, error: "registry entry lacks downloadUrl, sourcePageUrl, or license" });
      continue;
    }
    const provisionalMime = reference.downloadUrl.toLowerCase().includes(".png") ? "image/png" : "image/jpeg";
    const fileName = `${view.id}${extensionFor(reference.downloadUrl, provisionalMime)}`;
    const filePath = path.join(cacheDir, fileName);
    let buffer = await fileBytes(filePath);
    let downloaded = false;
    if (!buffer && !offline) {
      let response = null;
      for (let attempt = 0; attempt < 4; attempt += 1) {
        try {
          response = await fetch(reference.downloadUrl, {
            headers: { "user-agent": "uva-simulator-visual-critique/1.0 (reference evidence cache)" },
          });
        } catch {
          response = null;
        }
        if (response && (response.ok || (response.status !== 429 && response.status < 500))) break;
        await new Promise((resolve) => setTimeout(resolve, 1200 * (attempt + 1)));
      }
      if (!response?.ok) {
        failures.push({ viewId: view.id, error: `download failed with HTTP ${response?.status ?? "network-error"}` });
        continue;
      }
      buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.length < 1000) {
        failures.push({ viewId: view.id, error: `download too small (${buffer.length} bytes)` });
        continue;
      }
      const temporaryPath = `${filePath}.download`;
      await writeFile(temporaryPath, buffer);
      await rename(temporaryPath, filePath);
      downloaded = true;
    }
    if (!buffer) {
      failures.push({ viewId: view.id, error: "offline cache miss" });
      continue;
    }
    const actualSha256 = sha256(buffer);
    if (reference.sha256 && reference.sha256 !== actualSha256) {
      failures.push({ viewId: view.id, error: `sha256 mismatch: expected ${reference.sha256}, got ${actualSha256}` });
      continue;
    }
    const mime = mimeForBuffer(buffer, reference.downloadUrl);
    if (!mime.startsWith("image/")) {
      failures.push({ viewId: view.id, error: `cached object is not a recognizable image (${mime})` });
      continue;
    }
    entries.push({
      viewId: view.id,
      fileName,
      path: filePath,
      bytes: buffer.length,
      sha256: actualSha256,
      mime,
      downloaded,
      pinned: Boolean(reference.sha256),
    });
  }
  return {
    schemaVersion: REFERENCE_CACHE_SCHEMA_VERSION,
    offline,
    cacheDir,
    entries,
    failures,
    ok: failures.length === 0 && entries.length === registry.views.length,
  };
}

async function main() {
  const args = process.argv.slice(2);
  const offline = args.includes("--offline");
  const cacheIndex = args.indexOf("--cache-dir");
  const cacheDir = cacheIndex >= 0 && args[cacheIndex + 1] ? args[cacheIndex + 1] : path.join(process.cwd(), ".artifacts/visual-critique/reference-cache");
  const registry = await loadReferenceRegistry();
  const result = await ensureReferenceCache(registry, cacheDir, { offline });
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exit(1);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(2);
  });
}
