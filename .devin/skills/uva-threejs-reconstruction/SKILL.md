---
name: uva-threejs-reconstruction
description: Route UVA Simulator building, terrain, vegetation, lighting, and visual-proof work through the installed Three.js skills. Use when recreating existing UVA buildings, designing evidence-backed procedural architecture, tuning WebGL rendering, or validating visual realism in this repository.
allowed-tools:
  - read
  - grep
  - glob
  - exec
---

# UVA Three.js Reconstruction

Use this router before substantial UVA worldbuilding or renderer work. The UVA Simulator currently uses `THREE.WebGLRenderer` with Three.js `0.187.0`, merged low-poly geometry, measured/evidence-backed massing, strict triangle/draw-call budgets, deterministic generation, and machine-checked production visual proofs.

## Skill routing

- Use `threejs-reference-reading` when converting photographs, historic drawings, architectural references, or screenshots into physical building elements, counts, proportions, construction logic, and light direction. Do not copy noise or invent false measured detail.
- Use `threejs-procedural-architecture` when designing building massing grammars, exposed-edge logic, facade bays, full-thickness openings, classical orders, roofs, stairs, trim, and material-slot geometry compilation. Its large example assets are intentionally not vendored; use the retained references and code examples.
- Use `threejs-object-sculptor` when reconstructing a specific existing object/building from one or more reference views and hidden surfaces or dimensions must be labeled as assumptions.
- Use `threejs-procedural-buildings-and-cities` for the renderer-independent architecture-compiler discipline: serializable plans, stable IDs, exposed-surface ownership, validated operators, material slots, batching/instancing choices, and budgeted deterministic variants. Ignore its WebGPU/TSL implementation instructions here.
- Use `threejs-visual-validation` when defining proof claims, visual gates, fixed views, quantitative measurements, temporal checks, and acceptance evidence.
- Use `threejs-geometry` for WebGL-compatible custom `BufferGeometry`, merging, instancing, batching, attributes, and geometry memory tradeoffs.
- Use `threejs-lighting` for WebGL directional shadows, light types, shadow-map tuning, lighting performance, and renderer-specific behavior.
- Use `threejs-performance` before optimizing: measure renderer info, draw calls, triangles, programs, textures, heap, compile stalls, shadow cost, and frame-time attribution.
- Use `threejs-shaders` for WebGL GLSL shader chunks, `onBeforeCompile`, custom uniforms/attributes, instancing, and shader compatibility.
- Use `threejs-terrain-and-landscapes` for conceptual near-to-horizon terrain composition, but treat WebGPU/TSL-specific implementation advice as non-authoritative here.

## Renderer compatibility rule

The Scott Sun and linegel skill packs are heavily oriented toward WebGPU/TSL. The CloudAI-X skills explicitly cover WebGL and are the technical authority for this repository unless verified otherwise against the installed Three.js version. Do not introduce WebGPU/TSL, `WebGPURenderer`, node materials, or renderer migrations merely because an external skill recommends them.

## UVA product rules

- Evidence before invention: label measured, derived, inferred, and authored design intent honestly.
- Preserve real dimensions and walking-scale spatial logic before stylistic simplification.
- Buildings must survive silhouette/clay inspection, raking light, close-range walking views, and oblique orbit-like views rather than one hero screenshot.
- Resolve massing and exposed surfaces before facade rhythm, openings, trim, or ornament.
- Compile by material slot where practical, but do not destroy required material separation.
- Keep existing merge/instancing/disposal patterns unless a measured reason justifies changing them.
- Every visual claim needs objective acceptance: triangle/object/draw-call cost, console/page errors, named proof views, and machine-readable artifacts.
- Do not relax teleport, collision, terrain, provenance, or performance gates to make visual work pass.
