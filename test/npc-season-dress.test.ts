import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { colorRGB } from "@/game/render/merge";
import { NPC_DRESS_ROLE, createNpcObject, npcVisualAssetStats, setNpcDressSeason, syncNpcObject } from "@/game/npc/factories";
import type { NpcKind, NpcState } from "@/game/npc/types";

interface DressSpan {
  start: number;
  count: number;
  role: string;
}

const TAU = Math.PI * 2;

function npc(id: string, kind: NpcKind, activity: NpcState["activity"], phase = 0): NpcState {
  return {
    id,
    kind,
    x: 0,
    z: 0,
    heading: 0,
    speed: kind === "jogger" ? 3.1 : 1.5,
    activity,
    phase,
  };
}

function detailMesh(group: THREE.Group): THREE.Mesh {
  const mesh = group.getObjectByName("npc-human-detail");
  expect(mesh).toBeInstanceOf(THREE.Mesh);
  return mesh as THREE.Mesh;
}

const ROLE_NAMES = new Map<number, string>(Object.entries(NPC_DRESS_ROLE).map(([name, code]) => [code, name]));

function dress(geometry: THREE.BufferGeometry): { spans: DressSpan[]; canonicalShirt: number; canonicalSkin: number } {
  const metadata = geometry.userData.npcDress;
  expect(metadata).toBeTruthy();
  expect(metadata.spanStarts).toBeInstanceOf(Uint32Array);
  expect(metadata.spanCounts).toBeInstanceOf(Uint32Array);
  expect(metadata.spanRoles).toBeInstanceOf(Uint8Array);
  const spans = Array.from({ length: metadata.spanRoles.length }, (_, index) => ({
    start: metadata.spanStarts[index],
    count: metadata.spanCounts[index],
    role: ROLE_NAMES.get(metadata.spanRoles[index]) ?? "other",
  }));
  for (const role of ["forearmSkin", "handSkin", "neckSkin", "headSkin", "shirt"]) {
    expect(spans.some((span) => span.role === role)).toBe(true);
  }
  return { spans, canonicalShirt: metadata.canonicalShirt, canonicalSkin: metadata.canonicalSkin };
}

let cachedIds: string[] | null = null;

function idsByVariant(): string[] {
  if (cachedIds) return cachedIds;
  const found = new Array<string | undefined>(12);
  for (let serial = 0; found.filter((id) => id !== undefined).length < 12 && serial < 500; serial += 1) {
    const id = `season-dress-${serial}`;
    let hash = 0;
    for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
    found[hash % 12] ??= id;
  }
  cachedIds = found.map((id) => {
    expect(id).toBeTypeOf("string");
    return id!;
  });
  return cachedIds;
}

function walkingPhase(frame: number, speed: number): number {
  return (frame / 4) * TAU / (0.8 + speed * 0.45);
}

function geometryFor(id: string, kind: NpcKind, frame = 0): THREE.BufferGeometry {
  const isSitting = kind === "sitter";
  const moving = kind === "walker" || kind === "jogger";
  const speed = kind === "jogger" ? 3.1 : 1.5;
  const state = npc(id, kind, isSitting ? "sitting" : moving ? (kind === "jogger" ? "jogging" : "walking") : "singing", moving ? walkingPhase(frame, speed) : 0);
  const object = createNpcObject(state);
  syncNpcObject(object, state, 0, 0, 20);
  return detailMesh(object).geometry;
}

function warmHumanCache(options: { skipJoggingFrameThree?: boolean } = {}): Map<string, THREE.BufferGeometry> {
  const geometries = new Map<string, THREE.BufferGeometry>();
  for (const [variant, id] of idsByVariant().entries()) {
    const cases: [string, NpcKind, number][] = [
      ["standing", "singer", 0],
      ["sitting", "sitter", 0],
    ];
    for (const kind of ["walker", "jogger"] as const) {
      for (let frame = 0; frame < 4; frame += 1) cases.push([`${kind}-${frame}`, kind, frame]);
    }
    for (const [label, kind, frame] of cases) {
      if (options.skipJoggingFrameThree && kind === "jogger" && frame === 3) continue;
      geometries.set(`${variant}:${label}`, geometryFor(id, kind, frame));
    }
  }
  return geometries;
}

function colorsCopy(geometry: THREE.BufferGeometry): Float32Array {
  return new Float32Array((geometry.getAttribute("color") as THREE.BufferAttribute).array as Float32Array);
}

function expectColorsClose(actual: ArrayLike<number>, expected: ArrayLike<number>, tolerance = 1e-7): void {
  expect(actual.length).toBe(expected.length);
  for (let index = 0; index < actual.length; index += 1) expect(Math.abs(actual[index]! - expected[index]!)).toBeLessThanOrEqual(tolerance);
}

function expectSeasonSemantics(geometry: THREE.BufferGeometry, season: "winter" | "warm"): void {
  const metadata = dress(geometry);
  const color = geometry.getAttribute("color") as THREE.BufferAttribute;
  const forearmTotal = metadata.spans.filter((span) => span.role === "forearmSkin").reduce((sum, span) => sum + span.count, 0);
  const handTotal = metadata.spans.filter((span) => span.role === "handSkin").reduce((sum, span) => sum + span.count, 0);
  const neckTotal = metadata.spans.filter((span) => span.role === "neckSkin").reduce((sum, span) => sum + span.count, 0);
  expect(forearmTotal).toBe(72);
  expect(handTotal).toBe(60);
  expect(neckTotal).toBe(36);

  const skin = colorRGB(metadata.canonicalSkin);
  const expectedForearm = colorRGB(season === "winter" ? metadata.canonicalShirt : metadata.canonicalSkin);
  for (const span of metadata.spans) {
    if (span.role !== "forearmSkin" && span.role !== "handSkin" && span.role !== "neckSkin" && span.role !== "headSkin") continue;
    const expected = span.role === "forearmSkin" ? expectedForearm : skin;
    for (let vertex = span.start; vertex < span.start + span.count; vertex += 1) {
      expect(color.getX(vertex)).toBeCloseTo(expected[0], 7);
      expect(color.getY(vertex)).toBeCloseTo(expected[1], 7);
      expect(color.getZ(vertex)).toBeCloseTo(expected[2], 7);
    }
  }
}

