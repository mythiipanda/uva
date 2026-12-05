# UX flow comparison

Date: 2026-12-05
Scope: player-facing flow synthesis from the UVA current-state artifacts, the external reference artifacts, and design-system process research. Mermaid diagrams are stored inline consistently in this file.

## 1. Flow-level comparison

| Journey phase | UVA artifact snapshot | External reference artifact | UX decision for UVA |
|---|---|---|---|
| Discovery | Product is entered directly; no external campus-directory ecosystem in scope. | Interactive globe directory acts as distribution and community discovery. | **Avoid for now.** UVA does not need a distribution network to improve simulator quality. |
| Initial paint/boot | HTML splash, React boot veil, real world-pack byte progress, staged copy, retry and `Enter anyway`. | Inline loading UI before JavaScript, byte-honest first phase, world-build second phase, first rendered frame completes the reveal, explicit slow/error states. | **Adopt the completion/failure model.** Keep UVA's visual identity; make first-frame readiness and degraded-path semantics clearer. |
| Menu orientation | Quiet menu over live scene, one primary action, key hints, prior discovery count. Artifact criticized oversized title scale; HEAD has since redesigned menu. | Live aerial landmark cinematic with place captions and frame-capture crossfades. | **Adapt orientation, not layout.** UVA can orient through the Lawn-centered live scene, restrained captions, or better spawn composition without copying a seven-shot cinematic structure. |
| Spawn/onboarding | Fixed Lawn-area spawn; no cinematic/tutorial; key hints only. | Spawn after cinematic orientation; immediate free play. | **Keep grounded simplicity.** Improve first-view composition and concise control discovery. Avoid tutorial slop. |
| Core movement | Grounded walk/run/jump, collision, terrain, camera orbit/optional first person. | Grounded movement plus bicycle and optional arcade traversal verbs. | **Avoid arcade parity.** UVA's movement restraint is contractually intentional. |
| HUD | Compact command strip, progress, minimap, place banner, prompt, chat, touch controls. | Compact glass HUD plus more game/social verbs and camera presets. | **Keep quieter UVA HUD.** Validate the HEAD redesign against world-primary hierarchy and worst-case content. |
| Map/teleport | Circular minimap; parchment full map; pan/zoom/search/list/details; teleport action. Map overlay does not inherently pause simulation. | Painted cartographic minimap; full map with live dots, marker, destination validation, outdoor fallback search, explicit conflict messaging. | **Adopt validation/fallback clarity; adapt cartography.** Preserve UVA parchment-and-ink instrument. Make simulation pause/non-pause behavior understandable. |
| Interaction/progression | Radius discovery, toasts/confetti, Beta Bridge painting, traditions, bucket state. Progression depth under-exposed in UI. | Fountain-hop time trial and tag are immediately legible mechanics. | **Adapt legibility, not mechanics.** A calm Grounds register can reveal real traditions without becoming a quest dashboard. |
| Social | Chat/emotes/presence/paint sync, local echo, unread state; instance-local realtime, often offline in local dev. | Global/proximity chat, accounts, verified notes, tag, presence count, sharded rooms. | **Avoid social cloning.** First make online/offline degradation honest and legible. Accounts/moderation are a separate product decision. |
| Customization | Name/clothing/complexion/hat, SVG preview, realtime identity sync. | Character sheet with orbit camera and responsive layouts. | **Validate current UVA flow.** Improve only evidence-backed pain points; do not copy exact sheet composition. |
| Settings | Quality, season, time, sound, reduced motion, first person. | Quality, frame cap, view presets, FPS, live time/weather, key rebinding, multiplayer visibility. | **Adapt selectively.** UVA should expose only controls that serve its product truth; key rebinding/frame cap may be useful but are not differentiation priorities. |
| Persistence/exit | Progress autosaves locally; leaving to menu preserves in-memory position for the session; no durable position/reset control found in artifact. | Local persistence plus account-backed social artifacts. | **Make save/continue semantics explicit if touched.** Not a near-term differentiator compared with sensory truth. |

## 2. Current-flow comparison diagram

