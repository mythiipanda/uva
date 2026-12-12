import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { colorRGB } from "@/game/render/merge";
import { NPC_DRESS_ROLE, createNpcObject, npcVisualAssetStats, setNpcDressSeason, syncNpcObject } from "@/game/npc/factories";
import type { NpcKind, NpcState } from "@/game/npc/types";

const TAU = Math.PI * 2;

const PALETTES = [
  { shirt: 0x4f7fb0, pants: 0x232d4b, skin: 0xd9b48a, hair: 0x2a1d16, accent: 0xf4efe1, shoes: 0x24201d },
  { shirt: 0xb0563f, pants: 0x6b6254, skin: 0x9b6849, hair: 0x3a2418, accent: 0xe57200, shoes: 0x2b2724 },
  { shirt: 0x6b9e5a, pants: 0x30445f, skin: 0x5f3f2e, hair: 0x17120f, accent: 0xf4efe1, shoes: 0x24201d },
  { shirt: 0x8a7fb8, pants: 0x252a33, skin: 0xe8c3a0, hair: 0x9a6a38, accent: 0x232d4b, shoes: 0x2b2724 },
  { shirt: 0xc9a24b, pants: 0x232d4b, skin: 0x8f5f43, hair: 0x4a2d1d, accent: 0xf4efe1, shoes: 0x24201d },
  { shirt: 0x7a8b99, pants: 0x6b6254, skin: 0x6e4935, hair: 0x211812, accent: 0xe57200, shoes: 0x2b2724 },
  { shirt: 0x4f7fb0, pants: 0x1f232a, skin: 0x8f5f43, hair: 0x5a3a24, accent: 0xe57200, shoes: 0x24201d },
  { shirt: 0xb0563f, pants: 0x30445f, skin: 0xe8c3a0, hair: 0x2a1d16, accent: 0xf4efe1, shoes: 0x2b2724 },
  { shirt: 0x6b9e5a, pants: 0x232d4b, skin: 0xd9b48a, hair: 0x3f4350, accent: 0x232d4b, shoes: 0x24201d },
  { shirt: 0x8a7fb8, pants: 0x6b6254, skin: 0x5f3f2e, hair: 0x17120f, accent: 0xf4efe1, shoes: 0x2b2724 },
  { shirt: 0xc9a24b, pants: 0x252a33, skin: 0x9b6849, hair: 0x2a1d16, accent: 0xe57200, shoes: 0x24201d },
  { shirt: 0x7a8b99, pants: 0x30445f, skin: 0xd9b48a, hair: 0x9a6a38, accent: 0xf4efe1, shoes: 0x2b2724 },
] as const;

function hashForId(id: string): number {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return hash;
}