describe("NPC seasonal dress", () => {
  it("recolors only canonical forearm spans in winter across all variants, poses, and gait frames", () => {
    setNpcDressSeason("summer");
    const geometries = warmHumanCache();
    expect(geometries.size).toBe(120);
    const warm = new Map([...geometries].map(([key, geometry]) => [key, colorsCopy(geometry)]));

    setNpcDressSeason("winter");
    for (const [key, geometry] of geometries) {
      expectSeasonSemantics(geometry, "winter");
      const before = warm.get(key)!;
      const metadata = dress(geometry);
      const outside = new Float32Array(before);
      for (const span of metadata.spans.filter((span) => span.role === "forearmSkin")) {
        for (let vertex = span.start; vertex < span.start + span.count; vertex += 1) {
          outside[vertex * 3] = (geometry.getAttribute("color") as THREE.BufferAttribute).getX(vertex);
          outside[vertex * 3 + 1] = (geometry.getAttribute("color") as THREE.BufferAttribute).getY(vertex);
          outside[vertex * 3 + 2] = (geometry.getAttribute("color") as THREE.BufferAttribute).getZ(vertex);
        }
      }
      expectColorsClose((geometry.getAttribute("color") as THREE.BufferAttribute).array as Float32Array, outside);
    }

    for (const season of ["spring", "summer", "autumn"] as const) {
      setNpcDressSeason(season);
      for (const [key, geometry] of geometries) {
        expectSeasonSemantics(geometry, "warm");
        expectColorsClose((geometry.getAttribute("color") as THREE.BufferAttribute).array as Float32Array, warm.get(key)!);
      }
    }
  });

  it("constructs new cache entries in the current season and remains object/cache stable through repeated toggles", () => {
    setNpcDressSeason("summer");
    const geometries = warmHumanCache({ skipJoggingFrameThree: true });
    setNpcDressSeason("winter");
    const late = geometryFor(idsByVariant()[0]!, "jogger", 3);
    expectSeasonSemantics(late, "winter");

    const state = npc(idsByVariant()[1]!, "walker", "walking");
    const object = createNpcObject(state);
    syncNpcObject(object, state, 0, 0, 20);
    const meshBefore = detailMesh(object);
    const geometryBefore = meshBefore.geometry;
    const cacheBefore = npcVisualAssetStats();
    for (let cycle = 0; cycle < 6; cycle += 1) {
      setNpcDressSeason(cycle % 2 === 0 ? "summer" : "winter");
    }
    const started = performance.now();
    setNpcDressSeason("summer");
    const elapsedMs = performance.now() - started;
    expect(elapsedMs).toBeLessThan(2);
    expect(detailMesh(object)).toBe(meshBefore);
    expect(detailMesh(object).geometry).toBe(geometryBefore);
    expect(npcVisualAssetStats()).toEqual(cacheBefore);
    expect(npcVisualAssetStats().dressMetadataBytes).toBeLessThan(128 * 1024);
    expect([...geometries.values(), late].every((geometry) => geometry instanceof THREE.BufferGeometry)).toBe(true);

    setNpcDressSeason("summer");
    const frameGeometries = new Set<THREE.BufferGeometry>();
    for (let frame = 0; frame < 4; frame += 1) {
      state.phase = walkingPhase(frame, state.speed);
      syncNpcObject(object, state, frame / 60, 0, 20);
      frameGeometries.add(detailMesh(object).geometry);
      expectSeasonSemantics(detailMesh(object).geometry, "warm");
    }
    expect(frameGeometries.size).toBe(4);
  });


  it("applies the current season immediately in a fresh factory module cache", async () => {
    vi.resetModules();
    const fresh = await import("@/game/npc/factories");
    fresh.setNpcDressSeason("winter");
    const object = fresh.createNpcObject(npc("fresh-winter-construction", "sitter", "sitting"));
    const mesh = object.getObjectByName("npc-human-detail") as THREE.Mesh;
    expectSeasonSemantics(mesh.geometry, "winter");
    vi.resetModules();
  });

  it("keeps hidden-local-avatar proof captures free of the local player blob shadow", async () => {
    const fs = await import("node:fs/promises");
    const source = await fs.readFile(new URL("../src/game/core/GameEngine.ts", import.meta.url), "utf8");
    expect(source).toContain("if (this.engineOptions.proofHideLocalAvatar !== true) {");
    expect(source).toContain("this.blobShadows?.add(this.controller.transform.x, this.controller.transform.z, 0.6, playerGround, this.controller.state.facingYaw, \"humanoid\");");
    const bridgeIndex = source.indexOf("setNpcDressSeason(this.settings.season);");
    const runtimeGuardIndex = source.indexOf("if (!this.systems) return;", bridgeIndex);
    expect(bridgeIndex).toBeGreaterThanOrEqual(0);
    expect(runtimeGuardIndex).toBeGreaterThan(bridgeIndex);
  });
});