The diagram below is a synthesis, not a literal reproduction of either product. Solid UVA nodes come from the artifact inventory. External-reference nodes are conceptual and are included only where they change a UX decision.

```mermaid
flowchart TD
  subgraph UVA["UVA artifact snapshot"]
    U0["Static HTML splash"] --> U1["Boot veil<br/>real world-pack byte progress"]
    U1 --> U2{"World data loaded?"}
    U2 -->|yes| U3["Start menu over live scene"]
    U2 -->|failure| U4["Retry or enter degraded scene"]
    U4 --> U3
    U3 -->|Enter the Grounds| U5["Fixed Lawn-area spawn"]
    U5 --> U6["Grounded walking<br/>HUD + minimap + prompt + chat"]
    U6 --> U7{"Player chooses"}
    U7 -->|map or palette| U8["Select landmark or destination"]
    U8 --> U9["Teleport through UVA planner"]
    U7 -->|interaction| U10["Beta Bridge or tradition"]
    U7 -->|pause| U11["Pause panel<br/>engine pause semantics"]
    U7 -->|chat or emote| U12["Local echo plus best-effort realtime"]
    U9 --> U6
    U10 --> U13["Toast plus local persistence"]
    U12 --> U13
    U11 -->|leave| U3
  end

  subgraph EXT["External reference techniques"]
    E0["Loading visible before bundle execution"]
    E1["Bytes then world build then first frame"]
    E2["Slow and failure states explained"]
    E3["Landmark orientation before play"]
    E4["Teleport validity check<br/>nearest outdoor fallback"]
    E5["Conflict states communicated"]
    E6["Social trust tiers and optional presence"]
  end

  E0 -.->|informs| U1
  E1 -.->|informs| U1
  E2 -.->|informs| U4
  E3 -.->|informs| U3
  E4 -.->|informs| U9
  E5 -.->|informs| U9
  E6 -.->|caution only| U12
```

## 3. Target UVA flow after adaptation

This is the recommended flow shape. It deliberately retains UVA's concise menu and grounded movement while borrowing only operational clarity.

```mermaid
flowchart TD
  A["First paint: UVA loading surface"] --> B["Fetch world pack<br/>honest byte progress"]
  B --> C{"Fetch or decode failed?"}
  C -->|yes| D["Purpose-built failure state<br/>retry plus bounded degraded explanation"]
  D --> B
  C -->|no| E["Build world in responsive slices"]
  E --> F["Render first stable frame"]
  F --> G["Reveal menu over composed Lawn scene"]
  G --> H{"Menu action"}
  H -->|Enter the Grounds| I["Spawn at validated outdoor Lawn composition"]
  H -->|Customize| J["Focused customization panel"]
  H -->|Settings| K["Focused settings panel"]
  J --> G
  K --> G

  I --> L["Evening-first sensory read<br/>paths, brick, trees, warm windows, atmosphere"]
  L --> M["World-primary HUD"]
  M --> N{"Intent"}
  N -->|walk| O["Grounded movement<br/>collision and terrain truth"]
  N -->|open map| P["Parchment map instrument"]
  N -->|interact| Q["Real UVA ritual or tradition"]
  N -->|chat or emote| R["Honest local or online state"]
  N -->|pause| S["Pause semantics explicit"]

  P --> T{"Destination valid?"}
  T -->|valid| U["Teleport and settle on terrain"]
  T -->|invalid| V["Find nearest safe outdoor fallback"]
  T -->|blocked by activity| W["Explain why teleport is unavailable"]
  V --> U
  U --> L

  Q --> X["Concise feedback plus persistent Grounds register"]
  R --> Y["Local echo when offline<br/>remote sync only when truly connected"]
  S -->|resume| M
  S -->|leave| G
```

## 4. UX recommendations separated by adoption class

### Adopt