let cachedIds: string[] | null = null;
function idsByVariant(): string[] {
  if (cachedIds) return cachedIds;
  const found = new Array<string | undefined>(12);
  for (let serial = 0; found.filter((id) => id !== undefined).length < 12 && serial < 500; serial += 1) {
    const id = `construction-${serial}`;
    found[hashForId(id) % 12] ??= id;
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

function stateFor(id: string, kind: NpcKind, frame: number): NpcState {
  const speed = kind === "jogger" ? 3.1 : 1.5;
  const moving = kind === "walker" || kind === "jogger";
  return {
    id,
    kind,
    x: 0,
    z: 0,
    heading: 0,
    speed,
    activity: kind === "sitter" ? "sitting" : kind === "jogger" ? "jogging" : moving ? "walking" : "singing",
    phase: moving ? walkingPhase(frame, speed) : 0,
  };
}

function objectFor(id: string, kind: NpcKind, frame: number): THREE.Group {
  const state = stateFor(id, kind, frame);
  const object = createNpcObject(state);
  syncNpcObject(object, state, 0, 0, 20);
  return object;
}

function detailMesh(object: THREE.Group): THREE.Mesh {
  const mesh = object.getObjectByName("npc-human-detail");
  expect(mesh).toBeInstanceOf(THREE.Mesh);
  return mesh as THREE.Mesh;
}

function silhouetteMesh(object: THREE.Group): THREE.Mesh {
  const mesh = object.getObjectByName("npc-silhouette");
  expect(mesh).toBeInstanceOf(THREE.Mesh);
  return mesh as THREE.Mesh;
}

function triangles(geometry: THREE.BufferGeometry): number {
  return (geometry.index ? geometry.index.count : geometry.getAttribute("position").count) / 3;
}

function boundsForIndices(geometry: THREE.BufferGeometry, indices: Iterable<number>): THREE.Box3 {
  const position = geometry.getAttribute("position") as THREE.BufferAttribute;
  const bounds = new THREE.Box3();
  const point = new THREE.Vector3();
  for (const index of indices) bounds.expandByPoint(point.set(position.getX(index), position.getY(index), position.getZ(index)));
  return bounds;
}

function fullBounds(geometry: THREE.BufferGeometry): THREE.Box3 {
  geometry.computeBoundingBox();
  return geometry.boundingBox!.clone();
}

function size(bounds: THREE.Box3): { width: number; height: number; depth: number } {
  return {
    width: bounds.max.x - bounds.min.x,
    height: bounds.max.y - bounds.min.y,
    depth: bounds.max.z - bounds.min.z,
  };
}

function dressSpans(geometry: THREE.BufferGeometry): { start: number; count: number; role: number }[] {
  const metadata = geometry.userData.npcDress;
  expect(metadata).toBeTruthy();
  return Array.from({ length: metadata.spanRoles.length }, (_, index) => ({
    start: metadata.spanStarts[index]!,
    count: metadata.spanCounts[index]!,
    role: metadata.spanRoles[index]!,
  }));
}

function indicesForRoles(geometry: THREE.BufferGeometry, roles: ReadonlySet<number>): number[] {
  const indices: number[] = [];
  for (const span of dressSpans(geometry)) {
    if (!roles.has(span.role)) continue;
    for (let vertex = span.start; vertex < span.start + span.count; vertex += 1) indices.push(vertex);
  }
  return indices;
}

function cranialBounds(geometry: THREE.BufferGeometry): THREE.Box3 {
  return boundsForIndices(geometry, indicesForRoles(geometry, new Set([NPC_DRESS_ROLE.headSkin, NPC_DRESS_ROLE.hair, NPC_DRESS_ROLE.accent])));
}

function spanCenterlineLength(geometry: THREE.BufferGeometry, span: { start: number; count: number }): number {
  const position = geometry.getAttribute("position") as THREE.BufferAttribute;
  const points: THREE.Vector3[] = [];
  for (let vertex = span.start; vertex < span.start + span.count; vertex += 1) points.push(new THREE.Vector3(position.getX(vertex), position.getY(vertex), position.getZ(vertex)));
  const bounds = new THREE.Box3();
  for (const point of points) bounds.expandByPoint(point);
  const extents = [bounds.max.x - bounds.min.x, bounds.max.y - bounds.min.y, bounds.max.z - bounds.min.z];
  const axis = extents.indexOf(Math.max(...extents));
  const projections = points.map((point) => point.getComponent(axis)).sort((a, b) => a - b);
  const median = (projections[Math.floor(projections.length / 2) - 1]! + projections[Math.floor(projections.length / 2)]!) * 0.5;
  const low = new THREE.Vector3();
  const high = new THREE.Vector3();
  let lowCount = 0;
  let highCount = 0;
  for (const point of points) {
    if (point.getComponent(axis) <= median) {
      low.add(point);
      lowCount += 1;
    } else {
      high.add(point);
      highCount += 1;
    }
  }
  expect(lowCount).toBeGreaterThan(0);
  expect(highCount).toBeGreaterThan(0);
  return low.divideScalar(lowCount).distanceTo(high.divideScalar(highCount));
}

function handLengths(geometry: THREE.BufferGeometry): number[] {
  return dressSpans(geometry)
    .filter((span) => span.role === NPC_DRESS_ROLE.handSkin)
    .map((span) => spanCenterlineLength(geometry, span));
}

function expectExactRoleColors(geometry: THREE.BufferGeometry, palette: (typeof PALETTES)[number], winter: boolean): void {
  const color = geometry.getAttribute("color") as THREE.BufferAttribute;
  const skin = colorRGB(palette.skin);
  const forearm = colorRGB(winter ? palette.shirt : palette.skin);
  for (const span of dressSpans(geometry)) {
    if (![NPC_DRESS_ROLE.forearmSkin, NPC_DRESS_ROLE.handSkin, NPC_DRESS_ROLE.neckSkin, NPC_DRESS_ROLE.headSkin].includes(span.role as 2 | 3 | 4 | 5)) continue;
    const expected = span.role === NPC_DRESS_ROLE.forearmSkin ? forearm : skin;
    for (let vertex = span.start; vertex < span.start + span.count; vertex += 1) {
      expect(color.getX(vertex)).toBeCloseTo(expected[0], 7);
      expect(color.getY(vertex)).toBeCloseTo(expected[1], 7);
      expect(color.getZ(vertex)).toBeCloseTo(expected[2], 7);
    }
  }
}

function colorMultipliersForBase(geometry: THREE.BufferGeometry, hex: number, include: (position: THREE.Vector3) => boolean): number[] {
  const color = geometry.getAttribute("color") as THREE.BufferAttribute;
  const base = colorRGB(hex);
  const multipliers: number[] = [];
  for (const candidate of [1, 0.9, 0.88, 0.84, 0.74]) {
    const expected = base.map((channel) => channel * candidate);
    for (let vertex = 0; vertex < color.count; vertex += 1) {
      const error = Math.hypot(color.getX(vertex) - expected[0]!, color.getY(vertex) - expected[1]!, color.getZ(vertex) - expected[2]!);
      if (error < 1e-6 && include(new THREE.Vector3((geometry.getAttribute("position") as THREE.BufferAttribute).getX(vertex), (geometry.getAttribute("position") as THREE.BufferAttribute).getY(vertex), (geometry.getAttribute("position") as THREE.BufferAttribute).getZ(vertex)))) multipliers.push(candidate);
    }
  }
  return multipliers;
}

function expectHuePreservingShading(geometry: THREE.BufferGeometry, palette: (typeof PALETTES)[number]): void {
  const expectations: [keyof typeof palette, number, number][] = [
    ["shirt", 0.89, 0.91],
    ["pants", 0.87, 0.89],
    ["hair", 0.83, 0.85],
    ["shoes", 0.73, 0.75],
  ];
  const regions: Record<keyof typeof palette, (position: THREE.Vector3) => boolean> = {
    shirt: (p) => Math.abs(p.x) < 0.18 && ((p.y > 0.88 && p.y < 1.02) || (p.y > 0.3 && p.y < 0.43)),
    pants: (p) => p.y < 0.25,
    hair: (p) => p.y > 1.5 || (p.y > 0.88 && p.y < 1.3),
    shoes: (p) => p.y < 0.03,
    skin: () => false,
    accent: () => false,
  };
  for (const [key, min, max] of expectations) {
    const multipliers = colorMultipliersForBase(geometry, palette[key], regions[key]);
    const shaded = multipliers.filter((value) => value < 0.995);
    expect(shaded.length, `${key} should have deterministic shaded vertices`).toBeGreaterThan(0);
    for (const value of shaded) {
      expect(value, `${key} shading stays inside its contracted band`).toBeGreaterThanOrEqual(min - 1e-4);
      expect(value, `${key} shading stays inside its contracted band`).toBeLessThanOrEqual(max + 1e-4);
    }
  }
}

describe("NPC zero-cost construction proportions and values", () => {
  it("keeps exact mesh/material/texture structure and triangle ceilings across all variants and gait frames", () => {
    for (const [variant, id] of idsByVariant().entries()) {
      const cap = variant % 4 === 1;
      const cases: [NpcKind, number[]][] = [
        ["singer", [0]],
        ["sitter", [0]],
        ["walker", [0, 1, 2, 3]],
        ["jogger", [0, 1, 2, 3]],
      ];
      for (const [kind, frames] of cases) {
        for (const frame of frames) {
          const object = objectFor(id, kind, frame);
          const materials = new Set<string>();
          const textures = new Set<string>();
          const meshes: THREE.Mesh[] = [];
          object.traverse((child) => {
            if (!(child instanceof THREE.Mesh)) return;
            meshes.push(child);
            for (const material of Array.isArray(child.material) ? child.material : [child.material]) {
              materials.add(material.uuid);
              for (const value of Object.values(material)) if (value instanceof THREE.Texture) textures.add(value.uuid);
            }
          });
          expect(meshes).toHaveLength(2);
          expect(meshes.filter((mesh) => mesh.visible)).toHaveLength(1);
          expect(materials.size).toBe(1);
          expect(textures.size).toBe(0);
          const detailTriangles = triangles(detailMesh(object).geometry);
          expect(detailTriangles).toBeLessThanOrEqual(cap ? 258 : 249);
          const silhouetteTriangles = triangles(silhouetteMesh(object).geometry);
          expect(silhouetteTriangles).toBeLessThanOrEqual(kind === "sitter" ? 112 : 88);
        }
      }
    }
    expect(npcVisualAssetStats().strideFrames).toBe(4);
    expect(npcVisualAssetStats().dressMetadataBytes).toBeLessThan(128 * 1024);
  });

  it("meets height, width, cranial, hand-length, and support-ground invariants in every pose/frame", () => {
    for (const id of idsByVariant()) {
      const cases: [NpcKind, number[]][] = [
        ["singer", [0]],
        ["sitter", [0]],
        ["walker", [0, 1, 2, 3]],
        ["jogger", [0, 1, 2, 3]],
      ];
      for (const [kind, frames] of cases) {
        for (const frame of frames) {
          const geometry = detailMesh(objectFor(id, kind, frame)).geometry;
          const bounds = fullBounds(geometry);
          const dimensions = size(bounds);
          if (kind !== "sitter") {
            expect(dimensions.height).toBeGreaterThanOrEqual(1.8);
            expect(dimensions.height).toBeLessThanOrEqual(1.87);
          }
          expect(dimensions.width).toBeLessThanOrEqual(0.62);
          const cranial = size(cranialBounds(geometry));
          expect(cranial.width).toBeLessThanOrEqual(0.29);
          expect(cranial.height).toBeLessThanOrEqual(0.32);
          expect(cranial.depth).toBeLessThanOrEqual(0.29);
          const hands = handLengths(geometry);
          expect(hands).toHaveLength(2);
          for (const length of hands) {
            if (kind === "sitter") {
              expect(length).toBeGreaterThanOrEqual(0.13);
              expect(length).toBeLessThanOrEqual(0.17);
            } else {
              expect(length).toBeGreaterThanOrEqual(0.145);
              expect(length).toBeLessThanOrEqual(0.155);
            }
          }
          expect(bounds.min.y).toBeGreaterThanOrEqual(-0.005);
          expect(bounds.min.y).toBeLessThanOrEqual(0.01);
        }
      }
    }
  });

  it("keeps silhouette proportions coherent with detail construction", () => {
    for (const id of idsByVariant()) {
      for (const kind of ["singer", "sitter", "walker", "jogger"] as const) {
        const object = objectFor(id, kind, 0);
        const detail = detailMesh(object).geometry;
        const silhouette = silhouetteMesh(object).geometry;
        const detailBounds = size(fullBounds(detail));
        const silhouetteBounds = size(fullBounds(silhouette));
        expect(silhouetteBounds.width).toBeLessThanOrEqual(detailBounds.width + 0.025);
        expect(silhouetteBounds.height).toBeLessThanOrEqual(detailBounds.height + 0.025);
        const detailCranialWidth = size(cranialBounds(detail)).width;
        const position = silhouette.getAttribute("position") as THREE.BufferAttribute;
        const headCutoff = kind === "sitter" ? 0.94 : 1.56;
        const silhouetteHeadIndices: number[] = [];
        for (let vertex = 0; vertex < position.count; vertex += 1) if (position.getY(vertex) >= headCutoff) silhouetteHeadIndices.push(vertex);
        const headWidth = size(boundsForIndices(silhouette, silhouetteHeadIndices)).width;
        expect(headWidth).toBeLessThanOrEqual(detailCranialWidth + 0.025);
      }
    }
  });

  it("preserves exact seasonal skin/forearm colors while broad shading remains hue-preserving and deterministic", () => {
    setNpcDressSeason("summer");
    for (const [variant, id] of idsByVariant().entries()) {
      const palette = PALETTES[variant]!;
      const cases: [NpcKind, number[]][] = [["singer", [0]], ["sitter", [0]], ["walker", [0, 1, 2, 3]], ["jogger", [0, 1, 2, 3]]];
      for (const [kind, frames] of cases) {
        for (const frame of frames) {
          const geometry = detailMesh(objectFor(id, kind, frame)).geometry;
          expectExactRoleColors(geometry, palette, false);
          expectHuePreservingShading(geometry, palette);
        }
      }
    }
    setNpcDressSeason("winter");
    for (const [variant, id] of idsByVariant().entries()) {
      const geometry = detailMesh(objectFor(id, "walker", 0)).geometry;
      expectExactRoleColors(geometry, PALETTES[variant]!, true);
    }
    setNpcDressSeason("summer");
  });
});
