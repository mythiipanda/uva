import { readFile, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import path from "node:path";

function gitValue(cwd, args) {
  try { return execFileSync("git", args, { cwd, encoding: "utf8" }).trim(); } catch { return "unknown"; }
}
const [file, mode = "parallel", worktree = process.cwd()] = process.argv.slice(2);
if (!file) throw new Error("usage: node scripts/annotate-evidence-provenance.mjs <artifact.json> [mode] [worktree]");
const resolvedWorktree = path.resolve(worktree);
const artifact = JSON.parse(await readFile(file, "utf8"));
artifact.provenance = {
  lane: "perf2-world-startup",
  mode,
  worktree: resolvedWorktree,
  measurementWorktree: process.cwd(),
  commit: gitValue(resolvedWorktree, ["rev-parse", "HEAD"]),
  branch: gitValue(resolvedWorktree, ["branch", "--show-current"]),
  dirty: gitValue(resolvedWorktree, ["status", "--porcelain"]).length > 0,
  baseCommit: "bd094a26720e3fa63813396a685c7fdd83cf2fab",
  browserLockOwner: "perf2-world-startup",
  browserLockProtocol: "atomic mkdir /tmp/uva-browser-proof.lock with owner file for the full Chromium lifetime",
};
await writeFile(file, `${JSON.stringify(artifact, null, 2)}\n`);
console.log(JSON.stringify({ file, provenance: artifact.provenance }, null, 2));