| Recommendation | Why it fits UVA | Acceptance evidence |
|---|---|---|
| First-frame completion before reveal | Prevents half-built or hollow first impressions. | Production boot trace shows byte, build, first-frame phases; no premature reveal. |
| Purpose-built failure/degraded states | `Enter anyway` should not silently imply a complete world. | Simulated fetch/decode failure shows bounded copy, recovery path, and no hidden hollow spawn. |
| Validated teleport with outdoor fallback | Directly matches UVA acceptance gates: outdoor, collision-free, terrain-stable, walking-scale composition. | Matrix covers interior, road, steep terrain, water/woodland edge, and activity-conflict cases where applicable. |
| Explicit conflict/system-state messaging | Silent disabling reads as broken UI. | Teleport/chat/realtime/pause states expose concise text plus non-color cue. |
| Rendered UI evidence matrix | The recent UI redesign cannot be accepted from source inspection alone. | Captures at 390px and 1280px for boot/menu/HUD/pause/settings/customize/map/chat/palette/toasts, plus console/page-error counts. |
| Keyboard/focus invariants | Core accessibility and contract requirement. | Keyboard-only pass through enter, pause, settings, map, palette, chat; focus trap/return verified. |

### Adapt

| Recommendation | Required UVA adaptation |
|---|---|
| Landmark orientation before play | Use a composed live Lawn scene or restrained place captions. Do not copy the external cinematic shot sequence, typography, pacing, or menu layout. |
| Cartographic minimap clarity | Preserve UVA parchment-and-ink instrument and diamond wayfinding marks. Borrow the lesson of precomputed cartographic abstraction and cheap per-frame composition, not the external map artwork. |
| Social presence honesty | Keep chat/emotes lightweight. Label offline/degraded states truthfully and separate local echo from confirmed remote delivery. Do not add accounts merely for parity. |
| Progression legibility | Present discoveries, traditions, event attendance, and Beta Bridge history as a quiet Grounds register if needed. Avoid medals, leaderboard posture, or dense quest tables. |
| Performance controls | Quality/reduced-motion controls already exist. Add inspectable frame/performance detail only in a way that does not turn HUD into a dashboard. |
| Pause semantics | Decide and communicate whether map/customize/settings pause the world, especially in multiplayer. The right answer can be "world continues," but it must be legible. |

### Avoid

| Avoid | Reason |
|---|---|
| Copying arcade traversal verbs such as gliding, swinging, wall-running, or charge jumping | Violates UVA's grounded movement contract and would be feature slop. |
| Copying tag, fountain-hop, notes, account tiers, or leaderboards as a parity program | These are school-specific or social-system features from another product; UVA already has Beta Bridge and real traditions. |
| Copying the external menu/cinematic layout, typography, panel styling, product name pattern, or UI composition | Explicitly out of bounds and would weaken UVA's identity. |
| Building a campus-directory/submission ecosystem | Distribution scope does not address the user's quality complaints. |
| Tutorial checklist or progression dashboard | Conflicts with the quiet walking-simulator interface unless evidence proves a specific onboarding failure. |
| Adding controls merely because the reference exposes them | Every setting must earn a place in UVA's product truth and canvas-specific density. |

## 5. Flow validation gates before acceptance

1. **Boot proof:** cold production load, slow network, decode failure, retry, first-frame reveal, zero unexpected console/page errors.
2. **Menu proof:** first-read hierarchy at 390px and 1280px; world remains visible; keyboard path complete; attribution present but subordinate.
3. **Spawn proof:** outdoor, collision-free, terrain-stable, reasonable walking-scale composition; Rotunda/Lawn read in first seconds where intended.
4. **Teleport proof:** valid destination, invalid indoor destination, out-of-bounds destination, blocked/conflict state, fallback composition, no z-fighting or blank-wall arrival.
5. **HUD proof:** squint test keeps world primary; long place/player names and offline states do not break layout; touch controls remain reachable.
6. **Pause/overlay proof:** user can tell whether simulation continues; keyboard focus and pointer-lock transitions are correct.
7. **Social proof:** offline local echo is visually distinct from confirmed network behavior; no misleading online count.
8. **Motion proof:** panel/menu/toast/map motion passes frequency/purpose/interruption/reduced-motion review while the Three.js scene is rendering.
