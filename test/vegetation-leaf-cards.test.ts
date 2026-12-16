import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import type { WorldSnapshot } from "../src/types/world";
import { createWorldRenderer } from "../src/game/world";
import { lawnAxis } from "../src/game/world/lawn";
import {
  buildCanopyGeometry,
  buildFarCanopyGeometry,
  buildVegetation,
  CANOPY_ARCHETYPE_IDS,
  CANOPY_ARCHETYPES,
  canopyGeometryDetailForQuality,
  TRUNK_CLOSE_FADE_END_METERS,
  TRUNK_CLOSE_FADE_START_METERS,
} from "../src/game/world/vegetation";
import { CANOPY_TRIANGLE_COUNTS, CANOPY_SHELL_TRIANGLE_COUNTS, CANOPY_SHELL_VERTEX_COUNTS, canopyCardIsCavity, canopyLeafCardCount } from "../src/game/world/vegetation-leaf-geometry";
import { LEAF_CANOPY_UNIFORMS, leafCanopyQualitySettings, syncLeafCanopyShadowView } from "../src/game/world/vegetation-leaf-material";
import { createLeafClusterTexture, LEAF_CLUSTER_TEXTURE_SIZE } from "../src/game/world/vegetation-leaf-texture";
import { isUpperLawnClearZone } from "../src/game/world/tree-evidence";
import { MEASURED_CANOPY_PILOT_EVIDENCE } from "../src/game/world/measured-canopy-pilot";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";

const productionWorld = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;

function geometryTriangles(geometry: THREE.BufferGeometry): number {
  return Math.floor((geometry.index ? geometry.index.count : geometry.getAttribute("position").count) / 3);
}

function leafCardVertexIndex(detail: "high" | "medium", card: number): number {
  return CANOPY_SHELL_VERTEX_COUNTS[detail] + card * 4;
}

function instancedMeshes(group: THREE.Group, prefix: string): THREE.InstancedMesh[] {
  const meshes: THREE.InstancedMesh[] = [];
  group.traverse((object) => {
    if (object instanceof THREE.InstancedMesh && object.name.startsWith(prefix)) meshes.push(object);
  });
  return meshes;
}

function treeTestWorld(count = 12): WorldSnapshot {
  const world = emptyWorldSnapshot();
  world.bounds = { minX: -80, minZ: -80, maxX: 80, maxZ: 80 };
  for (let i = 0; i < count; i += 1) {
    world.points.push({
      id: `leaf-cost-tree-${i}`,
      position: [(i % 4) * 5 + 10, Math.floor(i / 4) * 5 + 10],
      kind: "tree",
    });
  }
  return world;
}

function visibleTreeCost(group: THREE.Group): { objects: number; triangles: number } {
  const cost = { objects: 0, triangles: 0 };
  group.traverse((object) => {
    if (!object.visible || !(object instanceof THREE.InstancedMesh) || !object.name.startsWith("tree-")) return;
    cost.objects += 1;
    cost.triangles += geometryTriangles(object.geometry) * Math.max(0, object.count);
  });
  return cost;
}

function textureAlphaAt(data: Uint8Array, size: number, u: number, v: number): number {
  const x = Math.max(0, Math.min(size - 1, Math.floor(u * size)));
  const y = Math.max(0, Math.min(size - 1, Math.floor(v * size)));
  return data[(y * size + x) * 4 + 3]! / 255;
}

function projectedCanopyCoverage(geometry: THREE.BufferGeometry, texture: THREE.DataTexture, yawDegrees: number): { coverage: number; emptyRowFraction: number } {
  const data = texture.image.data as Uint8Array;
  const size = texture.image.width as number;
  const positions = geometry.getAttribute("position") as THREE.BufferAttribute;
  const uvs = geometry.getAttribute("uv") as THREE.BufferAttribute;
  const leafMeta = geometry.getAttribute("aLeaf") as THREE.BufferAttribute;
  const yaw = (yawDegrees * Math.PI) / 180;
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  const projected: Array<{ x: number; y: number; u: number; v: number }> = [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < positions.count; i += 1) {
    const x0 = positions.getX(i);
    const z0 = positions.getZ(i);
    const x = x0 * cos - z0 * sin;
    const y = positions.getY(i);
    projected.push({ x, y, u: uvs.getX(i), v: uvs.getY(i) });
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }

  const resolution = 128;
  const mask = new Uint8Array(resolution * resolution);
  const geometryIndex = geometry.index;
  const triangleCount = geometryIndex ? geometryIndex.count / 3 : positions.count / 3;
  for (let triangle = 0; triangle < triangleCount; triangle += 1) {
    const indexA = geometryIndex ? geometryIndex.getX(triangle * 3) : triangle * 3;
    const indexB = geometryIndex ? geometryIndex.getX(triangle * 3 + 1) : triangle * 3 + 1;
    const indexC = geometryIndex ? geometryIndex.getX(triangle * 3 + 2) : triangle * 3 + 2;
    const a = projected[indexA]!;
    const b = projected[indexB]!;
    const c = projected[indexC]!;
    const opaqueShellMass = leafMeta.getX(indexA) < -1.5;
    const minPx = Math.max(0, Math.floor(((Math.min(a.x, b.x, c.x) - minX) / (maxX - minX)) * (resolution - 1)));
    const maxPx = Math.min(resolution - 1, Math.ceil(((Math.max(a.x, b.x, c.x) - minX) / (maxX - minX)) * (resolution - 1)));
    const minPy = Math.max(0, Math.floor(((Math.min(a.y, b.y, c.y) - minY) / (maxY - minY)) * (resolution - 1)));
    const maxPy = Math.min(resolution - 1, Math.ceil(((Math.max(a.y, b.y, c.y) - minY) / (maxY - minY)) * (resolution - 1)));
    const denominator = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y);
    if (Math.abs(denominator) < 1e-8) continue;
    for (let py = minPy; py <= maxPy; py += 1) {
      for (let px = minPx; px <= maxPx; px += 1) {
        const x = minX + ((px + 0.5) / resolution) * (maxX - minX);
        const y = minY + ((py + 0.5) / resolution) * (maxY - minY);
        const wa = ((b.y - c.y) * (x - c.x) + (c.x - b.x) * (y - c.y)) / denominator;
        const wb = ((c.y - a.y) * (x - c.x) + (a.x - c.x) * (y - c.y)) / denominator;
        const wc = 1 - wa - wb;
        if (wa < -0.001 || wb < -0.001 || wc < -0.001) continue;
        const u = wa * a.u + wb * b.u + wc * c.u;
        const v = wa * a.v + wb * b.v + wc * c.v;
        if (opaqueShellMass || textureAlphaAt(data, size, u, v) >= 0.34) mask[py * resolution + px] = 1;
      }
    }
  }

  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;
  const radiusX = (maxX - minX) / 2;
  const radiusY = (maxY - minY) / 2;
  let inside = 0;
  let covered = 0;
  let sparseRows = 0;
  for (let py = 0; py < resolution; py += 1) {
    let rowInside = 0;
    let rowCovered = 0;
    for (let px = 0; px < resolution; px += 1) {
      const x = minX + ((px + 0.5) / resolution) * (maxX - minX);
      const y = minY + ((py + 0.5) / resolution) * (maxY - minY);
      const ex = (x - centerX) / radiusX;
      const ey = (y - centerY) / radiusY;
      if (ex * ex + ey * ey > 1) continue;
      inside += 1;
      rowInside += 1;
      if (mask[py * resolution + px]) {
        covered += 1;
        rowCovered += 1;
      }
    }
    if (rowInside >= resolution * 0.32 && rowCovered / rowInside < 0.12) sparseRows += 1;
  }
  return { coverage: covered / inside, emptyRowFraction: sparseRows / resolution };
}

