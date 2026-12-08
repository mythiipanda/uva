import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

export const REFERENCE_CACHE_SCHEMA_VERSION = 1;

const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const OPEN_LICENSE_PATTERN = /^(?:CC BY(?:-SA)? \d+\.\d+|CC0 1\.0|Public domain(?:\b.*)?)$/;

function isHttpsUrl(value) {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

export function scoredRegistryViews(registry) {
  return registry.views.filter((view) => view.scored !== false);
}

/**
 * Validate the registry contract before any browser or network work starts.
 * Scored references must be openly licensed, byte-pinned, non-vacuous walking
 * comparisons. Rights-restricted material may exist only as linked design
 * evidence and must not carry a download URL consumed by this harness.
 */
export function validateReferenceRegistry(registry) {
  const errors = [];
  if (registry.schemaVersion !== 1) errors.push(`unsupported reference registry schema ${registry.schemaVersion}`);
  if (!Array.isArray(registry.views)) errors.push("reference registry views must be an array");
  const views = Array.isArray(registry.views) ? registry.views : [];
  const scored = views.filter((view) => view.scored !== false);
  if (scored.length < 5) errors.push("reference registry must contain at least five scored views");

  const ids = new Set();
  const downloadUrls = new Set();
  for (const view of views) {
    const prefix = `view ${view?.id ?? "<missing-id>"}`;
    if (!view?.id || typeof view.id !== "string") errors.push(`${prefix}: missing string id`);
    else if (ids.has(view.id)) errors.push(`${prefix}: duplicate id`);
    ids.add(view.id);
    if (!view.label) errors.push(`${prefix}: missing label`);
    if (view.scored !== true) {
      if (view.scored === false && !view.scoredExclusionReason) errors.push(`${prefix}: unscored view lacks scoredExclusionReason`);
      if (view.scored !== false) errors.push(`${prefix}: missing explicit scored boolean`);
      continue;
    }
    if (!view.compositionNote || view.compositionNote.length < 80) errors.push(`${prefix}: missing substantive compositionNote`);
    if (!view.captureCaveats || view.captureCaveats.length < 50) errors.push(`${prefix}: missing substantive captureCaveats`);
    const capture = view.capture ?? {};
    for (const key of ["x", "z", "targetX", "targetZ"]) {
      if (!Number.isFinite(capture[key])) errors.push(`${prefix}: capture.${key} is not finite`);
    }
    if (Number.isFinite(capture.x) && Number.isFinite(capture.z) && Number.isFinite(capture.targetX) && Number.isFinite(capture.targetZ)) {
      const targetDistance = Math.hypot(capture.targetX - capture.x, capture.targetZ - capture.z);
      if (targetDistance < 10) errors.push(`${prefix}: vacuous capture target distance ${targetDistance.toFixed(2)}m`);
    }

    const reference = view.reference ?? {};
    for (const key of ["title", "author", "license", "licenseUrl", "source", "sourcePageUrl", "downloadUrl", "publicSourceNote", "downloadNote"]) {
      if (!reference[key] || typeof reference[key] !== "string") errors.push(`${prefix}: reference.${key} is missing`);
    }
    for (const key of ["licenseUrl", "sourcePageUrl", "downloadUrl"]) {
      if (reference[key] && !isHttpsUrl(reference[key])) errors.push(`${prefix}: reference.${key} is not an HTTPS URL`);
    }
    if (reference.downloadUrl) {
      if (downloadUrls.has(reference.downloadUrl)) errors.push(`${prefix}: duplicate reference downloadUrl`);
      downloadUrls.add(reference.downloadUrl);
    }
    if (!OPEN_LICENSE_PATTERN.test(reference.license ?? "")) errors.push(`${prefix}: scored reference license is not an accepted open license: ${reference.license ?? "missing"}`);
    if (/all rights reserved|rights[- ]restricted|permission required|proprietary/i.test(`${reference.license ?? ""} ${reference.publicSourceNote ?? ""}`)) {
      errors.push(`${prefix}: rights-restricted material cannot be a scored reference`);
    }
    if (!SHA256_PATTERN.test(reference.sha256 ?? "")) errors.push(`${prefix}: reference.sha256 is missing or malformed`);
    if (!/not vendored/.test(reference.publicSourceNote ?? "")) errors.push(`${prefix}: publicSourceNote must state references are not vendored`);
    if (!/exact bytes downloaded/.test(reference.downloadNote ?? "")) errors.push(`${prefix}: downloadNote must tie sha256 to exact downloaded bytes`);
  }

  const designEvidence = Array.isArray(registry.designEvidence) ? registry.designEvidence : [];
  if (registry.designEvidence != null && !Array.isArray(registry.designEvidence)) errors.push("designEvidence must be an array when present");
  for (const item of designEvidence) {
    const prefix = `design evidence ${item?.id ?? "<missing-id>"}`;
    if (item?.rightsRestricted !== true) errors.push(`${prefix}: rightsRestricted must be true`);
    if (item?.evidenceRole !== "design-intent-only") errors.push(`${prefix}: evidenceRole must be design-intent-only`);
    if (!isHttpsUrl(item?.sourcePageUrl ?? "")) errors.push(`${prefix}: sourcePageUrl is missing or not HTTPS`);
    if (!isHttpsUrl(item?.evidenceUrl ?? "")) errors.push(`${prefix}: evidenceUrl is missing or not HTTPS`);
    if (item && "downloadUrl" in item) errors.push(`${prefix}: rights-restricted design evidence must not define downloadUrl`);
    if (!/never downloaded, embedded, or used as a scored reference/.test(item?.note ?? "")) {
      errors.push(`${prefix}: note must prohibit downloading, embedding, and scoring`);
    }
  }

  if (errors.length > 0) throw new Error(`invalid reference registry:\n${errors.map((error) => `- ${error}`).join("\n")}`);
  return true;
}

export async function loadReferenceRegistry(registryPath = path.join(process.cwd(), "scripts/reference-photo-registry.json")) {
  const registry = JSON.parse(await readFile(registryPath, "utf8"));
  validateReferenceRegistry(registry);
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
 * hash-mismatched. SHA-256 pins are mandatory for every scored reference and
 * are always enforced against the exact cached/downloaded bytes.
 */
export async function ensureReferenceCache(registry, cacheDir, { offline = false } = {}) {
  await mkdir(cacheDir, { recursive: true });
  const entries = [];
  const failures = [];
  const scoredViews = scoredRegistryViews(registry);
  for (const view of scoredViews) {
    const reference = view.reference;
    if (!reference?.downloadUrl || !reference.sourcePageUrl || !reference.license || !SHA256_PATTERN.test(reference.sha256 ?? "")) {
      failures.push({ viewId: view.id, error: "registry entry lacks downloadUrl, sourcePageUrl, license, or valid sha256" });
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
    if (reference.sha256 !== actualSha256) {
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
    ok: failures.length === 0 && entries.length === scoredViews.length,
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
