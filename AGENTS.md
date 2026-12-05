# UVA Simulator agent operating notes

## Verification

- Fast validation: `npm run typecheck` plus focused `npx vitest run <relevant test files>`.
- Full validation: `npm run verify` (typecheck, full tests, production build).
- Production visual proof: start `npm run preview -- --port 4444`, then run `npm run visual:proof -- http://localhost:4444 <artifact-dir>`.
- On Windows, use Node/Python/PowerShell-safe commands. Do not use Bash-only heredocs, `head`, or Unix-only shell redirection.

## Multi-agent orchestration

- Maximum active lanes: 3 implementation workers plus 1 read-only research/design worker. Never exceed 4 child lanes total.
- Every implementation lane needs a stable lane ID, exclusive file/module ownership, explicit out-of-bounds scope, objective acceptance criteria, exact validation commands, and a concise completion report.
- Do not delegate overlapping ownership. Shared files such as `collision.ts`, `landmarks.ts`, `terrain.ts`, `vegetation.ts`, `package.json`, and source-registry files require a single active owner.
- Workers must create exactly one commit and leave a clean worktree. Do not integrate dirty, partial, or uncommitted work.
- Before integrating, run patch-equivalence checks. If a worker patch is already upstream, mark it integrated-noop and do not revalidate it.
- For nontrivial cherry-pick conflicts, abort and send the worker back to rebase rather than repeatedly hand-merging semantic conflicts in the parent checkout.
- Run broad validation once per integration batch, not once per worker. Use focused tests during iteration and `npm run verify` before deploy.
- Browser evidence belongs in machine-readable artifacts. Do not inline full screenshot matrices unless inspecting a failure; prefer JSON, contact sheets, and exception images.
- Deploy only an exact clean verified commit. Release-blocking visual gates must be named explicitly; unrelated nonblocking polish issues do not freeze deployment.
- After integration, update the lane ledger/status notes and prune closed worker state where the host supports it.
- Treat recurring automation prompts as mutable snapshots. At the end of each orchestration run, update the scheduled automation prompt with current lane state, blockers, and priorities so future triggers do not follow stale instructions.
- Do not start new implementation lanes when completed lanes are awaiting integration, when the integration checkout is dirty, or when active lane count is already at cap.

## Visual acceptance gates

- Quantitative tests are necessary but not sufficient for visual work. Define acceptance views before implementation.
- Teleport destinations must be outdoor, collision-free, terrain-stable, and present a reasonable walking-scale composition rather than a close blank wall or excessive empty foreground.
- Vegetation must preserve measured scale while reading as coherent canopy volume in the Lawn-axis and close-range proof views.
- Hardscape/terrain detail must remain stable at glancing angles without z-fighting or shimmering.
- Lighting/shadow changes must be validated for frame-time stability as well as static appearance.
