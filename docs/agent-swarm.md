# Agent swarm lane contract

Use this contract when delegating parallel implementation work. It is intentionally short: executable design and product rules belong to `npm run check:agent-rules`; this file only prevents orchestration collisions, stale prompts, and unverifiable agent work.

Maximum active lanes: 3 implementation workers plus 1 read-only research/design worker.

## Lane identity and goal

Start every worker prompt with a stable kebab-case `lane_id`, the exact integration HEAD, and one narrow goal. Reuse the same lane id in the prompt, branch/worktree name, validation output, and completion report. Never reuse a lane id for a different goal. Name relevant skill files explicitly when the lane touches world/renderer work or browser behavior; the routing entry points are in `AGENTS.md`.

## Ownership boundaries

State the exclusive owned paths and the explicit out-of-bounds paths. Do not delegate overlapping ownership; shared files such as `package.json`, source registries, `collision.ts`, `landmarks.ts`, `terrain.ts`, and `vegetation.ts` need one active owner. Research/design lanes are read-only unless promoted with a new ownership contract.

Workers must not edit outside ownership, delete scripts merely because they look unreferenced, commit generated evidence, or “helpfully” repair another lane. Generated browser/performance evidence stays under ignored .artifacts/ paths.

## Objective acceptance criteria

Write binary acceptance criteria before implementation. Include ownership boundaries, artifact/secret prohibitions, expected behavior, and any named visual/performance gates. Use evidence-first hill-climbing: capture a baseline, change one hypothesis, compare the same evidence view, and keep only measured wins. Zero slop means no invented mechanics, decorative filler, stale screenshots as proof, or prose claims without artifacts.

## Exact validation commands

Paste exact commands; do not write “run tests”. The normal escalation is:

```powershell
npm run check:agent-rules
npx vitest run <focused-test-file>
npm run typecheck
npm run build
```

Add lane-specific proof commands only when they are required acceptance gates, and name the artifact directory they must write. Browser evidence should be machine-readable JSON plus contact sheets or exception images, not a wall of inline screenshots.

Browser visual proofs are serialized across the shared VM. Before starting one, acquire `/tmp/uva-browser-proof.lock` atomically with `mkdir`; if it exists, wait and retry. Write the lane id inside the lock directory, remove it immediately on success or failure, and never start another browser/chrome proof while one is active. Give each lane a hard browser-proof budget; iterate with deterministic tests instead of repeated one-off browser checks.

## Commit and report contract

Workers must create exactly one commit and leave a clean tracked worktree.

The worker report must state: commit hash, files changed, rules/criteria implemented, exact validation command results, evidence artifact paths, risks, and remaining debt. The integrator performs patch-equivalence checks, integrates in batches, runs broad validation once per batch, and deploys only an exact clean verified commit. For nontrivial cherry-pick conflicts, send the worker back to rebase instead of repeatedly hand-merging semantic conflicts. After integration, update the lane ledger and any recurring automation prompt so future runs do not follow stale state.

## Copyable blackboard template

Copy this JSON into the orchestration blackboard or worker prompt, then replace the placeholder values without removing keys:

```json
{
  "lane_id": "stable-kebab-id",
  "integration_head": "exact-commit-sha-or-detached-head",
  "goal": "one narrow outcome tied to the integration HEAD",
  "owns": [
    "exact file, module, or directory ownership"
  ],
  "out_of_bounds": [
    "explicit paths and lanes the worker must not touch"
  ],
  "acceptance_criteria": [
    "binary criterion with required evidence or measurement"
  ],
  "browser_proof_lock": "mkdir /tmp/uva-browser-proof.lock; remove on success or failure; never overlap browser proofs",
  "browser_proof_budget": "maximum browser proof runs and exact gates/artifact directories",
  "validation": [
    "npm run check:agent-rules",
    "npx vitest run <focused-test-file>",
    "npm run typecheck",
    "npm run build"
  ],
  "commit": "exactly one clean commit; no dirty, partial, or uncommitted integration input",
  "report": "commit, files changed, validation summaries, evidence paths, risks, and remaining debt"
}
```
