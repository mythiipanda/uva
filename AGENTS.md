# UVA Simulator agent operating notes

## Canonical boundaries

- Executable zero-slop rules live in `scripts/check-agent-rules.mjs` and `scripts/agent-rules.config.json`; run `npm run check:agent-rules`. Do not duplicate rule inventories in prose when the checker can enforce them.
- Use `docs/agent-swarm.md` for parallel lane prompts/blackboards and `docs/agent-scripts.md` before deciding whether a script is canonical evidence tooling, a manual diagnostic, or cleanup debt.
- Generated browser/performance/audit evidence belongs in ignored `.artifacts/` paths. Never commit artifacts, caches, logs, secrets, or private environment files.

## Skill routing

- Before substantial world, architecture, terrain, vegetation, lighting, or renderer work, read `.devin/skills/uva-threejs-reconstruction/SKILL.md` and follow its routing to the focused Three.js skills.
- Before accepting user-facing behavior, UI, traversal, map, panel, chat, or realtime degradation work, use `.devin/skills/verify-uva/SKILL.md` in a real browser.
- Use `.devin/skills/reverse-engineer-anything/SKILL.md` only when claims depend on shipped/external runtime artifacts; ordinary source-repository analysis does not need reverse engineering.

## Verification

- Fast validation: `npm run typecheck` plus focused `npx vitest run <relevant test files>`.
- Full validation: `npm run verify` (agent rules, typecheck, full tests, production build).
- Production visual proof: start `npm run preview -- --port 4444`, then run `npm run visual:proof -- http://localhost:4444 <artifact-dir>`.
- On Windows, use Node/Python/PowerShell-safe commands. Do not use Bash-only heredocs or Unix-only shell redirection.

## Multi-agent orchestration

Follow `docs/agent-swarm.md`; these judgment rules are the non-negotiable core:

- Maximum active lanes: 3 implementation workers plus 1 read-only research/design worker. Never exceed 4 child lanes total.
- Do not delegate overlapping ownership. Shared files such as `collision.ts`, `landmarks.ts`, `terrain.ts`, `vegetation.ts`, `package.json`, and source-registry files require a single active owner.
- Workers must create exactly one commit and leave a clean worktree. Do not integrate dirty, partial, or uncommitted work.
- Before integrating, run patch-equivalence checks. If a patch is already upstream, mark it integrated-noop and do not revalidate it.
- For nontrivial cherry-pick conflicts, send the worker back to rebase rather than repeatedly hand-merging semantic conflicts in the parent checkout.
- Run broad validation once per integration batch, not once per worker. Deploy only an exact clean verified commit with explicitly named release-blocking gates.
- After integration, update the lane ledger/status notes, prune closed worker state where supported, and refresh recurring automation prompts so future triggers do not follow stale state.
- Do not start new implementation lanes when completed lanes await integration, the integration checkout is dirty, or active lane count is already at cap.

## Visual acceptance gates

- Quantitative tests are necessary but not sufficient for visual work. Define acceptance views before implementation and compare the same evidence before/after.
- Teleport destinations must be outdoor, collision-free, terrain-stable, and present a reasonable walking-scale composition rather than a close blank wall or excessive empty foreground.
- Vegetation must preserve measured scale while reading as coherent canopy volume in the Lawn-axis and close-range proof views.
- Hardscape/terrain detail must remain stable at glancing angles without z-fighting or shimmering.
- Lighting/shadow changes must be validated for frame-time stability as well as static appearance.
