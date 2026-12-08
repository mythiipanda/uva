import { readFile } from "node:fs/promises";

const [basePath, afterPath] = process.argv.slice(2);
if (!basePath || !afterPath) {
  console.error("Usage: node scripts/compare-world-construction.mjs <base.json> <after.json>");
  process.exit(2);
}
const base = JSON.parse(await readFile(basePath, "utf8"));
const after = JSON.parse(await readFile(afterPath, "utf8"));
const diffs = [];

function compare(path, a, b) {
  if (Object.is(a, b)) return;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== "object") {
    diffs.push({ path, base: a, after: b });
    return;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      diffs.push({ path, baseLength: a?.length, afterLength: b?.length });
      return;
    }
    for (let i = 0; i < a.length; i += 1) compare(`${path}[${i}]`, a[i], b[i]);
    return;
  }
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) compare(path ? `${path}.${key}` : key, a[key], b[key]);
}

compare("input.byteLength", base.input?.byteLength, after.input?.byteLength);
compare("input.sha256", base.input?.sha256, after.input?.sha256);
compare("input.counts", base.input?.counts, after.input?.counts);
compare("renderer", base.renderer, after.renderer);
compare("collision", base.collision, after.collision);

if (diffs.length > 0) {
  console.error(JSON.stringify({ ok: false, diffCount: diffs.length, firstDiffs: diffs.slice(0, 20) }, null, 2));
  process.exit(1);
}
console.log(JSON.stringify({ ok: true, compared: ["input.byteLength", "input.sha256", "input.counts", "renderer", "collision"] }, null, 2));