function cardDepthSpread(geometry: THREE.BufferGeometry, card: number): number {
  const positions = geometry.getAttribute("position") as THREE.BufferAttribute;
  const cornerVertices = [0, 1, 2, 3];
  const corners = cornerVertices.map((offset) => {
    const vertex = leafCardVertexIndex("high", card) + offset;
    return new THREE.Vector3(positions.getX(vertex), positions.getY(vertex), positions.getZ(vertex));
  });
  const cardNormal = corners[1]!.clone().sub(corners[0]!).cross(corners[3]!.clone().sub(corners[0]!)).normalize();
  const depths = corners.map((corner) => corner.clone().sub(corners[0]!).dot(cardNormal));
  return Math.max(...depths) - Math.min(...depths);
}

function trunkCapacityPositions(group: THREE.Group): Array<[number, number, number]> {
  const matrix = new THREE.Matrix4();
  const positions: Array<[number, number, number]> = [];
  for (const mesh of instancedMeshes(group, "tree-trunks-")) {
    for (let i = 0; i < mesh.instanceMatrix.count; i += 1) {
      mesh.getMatrixAt(i, matrix);
      positions.push([matrix.elements[12]!, matrix.elements[13]!, matrix.elements[14]!]);
    }
  }
  return positions;
}

describe("instanced leaf-card vegetation", () => {
  it("creates a procedural clustered alpha texture with real cutout coverage", () => {
    const texture = createLeafClusterTexture();
    expect(texture.image.width).toBe(LEAF_CLUSTER_TEXTURE_SIZE);
    expect(texture.image.height).toBe(LEAF_CLUSTER_TEXTURE_SIZE);
    const data = texture.image.data as Uint8Array;
    let opaque = 0;
    let cutout = 0;
    let transparent = 0;
    let red = 0;
    let green = 0;
    let blue = 0;
    let upperAlpha = 0;
    let lowerAlpha = 0;
    for (let i = 0; i < data.length; i += 4) {
      const alpha = data[i + 3]!;
      const y = (Math.floor(i / 4 / LEAF_CLUSTER_TEXTURE_SIZE) + 0.5) / LEAF_CLUSTER_TEXTURE_SIZE;
      if (y > 0.62 && y < 0.92) upperAlpha += alpha;
      if (y > 0.08 && y < 0.38) lowerAlpha += alpha;
      if (alpha >= 87) cutout += 1;
      if (alpha > 180) {
        opaque += 1;
        red += data[i]!;
        green += data[i + 1]!;
        blue += data[i + 2]!;
      } else if (alpha < 20) {
        transparent += 1;
      }
    }
    let innerTexels = 0;
    let innerTransparent = 0;
    let edgeTexels = 0;
    let edgeTransparent = 0;
    let horizontalTransitions = 0;
    let verticalTransitions = 0;
    const opaqueAt = (x: number, y: number) => data[(y * LEAF_CLUSTER_TEXTURE_SIZE + x) * 4 + 3]! >= 87;
    const innerMin = Math.floor(LEAF_CLUSTER_TEXTURE_SIZE * 0.125);
    const innerMax = Math.ceil(LEAF_CLUSTER_TEXTURE_SIZE * 0.875);
    const edgeWidth = Math.max(1, Math.floor(LEAF_CLUSTER_TEXTURE_SIZE / 16));
    for (let y = 0; y < LEAF_CLUSTER_TEXTURE_SIZE; y += 1) {
      for (let x = 0; x < LEAF_CLUSTER_TEXTURE_SIZE; x += 1) {
        if (x >= innerMin && x < innerMax && y >= innerMin && y < innerMax) {
          innerTexels += 1;
          if (!opaqueAt(x, y)) innerTransparent += 1;
        }
        if (x < edgeWidth || x >= LEAF_CLUSTER_TEXTURE_SIZE - edgeWidth || y < edgeWidth || y >= LEAF_CLUSTER_TEXTURE_SIZE - edgeWidth) {
          edgeTexels += 1;
          if (!opaqueAt(x, y)) edgeTransparent += 1;
        }
        if (x > 0 && opaqueAt(x, y) !== opaqueAt(x - 1, y)) horizontalTransitions += 1;
        if (y > 0 && opaqueAt(x, y) !== opaqueAt(x, y - 1)) verticalTransitions += 1;
      }
    }
    expect(upperAlpha).toBeGreaterThan(lowerAlpha * 1.2);
    expect(cutout / (LEAF_CLUSTER_TEXTURE_SIZE * LEAF_CLUSTER_TEXTURE_SIZE)).toBeGreaterThan(0.28);
    expect(cutout / (LEAF_CLUSTER_TEXTURE_SIZE * LEAF_CLUSTER_TEXTURE_SIZE)).toBeLessThan(0.66);
    const texels = LEAF_CLUSTER_TEXTURE_SIZE * LEAF_CLUSTER_TEXTURE_SIZE;
    // Counts scale with texture resolution; keep the invariant as coverage
    // ratios so the higher-resolution close-range leaf asset cannot silently
    // collapse back into either a solid sheet or skeletal confetti.
    expect(opaque / texels).toBeGreaterThan(0.24);
    expect(opaque / texels).toBeLessThan(0.58);
    // Opaque leaf-shaped mass is intentional; broad translucent haze is not.
    // Nearly two transparent texels per three opaque texels still prevents a
    // solid sheet while allowing overlapping leaves to read as woody clumps.
    expect(transparent).toBeGreaterThan(opaque * 0.6);
    expect(innerTransparent / innerTexels).toBeGreaterThan(0.04);
    expect(innerTransparent / innerTexels).toBeLessThan(0.18);
    expect(edgeTransparent / edgeTexels).toBeGreaterThan(0.9);
    expect(horizontalTransitions + verticalTransitions).toBeGreaterThan(180);
    expect(green / opaque).toBeGreaterThan(red / opaque);
    expect(red / opaque).toBeGreaterThan(blue / opaque);
    texture.dispose();
  });

  it("uses ordered non-billboard leaf cards with authored fold lighting normals and bounded detail tiers", () => {
    const high = buildCanopyGeometry("rounded", "high");
    const medium = buildCanopyGeometry("rounded", "medium");
    expect(geometryTriangles(high)).toBe(CANOPY_TRIANGLE_COUNTS.high);
    expect(geometryTriangles(medium)).toBe(CANOPY_TRIANGLE_COUNTS.medium);
    expect(geometryTriangles(high)).toBe(120);
    expect(geometryTriangles(medium)).toBe(40);
    expect(geometryTriangles(medium)).toBeLessThan(geometryTriangles(high));
    for (const [detail, geometry] of [["high", high], ["medium", medium]] as const) {
      const positions = geometry.getAttribute("position") as THREE.BufferAttribute;
      const leafMeta = geometry.getAttribute("aLeaf") as THREE.BufferAttribute;
      expect((geometry.getAttribute("color") as THREE.BufferAttribute).count).toBe(positions.count);
      expect((geometry.getAttribute("uv") as THREE.BufferAttribute).count).toBe(positions.count);
      expect(leafMeta.count).toBe(positions.count);
      expect((geometry.getAttribute("aLeafCenter") as THREE.BufferAttribute).count).toBe(positions.count);
      expect((geometry.getAttribute("aLeafNormal") as THREE.BufferAttribute).count).toBe(positions.count);
      let legacyStructuralVertices = 0;
      let shellVertices = 0;
      let maxShellRadial = 0;
      let minShellY = Number.POSITIVE_INFINITY;
      let maxShellY = Number.NEGATIVE_INFINITY;
      const interiorCavityCards = new Set<number>();
      const centers = geometry.getAttribute("aLeafCenter") as THREE.BufferAttribute;
      for (let i = 0; i < leafMeta.count; i += 1) {
        if (leafMeta.getX(i) < -0.5 && leafMeta.getX(i) > -1.5) legacyStructuralVertices += 1;
        if (leafMeta.getX(i) < -1.5) {
          shellVertices += 1;
          expect(leafMeta.getW(i)).toBe(0);
          maxShellRadial = Math.max(maxShellRadial, Math.hypot(positions.getX(i), positions.getZ(i)));
          minShellY = Math.min(minShellY, positions.getY(i));
          maxShellY = Math.max(maxShellY, positions.getY(i));
        }
      }
      // The shell is the explicit continuous interior owner. It must be present
      // exactly once, recessed inside the rim cards, and vertically contained in
      // the crown rather than recreated by sacrificial card slots.
      expect(legacyStructuralVertices).toBe(0);
      expect(shellVertices).toBe(CANOPY_SHELL_VERTEX_COUNTS[detail]);
      expect(maxShellRadial / CANOPY_ARCHETYPES.rounded.referenceCrownRadiusMeters).toBeLessThan(0.82);
      expect((maxShellY - minShellY) / CANOPY_ARCHETYPES.rounded.referenceHeightMeters).toBeLessThan(0.62);
      expect(minShellY / CANOPY_ARCHETYPES.rounded.referenceHeightMeters).toBeGreaterThan(0.36);
      for (let card = 0; card < canopyLeafCardCount(detail); card += 1) {
        const centerIndex = leafCardVertexIndex(detail, card);
        const radialInterior = Math.hypot(centers.getX(centerIndex), centers.getZ(centerIndex)) / CANOPY_ARCHETYPES.rounded.referenceCrownRadiusMeters;
        if (radialInterior < 0.62) interiorCavityCards.add(card);
      }
      expect(interiorCavityCards.size).toBeGreaterThanOrEqual(detail === "high" ? 4 : 2);

      const normals = geometry.getAttribute("normal") as THREE.BufferAttribute;
      const a = new THREE.Vector3();
      const b = new THREE.Vector3();
      const c = new THREE.Vector3();
      const geometric = new THREE.Vector3();
      const authored = new THREE.Vector3();
      const geometryIndex = geometry.index;
      expect(geometryIndex).toBeTruthy();
      const shellTriangleOffset = canopyLeafCardCount(detail) * 2;
      // Exterior cards draw before the recessed shell so depth hardware can
      // suppress shell fragments already covered by near-side leaf clusters.
      expect(geometryIndex!.getX(0)).toBeGreaterThanOrEqual(CANOPY_SHELL_VERTEX_COUNTS[detail]);
      expect(geometryIndex!.getX(shellTriangleOffset * 3)).toBeLessThan(CANOPY_SHELL_VERTEX_COUNTS[detail]);
      for (let triangle = 0; triangle < CANOPY_SHELL_TRIANGLE_COUNTS[detail]; triangle += 1) {
        const vertexA = geometryIndex!.getX((shellTriangleOffset + triangle) * 3);
        const vertexB = geometryIndex!.getX((shellTriangleOffset + triangle) * 3 + 1);
        const vertexC = geometryIndex!.getX((shellTriangleOffset + triangle) * 3 + 2);
        a.set(positions.getX(vertexA), positions.getY(vertexA), positions.getZ(vertexA));
        b.set(positions.getX(vertexB), positions.getY(vertexB), positions.getZ(vertexB));
        c.set(positions.getX(vertexC), positions.getY(vertexC), positions.getZ(vertexC));
        geometric.copy(b).sub(a).cross(c.clone().sub(a)).normalize();
        authored.set(normals.getX(vertexA), normals.getY(vertexA), normals.getZ(vertexA)).normalize();
        expect(geometric.dot(authored), `${detail} shell triangle ${triangle} outward winding`).toBeGreaterThan(0.45);
      }
    }

    const positions = high.getAttribute("position") as THREE.BufferAttribute;
    const normals = high.getAttribute("normal") as THREE.BufferAttribute;
    const leafMeta = high.getAttribute("aLeaf") as THREE.BufferAttribute;
    const leafCenters = high.getAttribute("aLeafCenter") as THREE.BufferAttribute;
    const leafNormals = high.getAttribute("aLeafNormal") as THREE.BufferAttribute;
    const geometric = new THREE.Vector3();
    const crown = new THREE.Vector3();
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    const dots: number[] = [];
    const horizontalFacing: number[] = [];
    let previousRank = -1;
    for (let card = 0; card < canopyLeafCardCount("high"); card += 1) {
      const vertex = leafCardVertexIndex("high", card);
      const triangleBase = card * 2 * 3;
      const indexA = high.index!.getX(triangleBase);
      const indexB = high.index!.getX(triangleBase + 1);
      const indexC = high.index!.getX(triangleBase + 2);
      a.set(positions.getX(indexA), positions.getY(indexA), positions.getZ(indexA));
      b.set(positions.getX(indexB), positions.getY(indexB), positions.getZ(indexB));
      c.set(positions.getX(indexC), positions.getY(indexC), positions.getZ(indexC));
      geometric.copy(b).sub(a).cross(c.clone().sub(a)).normalize();
      crown.set(normals.getX(vertex), normals.getY(vertex), normals.getZ(vertex));
      expect(crown.length()).toBeCloseTo(1, 4);
      // Exterior cards must face outward so FrontSide rasterization is a true
      // ownership/cost win rather than a hidden loss of visible leaf clusters.
      expect(geometric.dot(crown), `${card} outward card winding`).toBeGreaterThan(0);
      dots.push(Math.abs(geometric.dot(crown)));
      horizontalFacing.push(Math.abs(geometric.z));
      const rank = leafMeta.getW(vertex);
      expect(rank).toBeGreaterThanOrEqual(previousRank);
      previousRank = rank;
      for (let corner = 0; corner < 4; corner += 1) {
        expect(leafMeta.getW(vertex + corner)).toBe(rank);
        // Lambert lighting consumes the primary normal attribute. Card corners
        // deliberately share the authored fold orientation carried by
        // aLeafNormal (before envelope normal normalization); only the
        // continuous shell keeps ellipsoidal crown normals.
        expect(normals.getX(vertex + corner), `card ${card} corner ${corner} fold normal x`).toBeCloseTo(normals.getX(vertex), 8);
        expect(normals.getY(vertex + corner), `card ${card} corner ${corner} fold normal y`).toBeCloseTo(normals.getY(vertex), 8);
        expect(normals.getZ(vertex + corner), `card ${card} corner ${corner} fold normal z`).toBeCloseTo(normals.getZ(vertex), 8);
        const lightingAlignment = normals.getX(vertex + corner) * leafNormals.getX(vertex + corner)
          + normals.getY(vertex + corner) * leafNormals.getY(vertex + corner)
          + normals.getZ(vertex + corner) * leafNormals.getZ(vertex + corner);
        expect(lightingAlignment, `card ${card} corner ${corner} authored-fold alignment`).toBeGreaterThan(0.97);
      }
    }
    // Folded rim cards intentionally trade perfect ellipsoid-normal alignment
    // for non-billboard depth; the stricter signed outward-winding assertion
    // above is the FrontSide ownership gate, while this lower bound rejects a
    // return to flat tangent curtains without numeric-tuning fold depth.
    expect(dots.reduce((sum, dot) => sum + dot, 0) / dots.length).toBeGreaterThan(0.64);
    expect(horizontalFacing.reduce((sum, dot) => sum + dot, 0) / horizontalFacing.length).toBeGreaterThan(0.52);
    expect(horizontalFacing.filter((dot) => dot < 0.35).length / canopyLeafCardCount("high")).toBeLessThanOrEqual(0.3);
    let maxCardWidthRatio = 0;
    const crownRadius = CANOPY_ARCHETYPES.rounded.referenceCrownRadiusMeters;
    for (let card = 0; card < canopyLeafCardCount("high"); card += 1) {
      const vertex = leafCardVertexIndex("high", card);
      const edgeX = positions.getX(vertex + 1) - positions.getX(vertex);
      const edgeY = positions.getY(vertex + 1) - positions.getY(vertex);
      const edgeZ = positions.getZ(vertex + 1) - positions.getZ(vertex);
      const normalX = leafNormals.getX(vertex);
      const normalY = leafNormals.getY(vertex);
      const normalZ = leafNormals.getZ(vertex);
      const foldedDepth = edgeX * normalX + edgeY * normalY + edgeZ * normalZ;
      const planarWidth = Math.sqrt(Math.max(0, edgeX * edgeX + edgeY * edgeY + edgeZ * edgeZ - foldedDepth * foldedDepth));
      maxCardWidthRatio = Math.max(maxCardWidthRatio, planarWidth / crownRadius);
    }
    expect(maxCardWidthRatio).toBeLessThan(0.5);

    const centerXs: number[] = [];
    const centerYs: number[] = [];
    const centerZs: number[] = [];
    for (let card = 0; card < canopyLeafCardCount("high"); card += 1) {
      const vertex = leafCardVertexIndex("high", card);
      centerXs.push(leafCenters.getX(vertex));
      centerYs.push(leafCenters.getY(vertex));
      centerZs.push(leafCenters.getZ(vertex));
    }
    expect(Math.max(...centerXs) - Math.min(...centerXs)).toBeGreaterThan(crownRadius * 0.55);
    expect(Math.max(...centerYs) - Math.min(...centerYs)).toBeGreaterThan(1);
    expect(Math.max(...centerZs) - Math.min(...centerZs)).toBeGreaterThan(crownRadius * 0.35);
    high.dispose();
    medium.dispose();
  });

  it("distributes close cards as coherent multi-card lobes around the crown", () => {
    for (const archetype of CANOPY_ARCHETYPE_IDS) {
      const geometry = buildCanopyGeometry(archetype, "high");
      const leafCenters = geometry.getAttribute("aLeafCenter") as THREE.BufferAttribute;
      const occupiedSectors = new Set<number>();
      const radii: number[] = [];
      for (let card = 0; card < canopyLeafCardCount("high"); card += 1) {
        const vertex = leafCardVertexIndex("high", card);
        const x = leafCenters.getX(vertex);
        const z = leafCenters.getZ(vertex);
        const angle = (Math.atan2(z, x) + Math.PI * 2) % (Math.PI * 2);
        occupiedSectors.add(Math.floor((angle / (Math.PI * 2)) * 7));
        radii.push(Math.hypot(x, z));
      }
      expect(occupiedSectors.size, `${archetype} occupied close-lobe sectors`).toBeGreaterThanOrEqual(5);
      expect(new Set(radii.map((radius) => radius.toFixed(2))).size, `${archetype} radial lobe variation`).toBeGreaterThan(24);
      expect(Math.max(...radii) / CANOPY_ARCHETYPES[archetype].referenceCrownRadiusMeters).toBeLessThan(1.05);
      geometry.dispose();
    }
  });

  it("caps every planar card well below the measured crown width", () => {
    const uAxis = new THREE.Vector3();
    const vAxis = new THREE.Vector3();
    const foldNormal = new THREE.Vector3();
    for (const archetype of CANOPY_ARCHETYPE_IDS) {
      for (const detail of ["high", "medium"] as const) {
        const geometry = buildCanopyGeometry(archetype, detail);
        const positions = geometry.getAttribute("position") as THREE.BufferAttribute;
        const leafNormals = geometry.getAttribute("aLeafNormal") as THREE.BufferAttribute;
        const crownRadius = CANOPY_ARCHETYPES[archetype].referenceCrownRadiusMeters;
        const cardCount = canopyLeafCardCount(detail);
        for (let card = 0; card < cardCount; card += 1) {
          const vertex = leafCardVertexIndex(detail, card);
          uAxis.set(
            positions.getX(vertex + 1) - positions.getX(vertex),
            positions.getY(vertex + 1) - positions.getY(vertex),
            positions.getZ(vertex + 1) - positions.getZ(vertex),
          );
          vAxis.set(
            positions.getX(vertex + 3) - positions.getX(vertex),
            positions.getY(vertex + 3) - positions.getY(vertex),
            positions.getZ(vertex + 3) - positions.getZ(vertex),
          );
          foldNormal.set(leafNormals.getX(vertex), leafNormals.getY(vertex), leafNormals.getZ(vertex));
          const foldedU = uAxis.dot(foldNormal);
          const foldedV = vAxis.dot(foldNormal);
          const planarWidth = Math.max(
            Math.sqrt(Math.max(0, uAxis.lengthSq() - foldedU * foldedU)),
            Math.sqrt(Math.max(0, vAxis.lengthSq() - foldedV * foldedV)),
          );
          expect(planarWidth / crownRadius, `${archetype} ${detail} card ${card}`).toBeLessThan(0.52);
        }
        geometry.dispose();
      }
    }
  });

  it("folds smaller leaf cards enough to avoid edge-on strips within the reallocated triangle budget", () => {
    for (const archetype of CANOPY_ARCHETYPE_IDS) {
      const geometry = buildCanopyGeometry(archetype, "high");
      const spreads: number[] = [];
      for (let card = 0; card < canopyLeafCardCount("high"); card += 1) spreads.push(cardDepthSpread(geometry, card));
      const mean = spreads.reduce((sum, spread) => sum + spread, 0) / spreads.length;
      expect(Math.min(...spreads), `${archetype} minimum card depth`).toBeGreaterThan(0.025);
      expect(mean, `${archetype} mean card depth`).toBeGreaterThan(0.055);
      expect(geometryTriangles(geometry)).toBe(120);
      geometry.dispose();
    }
  });

  it("keeps outer cards broad enough at silhouette and grazing angles", () => {
    for (const archetype of CANOPY_ARCHETYPE_IDS) {
      const geometry = buildCanopyGeometry(archetype, "high");
      const positions = geometry.getAttribute("position") as THREE.BufferAttribute;
      const leafCenters = geometry.getAttribute("aLeafCenter") as THREE.BufferAttribute;
      const crownRadius = CANOPY_ARCHETYPES[archetype].referenceCrownRadiusMeters;
      const cards: Array<{
        corners: THREE.Vector3[];
        center: THREE.Vector3;
        normal: THREE.Vector3;
        width: number;
        height: number;
        radial: number;
      }> = [];
      for (let card = 0; card < canopyLeafCardCount("high"); card += 1) {
        const vertex = leafCardVertexIndex("high", card);
        const corners = [0, 1, 2, 3].map((offset) => new THREE.Vector3(
          positions.getX(vertex + offset),
          positions.getY(vertex + offset),
          positions.getZ(vertex + offset),
        ));
        const center = new THREE.Vector3(leafCenters.getX(vertex), leafCenters.getY(vertex), leafCenters.getZ(vertex));
        cards.push({
          corners,
          center,
          normal: corners[1]!.clone().sub(corners[0]!).cross(corners[3]!.clone().sub(corners[0]!)).normalize(),
          width: corners[1]!.distanceTo(corners[0]!),
          height: corners[3]!.distanceTo(corners[0]!),
          radial: Math.hypot(center.x, center.z) / crownRadius,
        });
      }

      let maxNarrowOuterFraction = 0;
      let narrowRimCards = 0;
      for (let step = 0; step < 16; step += 1) {
        const theta = (step / 16) * Math.PI * 2;
        const view = new THREE.Vector3(Math.cos(theta), 0, Math.sin(theta));
        const screenRight = new THREE.Vector3(-Math.sin(theta), 0, Math.cos(theta));
        let outerCards = 0;
        let narrowOuterCards = 0;
        for (const card of cards) {
          const widths = card.corners.map((corner) => corner.clone().sub(card.center).dot(screenRight));
          const projectedWidth = Math.max(...widths) - Math.min(...widths);
          const widthRatio = projectedWidth / card.width;
          if (card.radial > 0.52) {
            outerCards += 1;
            if (widthRatio < 0.28) narrowOuterCards += 1;
          }
          const rimX = Math.abs(card.center.dot(screenRight) / crownRadius);
          const facing = Math.abs(card.normal.dot(view));
          if (rimX > 0.68 && card.radial > 0.42 && facing < 0.36 && widthRatio < 0.24) narrowRimCards += 1;
        }
        maxNarrowOuterFraction = Math.max(maxNarrowOuterFraction, narrowOuterCards / Math.max(1, outerCards));
      }
      expect(maxNarrowOuterFraction, `${archetype} narrow outer-card fraction`).toBeLessThanOrEqual(0.15);
      expect(narrowRimCards, `${archetype} narrow silhouette cards`).toBe(0);
      expect(geometryTriangles(geometry)).toBe(120);
      geometry.dispose();
    }
  });

  it("projects as clustered crown volume instead of sparse skeletal fragments", () => {
    const texture = createLeafClusterTexture();
    const minimumCoverage = { spreading: 0.54, rounded: 0.58, upright: 0.34 } as const;
    const maximumSparseRows = { spreading: 0.13, rounded: 0.12, upright: 0.25 } as const;
    for (const archetype of CANOPY_ARCHETYPE_IDS) {
      const geometry = buildCanopyGeometry(archetype, "high");
      for (const yawDegrees of [0, 35, 90]) {
        const projection = projectedCanopyCoverage(geometry, texture, yawDegrees);
        expect(projection.coverage, `${archetype} yaw ${yawDegrees} coverage`).toBeGreaterThan(minimumCoverage[archetype]);
        expect(projection.emptyRowFraction, `${archetype} yaw ${yawDegrees} sparse rows`).toBeLessThan(maximumSparseRows[archetype]);
      }
      geometry.dispose();
    }
    texture.dispose();
  });

  it("installs quality-gated wind, flutter, interleaved LOD, and close dissolve on the leaf material", () => {
    const world = treeTestWorld(1);
    const vegetation = buildVegetation(world);
    const mesh = instancedMeshes(vegetation.group, "tree-canopies-")[0]!;
    const material = mesh.material as THREE.MeshLambertMaterial;
    expect(material.map).toBeTruthy();
    expect(material.alphaTest).toBeCloseTo(0.24, 5);
    expect(material.alphaToCoverage).toBe(true);
    // Outward card winding plus the closed shell make hardware front-face
    // culling a semantic ownership rule, not a visibility shortcut: far-side
    // shell/card fragments are never authored exterior surface.
    expect(material.side).toBe(THREE.FrontSide);

    const shader = {
      uniforms: {} as Record<string, unknown>,
      vertexShader: "#define LAMBERT\n#include <defaultnormal_vertex>\n#include <project_vertex>\n#include <begin_vertex>",
      fragmentShader: "#define LAMBERT\n#include <lights_lambert_pars_fragment>\n#include <map_fragment>\n#include <color_fragment>\n#include <alphatest_fragment>\n#include <fog_fragment>",
    };
    (material.onBeforeCompile as unknown as (target: typeof shader, renderer: null) => void)(shader, null);
    expect(shader.uniforms.uvaVegetationTime).toBe(LEAF_CANOPY_UNIFORMS.time);
    expect(shader.uniforms.uvaWindStrength).toBe(LEAF_CANOPY_UNIFORMS.windStrength);
    expect(shader.vertexShader).toContain("uvaScallop");
    expect(shader.vertexShader).toContain("uvaGustWave");
    expect(shader.vertexShader).toContain("uvaFlutterWeight");
    expect(shader.fragmentShader).toContain("uvaLodDensity");
    expect(shader.fragmentShader).toContain("if (vUvaLeaf.x >= 0.0)");
    expect(shader.fragmentShader).toContain("uvaCloseFade");
    expect(shader.fragmentShader).toContain("uvaEdgeVisibility");
    expect(shader.fragmentShader).toContain("uvaLeafFacing");
    expect(shader.fragmentShader).toContain("vUvaLeafNormal");
    expect(shader.fragmentShader).toContain("uvaLeafTileCount");
    expect(shader.fragmentShader).toContain("uvaShellMass && !gl_FrontFacing");
    expect(shader.fragmentShader.indexOf("uvaShellMass && !gl_FrontFacing")).toBeLessThan(shader.fragmentShader.indexOf("texture2D"));
    expect(shader.fragmentShader).toContain("uvaShellGrain");
    expect(shader.fragmentShader).not.toContain("uvaShellPhoto");
    expect(shader.fragmentShader).toContain("uvaDetailCut");
    expect(shader.fragmentShader).toContain("uvaDetailAlphaWeight = 0.84 + uvaEdgeFeather * 0.12");
    expect(shader.fragmentShader).toContain("uvaOuterLeaf * 0.42");
    expect(shader.fragmentShader).toContain("uvaCloseAlpha");
    expect(shader.fragmentShader).toContain("uvaEdgeAlpha");
    expect(shader.fragmentShader.indexOf("uvaCloseAlpha")).toBeLessThan(shader.fragmentShader.indexOf("#include <alphatest_fragment>"));
    expect(shader.fragmentShader).toContain("#define UVA_CANOPY_BOUNCE 1");
    expect(shader.fragmentShader).toContain("fract(abs(vUvaLeaf.x) * 17.17 + 0.373)");
    expect(shader.fragmentShader).not.toContain("sin(dot(gl_FragCoord");
    expect(shader.fragmentShader).toContain("discard");

    const closeFadeIndex = shader.fragmentShader.indexOf("uvaCloseFade");
    const closeFadeBlock = shader.fragmentShader.slice(closeFadeIndex, closeFadeIndex + 520);
    expect(shader.fragmentShader).toContain("vUvaLeafCenter");
    expect(closeFadeBlock).not.toContain("gl_FragCoord");
    expect(closeFadeBlock).not.toContain("uvaLeafDither");
    expect(closeFadeBlock).not.toContain("uvaCloseDither");

    vegetation.updateTime(12.5);
    expect(LEAF_CANOPY_UNIFORMS.time.value).toBe(12.5);
    const medium = leafCanopyQualitySettings("medium", 320);
    const high = leafCanopyQualitySettings("high", 380);
    expect(medium.flutterStrength).toBeLessThan(1);
    expect(medium.thinStart).toBeLessThan(320);
    expect(medium.thinEnd).toBeGreaterThan(320);
    expect(high.thinStart).toBeGreaterThan(280);
    expect(high.thinEnd).toBeGreaterThan(420);
    expect(leafCanopyQualitySettings("low", 250).windStrength).toBe(0);
    vegetation.dispose();

    const renderer = createWorldRenderer(treeTestWorld(1), { shadows: false });
    renderer.update(4.25, "high", "summer");
    expect(LEAF_CANOPY_UNIFORMS.time.value).toBe(4.25);
    renderer.dispose();
  });

  it("uses one stable leaf-card depth path with camera-consistent edge and fade discards", () => {
    const vegetation = buildVegetation(treeTestWorld(1));
    const detailed = instancedMeshes(vegetation.group, "tree-canopies-");
    const far = instancedMeshes(vegetation.group, "tree-far-canopies-");
    expect(detailed.length).toBeGreaterThan(0);
    expect(far.length).toBeGreaterThan(0);
    expect(far.every((mesh) => mesh.customDepthMaterial === detailed[0]!.customDepthMaterial)).toBe(true);

    const depthMaterials = new Set(detailed.map((mesh) => mesh.customDepthMaterial));
    expect(depthMaterials.size).toBe(1);
    const depthMaterial = detailed[0]!.customDepthMaterial;
    expect(depthMaterial).toBeInstanceOf(THREE.MeshDepthMaterial);
    for (const mesh of detailed) expect(mesh.customDepthMaterial).toBe(depthMaterial);
    const depth = depthMaterial as THREE.MeshDepthMaterial;
    const color = detailed[0]!.material as THREE.MeshLambertMaterial;
    expect(depth.map).toBe(color.map);
    expect(depth.alphaTest).toBeCloseTo(color.alphaTest, 5);
    expect(depth.side).toBe(THREE.FrontSide);
    expect(depth.customProgramCacheKey()).toContain("leaf-canopy-depth-v6");

    const shader = {
      uniforms: {} as Record<string, unknown>,
      vertexShader: "#include <common>\n#include <uv_vertex>\n#include <begin_vertex>\n#include <project_vertex>",
      fragmentShader: "#include <common>\n#include <map_fragment>\n#include <alphamap_fragment>\n#include <alphatest_fragment>\n#include <alphahash_fragment>",
    };
    (depth.onBeforeCompile as unknown as (target: typeof shader, renderer: null) => void)(shader, null);
    expect(shader.uniforms.uvaLeafThinStart).toBe(LEAF_CANOPY_UNIFORMS.thinStart);
    expect(shader.uniforms.uvaLeafThinEnd).toBe(LEAF_CANOPY_UNIFORMS.thinEnd);
    expect(shader.uniforms.uvaLeafCloseStart).toBe(LEAF_CANOPY_UNIFORMS.closeStart);
    expect(shader.uniforms.uvaLeafCloseEnd).toBe(LEAF_CANOPY_UNIFORMS.closeEnd);
    expect(shader.uniforms.uvaLeafViewPosition).toBe(LEAF_CANOPY_UNIFORMS.viewPosition);
    expect(shader.fragmentShader).toContain("uvaLeafAlpha = uvaPhotoLeaf.a");
    expect(shader.fragmentShader).toContain("diffuseColor.a = uvaLeafAlpha");
    expect(shader.fragmentShader.indexOf("uvaLeafAlpha = uvaPhotoLeaf.a")).toBeLessThan(shader.fragmentShader.indexOf("diffuseColor.a = uvaLeafAlpha"));
    expect(shader.fragmentShader.indexOf("diffuseColor.a = uvaLeafAlpha")).toBeGreaterThan(shader.fragmentShader.indexOf("#include <alphamap_fragment>"));
    expect(shader.fragmentShader.indexOf("diffuseColor.a = uvaLeafAlpha")).toBeLessThan(shader.fragmentShader.indexOf("#include <alphatest_fragment>"));

    expect(shader.vertexShader).toContain("attribute vec3 aLeafNormal");
    expect(shader.vertexShader).toContain("uvaScallop");
    expect(shader.vertexShader).toContain("mat3(modelMatrix) * uvaLeafNormal");
    expect(shader.vertexShader).not.toContain("uvaGustWave");
    expect(shader.vertexShader).not.toContain("uvaFlutterWeight");

    expect(shader.fragmentShader).toContain("uvaLodDensity");
    expect(shader.fragmentShader).toContain("if (vUvaLeaf.x >= 0.0)");
    expect(shader.fragmentShader).toContain("uvaCloseFade");
    expect(shader.fragmentShader).toContain("uvaEdgeVisibility");
    expect(shader.fragmentShader).toContain("uvaLeafFacing");
    expect(shader.fragmentShader).toContain("vUvaLeafNormal");
    expect(shader.fragmentShader).toContain("uvaLeafViewPosition");
    expect(shader.fragmentShader).toContain("fract(vUvaLeaf.x * 17.17 + 0.373)");
    expect(shader.fragmentShader).toContain("discard");
    expect(shader.fragmentShader).not.toContain("sin(dot(gl_FragCoord");
    expect(shader.fragmentShader.indexOf("uvaEdgeVisibility")).toBeLessThan(shader.fragmentShader.indexOf("#include <alphatest_fragment>"));

    const camera = new THREE.PerspectiveCamera();
    camera.position.set(12.5, 4.25, -8.75);
    camera.updateMatrixWorld(true);
    LEAF_CANOPY_UNIFORMS.viewPosition.value.set(0, 0, 0);
    syncLeafCanopyShadowView(camera);
    expect(LEAF_CANOPY_UNIFORMS.viewPosition.value.x).toBeCloseTo(12.5, 5);
    expect(LEAF_CANOPY_UNIFORMS.viewPosition.value.y).toBeCloseTo(4.25, 5);
    expect(LEAF_CANOPY_UNIFORMS.viewPosition.value.z).toBeCloseTo(-8.75, 5);

    LEAF_CANOPY_UNIFORMS.viewPosition.value.set(0, 0, 0);
    camera.position.set(-3.5, 2.5, 9.25);
    camera.updateMatrixWorld(true);
    (detailed[0]!.onBeforeShadow as unknown as (...args: unknown[]) => void)(null, detailed[0], camera);
    expect(LEAF_CANOPY_UNIFORMS.viewPosition.value.x).toBeCloseTo(-3.5, 5);
    expect(LEAF_CANOPY_UNIFORMS.viewPosition.value.y).toBeCloseTo(2.5, 5);
    expect(LEAF_CANOPY_UNIFORMS.viewPosition.value.z).toBeCloseTo(9.25, 5);
    vegetation.dispose();
  });

  it("builds clear tapered trunks connected to high scaffold limbs without screen-space dither", () => {
    const vegetation = buildVegetation(treeTestWorld(1));
    const trunk = instancedMeshes(vegetation.group, "tree-trunks-")[0]!;
    const branches = instancedMeshes(vegetation.group, "tree-branch-scaffolds-")[0]!;
    expect(geometryTriangles(trunk.geometry)).toBe(16);
    expect(geometryTriangles(branches.geometry)).toBe(18);
    const positions = trunk.geometry.getAttribute("position") as THREE.BufferAttribute;
    let bottomRadius = 0;
    let topRadius = 0;
    for (let i = 0; i < positions.count; i += 1) {
      const x = positions.getX(i);
      const y = positions.getY(i);
      const z = positions.getZ(i);
      const horizontalRadius = Math.hypot(x, z);
      if (y < 0.05) bottomRadius = Math.max(bottomRadius, horizontalRadius);
      if (y > 2.2) topRadius = Math.max(topRadius, horizontalRadius);
    }
    expect(bottomRadius).toBeGreaterThan(0.3);
    expect(topRadius).toBeGreaterThan(0.13);
    expect(topRadius / bottomRadius).toBeLessThan(0.58);
    const colors = trunk.geometry.getAttribute("color") as THREE.BufferAttribute;
    expect(colors.count).toBe(positions.count);
    let lowerTone = 0;
    let lowerCount = 0;
    let upperTone = 0;
    let upperCount = 0;
    for (let i = 0; i < positions.count; i += 1) {
      const tone = (colors.getX(i) + colors.getY(i) + colors.getZ(i)) / 3;
      if (positions.getY(i) < 0.8) {
        lowerTone += tone;
        lowerCount += 1;
      } else if (positions.getY(i) > 1.9) {
        upperTone += tone;
        upperCount += 1;
      }
    }
    expect(upperTone / upperCount).toBeGreaterThan(lowerTone / lowerCount);

    const branchPositions = branches.geometry.getAttribute("position") as THREE.BufferAttribute;
    const branchColors = branches.geometry.getAttribute("color") as THREE.BufferAttribute;
    expect(branchColors.count).toBe(branchPositions.count);
    let minBranchY = Infinity;
    let maxBranchY = -Infinity;
    let maxBranchRadius = 0;
    let crownwardVertices = 0;
    for (let i = 0; i < branchPositions.count; i += 1) {
      const x = branchPositions.getX(i);
      const y = branchPositions.getY(i);
      const z = branchPositions.getZ(i);
      minBranchY = Math.min(minBranchY, y);
      maxBranchY = Math.max(maxBranchY, y);
      maxBranchRadius = Math.max(maxBranchRadius, Math.hypot(x, z));
      if (y > 3.15 && Math.hypot(x, z) > 0.55) crownwardVertices += 1;
    }
    expect(minBranchY).toBeLessThan(2.3);
    expect(maxBranchY).toBeGreaterThan(4.3);
    expect(maxBranchRadius).toBeGreaterThan(1.2);
    expect(crownwardVertices).toBeGreaterThanOrEqual(4);

    const material = trunk.material as THREE.MeshLambertMaterial;
    expect(material.vertexColors).toBe(true);
    const shader = {
      uniforms: {} as Record<string, unknown>,
      vertexShader: "#define LAMBERT\n#include <defaultnormal_vertex>\n#include <project_vertex>",
      fragmentShader: "#define LAMBERT\n#include <lights_lambert_pars_fragment>\n#include <color_fragment>\n#include <fog_fragment>",
    };
    (material.onBeforeCompile as unknown as (target: typeof shader, renderer: null) => void)(shader, null);
    expect(material.transparent).toBe(true);
    expect(material.depthWrite).toBe(false);
    expect(shader.fragmentShader).toContain("uvaBarkLongWave");
    expect(shader.fragmentShader).toContain("uvaBarkDetailWeight");
    expect(shader.vertexShader).toContain("vUvaWoodLocal");
    expect(shader.fragmentShader).toContain("uvaTrunkFade");
    expect(shader.fragmentShader).toContain(`${TRUNK_CLOSE_FADE_START_METERS.toFixed(2)}, ${TRUNK_CLOSE_FADE_END_METERS.toFixed(2)}`);
    expect(shader.fragmentShader).toContain("diffuseColor.a *= uvaTrunkFade");
    expect(shader.fragmentShader).not.toContain("uvaTrunkDither");
    expect(shader.fragmentShader).not.toContain("gl_FragCoord");
    expect(shader.fragmentShader).not.toContain("discard");
    vegetation.dispose();
  });


  it("keeps persistent LOD structure on evenly distributed outer crown volume", () => {
    for (const archetype of CANOPY_ARCHETYPE_IDS) {
      const geometry = buildCanopyGeometry(archetype, "high");
      const leafMeta = geometry.getAttribute("aLeaf") as THREE.BufferAttribute;
      const leafCenters = geometry.getAttribute("aLeafCenter") as THREE.BufferAttribute;
      const crownRadius = CANOPY_ARCHETYPES[archetype].referenceCrownRadiusMeters;
      const edgeCards: Array<{ angle: number; y: number; radial: number }> = [];
      const ranks: number[] = [];
      for (let card = 0; card < canopyLeafCardCount("high"); card += 1) {
        const vertex = leafCardVertexIndex("high", card);
        const x = leafCenters.getX(vertex);
        const y = leafCenters.getY(vertex);
        const z = leafCenters.getZ(vertex);
        expect(leafMeta.getX(vertex)).toBeGreaterThanOrEqual(0);
        ranks.push(leafMeta.getW(vertex));
        edgeCards.push({ angle: Math.atan2(z, x), y, radial: Math.hypot(x, z) / crownRadius });
      }
      // Interior volume belongs to the persistent shell, while LOD thinning is
      // restricted to complete edge/cavity cards. Those cards must still cover
      // most azimuths so thinning cannot expose a one-sided crown curtain.
      expect(edgeCards.length).toBeGreaterThanOrEqual(30);
      // The pre-shell contract treated lateral radius as the only evidence of
      // outer-crown persistence. In the shell architecture, top/underside rim
      // cards legitimately have lower lateral radius while still owning the
      // silhouette, so require a majority of lateral rim coverage plus explicit
      // interior cavities instead of the obsolete three-quarter radial quota.
      expect(edgeCards.filter((card) => card.radial > 0.42).length / edgeCards.length).toBeGreaterThanOrEqual(0.55);
      expect(edgeCards.filter((_, card) => canopyCardIsCavity(card)).length).toBeGreaterThanOrEqual(4);
      const octants = new Set(edgeCards.map((card) => Math.floor(((card.angle + Math.PI) / (Math.PI * 2)) * 8)));
      expect(octants.size, `${archetype} persistent edge-card azimuth spread`).toBeGreaterThanOrEqual(5);
      expect(Math.max(...edgeCards.map((card) => card.y)) - Math.min(...edgeCards.map((card) => card.y))).toBeGreaterThan(0.6);
      expect(Math.min(...ranks)).toBe(0);
      expect(Math.max(...ranks)).toBeGreaterThan(0.9);
      geometry.dispose();
    }
  });

  it("uses a cost-neutral clustered leaf impostor instead of a faceted far blob", () => {
    const geometry = buildFarCanopyGeometry();
    const positions = geometry.getAttribute("position") as THREE.BufferAttribute;
    const leafMeta = geometry.getAttribute("aLeaf") as THREE.BufferAttribute;
    expect(geometryTriangles(geometry)).toBe(12);
    expect((geometry.getAttribute("uv") as THREE.BufferAttribute).count).toBe(positions.count);
    expect((geometry.getAttribute("aLeafCenter") as THREE.BufferAttribute).count).toBe(positions.count);
    expect((geometry.getAttribute("aLeafNormal") as THREE.BufferAttribute).count).toBe(positions.count);
    expect(leafMeta.count).toBe(positions.count);
    for (let i = 0; i < leafMeta.count; i += 1) {
      expect(leafMeta.getX(i)).toBeLessThan(-0.5);
      expect(leafMeta.getW(i)).toBe(0);
    }
    geometry.computeBoundingBox();
    const box = geometry.boundingBox!;
    const horizontalRadius = Math.max(-box.min.x, box.max.x, -box.min.z, box.max.z);
    expect(horizontalRadius).toBeCloseTo(1.6, 4);
    expect(box.max.y - box.min.y).toBeGreaterThan(1.5);

    const vegetation = buildVegetation(treeTestWorld(1));
    const detailed = instancedMeshes(vegetation.group, "tree-canopies-");
    const far = instancedMeshes(vegetation.group, "tree-far-canopies-");
    expect(far[0]!.material).toBe(detailed[0]!.material);
    expect(far[0]!.customDepthMaterial).toBe(detailed[0]!.customDepthMaterial);
    vegetation.dispose();
    geometry.dispose();
  });

  it("keeps the detailed-to-far handoff single-layered and dimensionally coherent", () => {
    const world = treeTestWorld(1);
    const tree = world.points[0]!;
    const vegetation = buildVegetation(world);
    const detailed = instancedMeshes(vegetation.group, "tree-canopies-");
    const far = instancedMeshes(vegetation.group, "tree-far-canopies-");
    expect(detailed.some((mesh) => mesh.visible)).toBe(true);
    expect(far.every((mesh) => !mesh.visible)).toBe(true);

    vegetation.updateView(tree.position[0] + 500, tree.position[1]);
    expect(detailed.some((mesh) => mesh.visible)).toBe(true);
    expect(far.every((mesh) => !mesh.visible)).toBe(true);

    vegetation.updateView(tree.position[0] + 720, tree.position[1]);
    expect(detailed.every((mesh) => !mesh.visible)).toBe(true);
    expect(far.some((mesh) => mesh.visible)).toBe(true);
    vegetation.dispose();
  });

  it("uses hue-preserving canopy light without a brown emissive floor", () => {
    const vegetation = buildVegetation(treeTestWorld(1));
    const mesh = instancedMeshes(vegetation.group, "tree-canopies-")[0]!;
    const material = mesh.material as THREE.MeshLambertMaterial;
    expect(material.emissive.getHex()).toBe(0);
    expect(material.emissiveIntensity).toBe(0);
    const shader = {
      uniforms: {} as Record<string, unknown>,
      vertexShader: "#define LAMBERT\n#include <defaultnormal_vertex>\n#include <project_vertex>\n#include <begin_vertex>",
      fragmentShader: "#define LAMBERT\n#include <lights_lambert_pars_fragment>\n#include <color_fragment>\n#include <alphatest_fragment>\nvec3 outgoingLight = uvaStylized + totalEmissiveRadiance;\n#include <fog_fragment>",
    };
    (material.onBeforeCompile as unknown as (target: typeof shader, renderer: null) => void)(shader, null);
    expect(shader.fragmentShader).toContain("uvaCanopyHueLight");
    expect(shader.fragmentShader).toContain("mix(uvaStylized, uvaCanopyHueLight, 0.68)");
    expect(shader.fragmentShader).toContain("uvaCanopyUpFill");
    expect(shader.fragmentShader).toContain("uvaCanopySunEdge");
    expect(shader.fragmentShader).toContain("uvaCanopyGrazingEdge");
    expect(shader.fragmentShader).toContain("uvaLotlWashAmount * (0.24 + uvaCanopyUpFill");
    expect(shader.fragmentShader).not.toContain("vec3 outgoingLight = uvaStylized + totalEmissiveRadiance;");
    expect(material.customProgramCacheKey()).toContain("leaf-canopy-instanced-v9");
    vegetation.dispose();
  });

  it("consolidates sparse mixed canopy cells without losing exact archetype vertex data", () => {
    const vegetation = buildVegetation(productionWorld, undefined, { measuredCanopyPilot: true });
    const detailed = instancedMeshes(vegetation.group, "tree-canopies-").filter((mesh) => mesh.name.startsWith("tree-canopies-1,1-"));
    const trunks = instancedMeshes(vegetation.group, "tree-trunks-").find((mesh) => mesh.name === "tree-trunks-1,1");
    expect(trunks).toBeTruthy();
    expect(detailed).toHaveLength(3);
    const active = detailed.filter((mesh) => mesh.count > 0);
    expect(active).toHaveLength(1);
    expect(detailed.reduce((sum, mesh) => sum + mesh.count, 0)).toBe(trunks!.count);

    const mesh = active[0]!;
    expect(geometryTriangles(mesh.geometry)).toBe(CANOPY_TRIANGLE_COUNTS.high);
    const shapeCodes = mesh.geometry.getAttribute("aCanopyShape") as THREE.InstancedBufferAttribute;
    const vertexIndexes = mesh.geometry.getAttribute("aCanopyVertexIndex") as THREE.BufferAttribute;
    expect(shapeCodes).toBeTruthy();
    expect(new Set(Array.from(shapeCodes.array.slice(0, mesh.count))).size).toBeGreaterThan(1);
    for (let index = 0; index < vertexIndexes.count; index += 1) expect(vertexIndexes.getX(index)).toBe(index);

    const atlas = LEAF_CANOPY_UNIFORMS.shapeAtlas.value;
    expect(atlas).toBeTruthy();
    expect(atlas!.image.width).toBe(170);
    expect(atlas!.image.height).toBe(36);
    const data = atlas!.image.data as Float32Array;
    const source = buildCanopyGeometry("spreading", "high");
    const positions = source.getAttribute("position") as THREE.BufferAttribute;
    const normals = source.getAttribute("normal") as THREE.BufferAttribute;
    const texel = (row: number, column: number) => (row * atlas!.image.width + column) * 4;
    for (const vertexIndex of [0, 17, 89, 169]) {
      const positionOffset = texel(0, vertexIndex);
      expect(data[positionOffset]).toBeCloseTo(positions.getX(vertexIndex), 6);
      expect(data[positionOffset + 1]).toBeCloseTo(positions.getY(vertexIndex), 6);
      expect(data[positionOffset + 2]).toBeCloseTo(positions.getZ(vertexIndex), 6);
      expect(data[positionOffset + 3]).toBeCloseTo(normals.getX(vertexIndex), 6);
      const normalOffset = texel(1, vertexIndex);
      expect(data[normalOffset]).toBeCloseTo(normals.getY(vertexIndex), 6);
      expect(data[normalOffset + 1]).toBeCloseTo(normals.getZ(vertexIndex), 6);
    }
    source.dispose();
    vegetation.dispose();
  });

  it("keeps quality fallbacks cheap while bounding instanced object and triangle cost", () => {
    const vegetation = buildVegetation(treeTestWorld());
    vegetation.updateView(18, 18);
    const detailed = instancedMeshes(vegetation.group, "tree-canopies-");
    const far = instancedMeshes(vegetation.group, "tree-far-canopies-");
    // One-cell vegetation now carries 3 legacy/LOD families plus exactly 3 winter LOD tier meshes; only one seasonal wood representation is populated.
    expect(instancedMeshes(vegetation.group, "tree-")).toHaveLength(9);
    expect(detailed.some((mesh) => mesh.visible)).toBe(true);
    expect(far.every((mesh) => !mesh.visible)).toBe(true);
    expect(detailed.every((mesh) => geometryTriangles(mesh.geometry) === CANOPY_TRIANGLE_COUNTS.high)).toBe(true);
    const high = visibleTreeCost(vegetation.group);

    vegetation.setQuality("medium");
    expect(canopyGeometryDetailForQuality("medium")).toBe("medium");
    expect(detailed.every((mesh) => geometryTriangles(mesh.geometry) === CANOPY_TRIANGLE_COUNTS.medium)).toBe(true);
    expect(detailed.some((mesh) => mesh.visible)).toBe(true);
    expect(far.every((mesh) => !mesh.visible)).toBe(true);
    const medium = visibleTreeCost(vegetation.group);

    vegetation.setQuality("low");
    expect(detailed.every((mesh) => !mesh.visible)).toBe(true);
    expect(far.some((mesh) => mesh.visible)).toBe(true);
    const low = visibleTreeCost(vegetation.group);
    console.info(`vegetation-leaf-quality-cost ${JSON.stringify({ high, medium, low, treeMeshObjects: instancedMeshes(vegetation.group, "tree-").length })}`);

    expect(high).toEqual({ objects: 4, triangles: 1848 });
    expect(medium).toEqual({ objects: 4, triangles: 814 });
    expect(low).toEqual({ objects: 2, triangles: 224 });
    expect(medium.triangles).toBeLessThan(high.triangles);
    expect(low.triangles).toBeLessThan(medium.triangles);
    expect(low.objects).toBeLessThan(high.objects);
    expect(instancedMeshes(vegetation.group, "tree-")).toHaveLength(9);
    vegetation.dispose();
  });

  it("does not mutate measured positions or clearance when leaf quality changes", () => {
    const axis = lawnAxis(productionWorld);
    expect(axis).toBeTruthy();
    const vegetation = buildVegetation(productionWorld);
    const before = trunkCapacityPositions(vegetation.group);
    expect(before.length).toBeGreaterThan(1000);
    expect(before.some(([x, , z]) => Math.abs(x - -6.6) < 0.02 && Math.abs(z - -63.24) < 0.02)).toBe(true);
    for (const [x, , z] of before) {
      expect(isUpperLawnClearZone(axis, x, z)).toBe(false);
    }

    vegetation.setQuality("medium");
    vegetation.setQuality("low");
    vegetation.setQuality("high");
    expect(trunkCapacityPositions(vegetation.group)).toEqual(before);
    vegetation.dispose();

    const pilot = buildVegetation(productionWorld, undefined, { measuredCanopyPilot: true });
    const pilotPositions = trunkCapacityPositions(pilot.group);
    for (const entry of MEASURED_CANOPY_PILOT_EVIDENCE) {
      expect(
        pilotPositions.some(([x, , z]) => Math.abs(x - entry.position[0]) < 0.0001 && Math.abs(z - entry.position[1]) < 0.0001),
      ).toBe(true);
      expect(isUpperLawnClearZone(axis, entry.position[0], entry.position[1])).toBe(false);
    }
    pilot.dispose();
  });
});
