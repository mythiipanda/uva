import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { createAvatar } from "../src/game/player/Avatar";
import type { PlayerTransform } from "../src/types/game";

function triangleCount(geometry: THREE.BufferGeometry): number {
  return Math.round((geometry.index ? geometry.index.count : geometry.attributes.position!.count) / 3);
}

function transformFor(animation: PlayerTransform["animation"], z = 0): PlayerTransform {
  return { x: 0, y: 0, z, yaw: 0, pitch: 0, movementMode: "grounded", animation };
}

describe("first-person local avatar visibility", () => {
  it("hides the whole local body in first person and restores it for third person", () => {
    const avatar = createAvatar();
    expect(avatar.group.visible).toBe(true);

    avatar.setFirstPerson(true);
    expect(avatar.group.visible).toBe(false);

    avatar.setFirstPerson(false);
    expect(avatar.group.visible).toBe(true);
    avatar.dispose();
  });

  it("keeps proof hiding independent from first-person visibility", () => {
    const avatar = createAvatar();
    avatar.setProofHidden(true);
    expect(avatar.group.visible).toBe(false);

    avatar.setFirstPerson(false);
    expect(avatar.group.visible).toBe(false);

    avatar.setProofHidden(false);
    expect(avatar.group.visible).toBe(true);

    avatar.setFirstPerson(true);
    avatar.setProofHidden(true);
    avatar.setProofHidden(false);
    expect(avatar.group.visible).toBe(false);
    avatar.dispose();
  });
});

describe("avatar human form reconstruction", () => {
  it("keeps the articulated joint hierarchy while replacing box body geometry", () => {
    const avatar = createAvatar();
    const required = [
      "uva-avatar/avatar-hips",
      "uva-avatar/avatar-hips/avatar-leg-left-joint",
      "uva-avatar/avatar-hips/avatar-leg-right-joint",
      "uva-avatar/avatar-hips/avatar-torso-joint",
      "uva-avatar/avatar-hips/avatar-torso-joint/avatar-arm-left-joint",
      "uva-avatar/avatar-hips/avatar-torso-joint/avatar-arm-right-joint",
      "uva-avatar/avatar-hips/avatar-torso-joint/avatar-head-joint",
    ];
    const paths: string[] = [];
    avatar.group.traverse((object) => {
      const names = [];
      let cursor: THREE.Object3D | null = object;
      while (cursor) {
        names.unshift(cursor.name);
        if (cursor === avatar.group) break;
        cursor = cursor.parent;
      }
      paths.push(names.join("/"));
    });
    for (const path of required) expect(paths).toContain(path);

    const coreMeshes = [
      "avatar-left-pants-leg",
      "avatar-right-pants-leg",
      "avatar-left-shoe",
      "avatar-right-shoe",
      "avatar-tapered-shirt-torso",
      "avatar-left-shirt-sleeve",
      "avatar-right-shirt-sleeve",
      "avatar-left-forearm-hand",
      "avatar-right-forearm-hand",
      "avatar-ellipsoid-skull",
    ];
    for (const name of coreMeshes) {
      const mesh = avatar.group.getObjectByName(name) as THREE.Mesh | undefined;
      expect(mesh, name).toBeDefined();
      expect(mesh?.geometry.type, name).not.toBe("BoxGeometry");
    }
    avatar.dispose();
  });

  it.each(["none", "cap", "beanie", "cavalier"] as const)("stays inside deterministic resource budgets for %s hats", (hat) => {
    const avatar = createAvatar({
      hat,
      skinTone: "#C68642",
      shirtColor: "#E57200",
      pantsColor: "#232D4B",
      accentColor: "#F7F7F7",
    });
    let meshes = 0;
    let triangles = 0;
    let vertexColorBytes = 0;
    const materials = new Set<THREE.Material>();
    const geometries = new Set<THREE.BufferGeometry>();
    let textures = 0;
    avatar.group.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      meshes += 1;
      triangles += triangleCount(object.geometry);
      if (!geometries.has(object.geometry)) {
        geometries.add(object.geometry);
        const color = object.geometry.attributes.color as THREE.BufferAttribute | undefined;
        expect(color, `${object.name} vertex colors`).toBeDefined();
        vertexColorBytes += color?.array.byteLength ?? 0;
      }
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
        materials.add(material);
        expect(material).toBeInstanceOf(THREE.MeshLambertMaterial);
        expect((material as THREE.MeshLambertMaterial).vertexColors).toBe(true);
        for (const value of Object.values(material)) {
          if (value instanceof THREE.Texture) textures += 1;
        }
      }
    });
    expect(meshes).toBe({ none: 14, cap: 16, beanie: 16, cavalier: 17 }[hat]);
    expect(triangles).toBe({ none: 364, cap: 418, beanie: 416, cavalier: 420 }[hat]);
    expect(geometries.size).toBe({ none: 9, cap: 11, beanie: 11, cavalier: 12 }[hat]);
    expect(materials.size).toBe(5);
    expect(textures).toBe(0);
    expect(vertexColorBytes).toBe({ none: 456, cap: 633, beanie: 621, cavalier: 750 }[hat]);
    avatar.dispose();
  });

  it("grounds the longer legs with a neutral sole clearance in the audited contact band", () => {
    const avatar = createAvatar();
    const hipHeight = 0.86;
    const shoe = avatar.group.getObjectByName("avatar-left-shoe") as THREE.Mesh;
    const pants = avatar.group.getObjectByName("avatar-left-pants-leg") as THREE.Mesh;
    shoe.geometry.computeBoundingBox();
    pants.geometry.computeBoundingBox();
    const soleClearance = hipHeight + shoe.position.y + shoe.geometry.boundingBox!.min.y;
    const hipToVisibleSole = hipHeight - soleClearance;
    expect(soleClearance).toBeGreaterThanOrEqual(0.015);
    expect(soleClearance).toBeLessThanOrEqual(0.035);
    expect(hipToVisibleSole).toBeGreaterThanOrEqual(0.8);
    expect(pants.geometry.boundingBox!.min.y).toBeLessThanOrEqual(-0.73);
    avatar.dispose();
  });

  it("keeps shoe soles above ground through walking and realistic landing recovery", () => {
    const minimumSoleY = (avatar: ReturnType<typeof createAvatar>): number => {
      avatar.group.updateMatrixWorld(true);
      const box = new THREE.Box3();
      let minimum = Infinity;
      for (const side of ["left", "right"] as const) {
        const shoe = avatar.group.getObjectByName(`avatar-${side}-shoe`) as THREE.Mesh;
        box.setFromObject(shoe);
        minimum = Math.min(minimum, box.min.y);
      }
      return minimum;
    };

    const walking = createAvatar();
    let walkingMinimum = Infinity;
    for (let frame = 1; frame <= 240; frame += 1) {
      const z = -frame * 0.045;
      walking.update(1 / 60, transformFor("walk", z), 0, { speed: 2.7, vx: 0, vz: -2.7, grounded: true });
      walkingMinimum = Math.min(walkingMinimum, minimumSoleY(walking));
    }
    expect(walkingMinimum).toBeGreaterThan(0.015);
    walking.dispose();

    const landing = createAvatar();
    let landingMinimum = Infinity;
    for (let frame = 1; frame <= 90; frame += 1) {
      const elapsed = frame / 60;
      landing.update(1 / 60, transformFor("idle"), 0, { speed: 0, grounded: true, landingRecovery: Math.max(0, 0.34 - elapsed) });
      landingMinimum = Math.min(landingMinimum, minimumSoleY(landing));
    }
    expect(landingMinimum).toBeGreaterThan(0);
    landing.dispose();
  });

  it.each(["none", "cap", "beanie", "cavalier"] as const)("keeps one low-cost hair mass visible for %s hats", (hat) => {
    const avatar = createAvatar({ hat });
    const hair = avatar.group.getObjectByName("avatar-hair-cap-back") as THREE.Mesh | undefined;
    expect(hair).toBeDefined();
    expect(triangleCount(hair!.geometry)).toBe(12);
    expect((hair!.material as THREE.MeshLambertMaterial).color.getHexString()).toBe("221a14");
    avatar.dispose();
  });

  it("uses UVA blue fallback accent while preserving explicit accent overrides", () => {
    const fallback = createAvatar({ hat: "cap", shirtColor: "#e57200" });
    const collar = fallback.group.getObjectByName("avatar-accent-collar") as THREE.Mesh;
    const cap = fallback.group.getObjectByName("avatar-cap-dome") as THREE.Mesh;
    expect((collar.material as THREE.MeshLambertMaterial).color.getHexString()).toBe("232d4b");
    expect((cap.material as THREE.MeshLambertMaterial).color.getHexString()).toBe("232d4b");
    fallback.dispose();

    const explicit = createAvatar({ hat: "cap", accentColor: "#444444" });
    const explicitCollar = explicit.group.getObjectByName("avatar-accent-collar") as THREE.Mesh;
    expect((explicitCollar.material as THREE.MeshLambertMaterial).color.getHexString()).toBe("444444");
    explicit.dispose();
  });


  it("uses the existing arm rings as a continuous tapered sleeve, forearm, wrist, and flattened hand", () => {
    const avatar = createAvatar();
    const sleeve = avatar.group.getObjectByName("avatar-left-shirt-sleeve") as THREE.Mesh;
    const hand = avatar.group.getObjectByName("avatar-left-forearm-hand") as THREE.Mesh;
    const ringStats = (geometry: THREE.BufferGeometry) => {
      const positions = geometry.attributes.position!;
      const rows = new Map<string, { count: number; minX: number; maxX: number; minZ: number; maxZ: number }>();
      const ringCount = geometry === sleeve.geometry ? 3 : 4;
      const radial = geometry === sleeve.geometry ? 5 : 4;
      for (let ring = 0; ring < ringCount; ring += 1) {
        let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
        for (let i = 0; i < radial; i += 1) {
          const vertex = ring * radial + i;
          minX = Math.min(minX, positions.getX(vertex));
          maxX = Math.max(maxX, positions.getX(vertex));
          minZ = Math.min(minZ, positions.getZ(vertex));
          maxZ = Math.max(maxZ, positions.getZ(vertex));
        }
        rows.set(String(ring), { count: radial, minX, maxX, minZ, maxZ });
      }
      return [...rows.values()].map((row) => ({ width: row.maxX - row.minX, depth: row.maxZ - row.minZ }));
    };
    const sleeveRings = ringStats(sleeve.geometry);
    const handRings = ringStats(hand.geometry);
    sleeve.geometry.computeBoundingBox();
    hand.geometry.computeBoundingBox();

    // The cuff and upper forearm overlap rather than meeting as two separate
    // tubes, then the forearm narrows into the wrist before the palm widens.
    expect(sleeve.geometry.boundingBox!.min.y).toBeLessThan(hand.geometry.boundingBox!.max.y);
    expect(sleeveRings[2]!.width).toBeLessThan(sleeveRings[0]!.width * 0.78);
    expect(Math.abs(sleeveRings[2]!.width - handRings[0]!.width)).toBeLessThan(0.018);
    expect(handRings[1]!.width).toBeLessThan(handRings[0]!.width * 0.84);
    expect(handRings[2]!.width).toBeGreaterThan(handRings[1]!.width * 1.28);
    expect(handRings[2]!.depth).toBeLessThan(handRings[2]!.width * 0.48);
    expect(handRings[3]!.width).toBeLessThan(handRings[2]!.width * 0.48);
    avatar.dispose();
  });

  it("overlaps and contours the shirt hem over the hip joints without adding pelvis geometry", () => {
    const avatar = createAvatar();
    const torsoJoint = avatar.group.getObjectByName("avatar-torso-joint")!;
    const torso = avatar.group.getObjectByName("avatar-tapered-shirt-torso") as THREE.Mesh;
    const pants = avatar.group.getObjectByName("avatar-left-pants-leg") as THREE.Mesh;
    torso.geometry.computeBoundingBox();
    pants.geometry.computeBoundingBox();
    const torsoHemLowestHipRelative = torsoJoint.position.y + torso.geometry.boundingBox!.min.y;
    expect(torsoHemLowestHipRelative).toBeLessThan(pants.geometry.boundingBox!.max.y);

    const positions = torso.geometry.attributes.position!;
    const hemY = [...Array(6).keys()].map((i) => positions.getY(i));
    expect(Math.max(...hemY) - Math.min(...hemY)).toBeGreaterThan(0.015);
    expect(Math.max(...hemY) - Math.min(...hemY)).toBeLessThan(0.04);
    avatar.dispose();
  });

  it("keeps the hair nape tapered below hats instead of a rectangular helmet shell", () => {
    const avatar = createAvatar({ hat: "cap" });
    const hair = avatar.group.getObjectByName("avatar-hair-cap-back") as THREE.Mesh;
    const positions = hair.geometry.attributes.position!;
    const rowWidth = (row: number) => {
      let minX = Infinity, maxX = -Infinity;
      for (let column = 0; column < 3; column += 1) {
        minX = Math.min(minX, positions.getX(row * 3 + column));
        maxX = Math.max(maxX, positions.getX(row * 3 + column));
      }
      return maxX - minX;
    };
    expect(rowWidth(3)).toBeLessThan(rowWidth(2) * 0.68);
    expect(positions.getY(10)).toBeLessThan(positions.getY(9) - 0.02);
    expect(positions.getY(10)).toBeLessThan(positions.getY(11) - 0.02);
    avatar.dispose();
  });

  it("keeps customization colors on the intended clothing, skin, shoe, and accent owners", () => {
    const avatar = createAvatar({ hat: "cap", skinTone: "#111111", shirtColor: "#222222", pantsColor: "#333333", accentColor: "#444444" });
    const colorOf = (name: string) => {
      const mesh = avatar.group.getObjectByName(name) as THREE.Mesh;
      return (mesh.material as THREE.MeshLambertMaterial).color.getHexString();
    };
    expect(colorOf("avatar-tapered-shirt-torso")).toBe("222222");
    expect(colorOf("avatar-left-pants-leg")).toBe("333333");
    expect(colorOf("avatar-left-forearm-hand")).toBe("111111");
    expect(colorOf("avatar-ellipsoid-skull")).toBe("111111");
    expect(colorOf("avatar-left-shoe")).not.toBe("111111");
    expect(colorOf("avatar-accent-collar")).toBe("444444");
    expect(colorOf("avatar-cap-dome")).toBe("444444");
    avatar.dispose();
  });

  it("keeps every hat variant visually distinguishable with correct color ownership", () => {
    const make = (hat: "none" | "cap" | "beanie" | "cavalier") => createAvatar({
      hat,
      skinTone: "#111111",
      shirtColor: "#222222",
      pantsColor: "#333333",
      accentColor: "#444444",
    });
    const colorOf = (avatar: ReturnType<typeof createAvatar>, name: string) => {
      const mesh = avatar.group.getObjectByName(name) as THREE.Mesh | undefined;
      return mesh ? (mesh.material as THREE.MeshLambertMaterial).color.getHexString() : null;
    };

    const none = make("none");
    expect(none.group.getObjectByName("avatar-cap-dome")).toBeUndefined();
    expect(none.group.getObjectByName("avatar-beanie-crown")).toBeUndefined();
    expect(none.group.getObjectByName("avatar-cavalier-brim")).toBeUndefined();
    none.dispose();

    const cap = make("cap");
    expect(colorOf(cap, "avatar-cap-dome")).toBe("444444");
    expect(colorOf(cap, "avatar-cap-tapered-brim")).toBe("444444");
    cap.dispose();

    const beanie = make("beanie");
    expect(colorOf(beanie, "avatar-beanie-crown")).toBe("333333");
    expect(colorOf(beanie, "avatar-beanie-pom")).toBe("444444");
    beanie.dispose();

    const cavalier = make("cavalier");
    expect(colorOf(cavalier, "avatar-cavalier-brim")).toBe("221a14");
    expect(colorOf(cavalier, "avatar-cavalier-crown")).toBe("221a14");
    expect(colorOf(cavalier, "avatar-cavalier-plume")).toBe("444444");
    cavalier.dispose();
  });

  it("preserves continuous opposing leg/arm articulation through a walking cycle", () => {
    const avatar = createAvatar();
    const legL = avatar.group.getObjectByName("avatar-leg-left-joint")!;
    const legR = avatar.group.getObjectByName("avatar-leg-right-joint")!;
    const armL = avatar.group.getObjectByName("avatar-arm-left-joint")!;
    const armR = avatar.group.getObjectByName("avatar-arm-right-joint")!;
    let previous = { legL: legL.rotation.x, legR: legR.rotation.x, armL: armL.rotation.x, armR: armR.rotation.x };
    let maxStep = 0;
    let sawOpposingLegs = false;
    let sawSwing = 0;
    for (let frame = 1; frame <= 180; frame += 1) {
      const z = -frame * 0.045;
      avatar.update(1 / 60, transformFor("walk", z), 0, { speed: 2.7, vx: 0, vz: -2.7, grounded: true });
      const row = { legL: legL.rotation.x, legR: legR.rotation.x, armL: armL.rotation.x, armR: armR.rotation.x };
      maxStep = Math.max(
        maxStep,
        Math.abs(row.legL - previous.legL),
        Math.abs(row.legR - previous.legR),
        Math.abs(row.armL - previous.armL),
        Math.abs(row.armR - previous.armR),
      );
      sawOpposingLegs ||= row.legL * row.legR < -0.002;
      sawSwing = Math.max(sawSwing, Math.abs(row.legL), Math.abs(row.legR), Math.abs(row.armL), Math.abs(row.armR));
      previous = row;
    }
    expect(sawSwing).toBeGreaterThan(0.08);
    expect(sawOpposingLegs).toBe(true);
    expect(maxStep).toBeLessThan(0.12);
    avatar.dispose();
  });

  it("disposes every owned geometry and material exactly once", () => {
    const avatar = createAvatar({ hat: "cavalier" });
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    avatar.group.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      geometries.add(object.geometry);
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) materials.add(material);
    });
    let geometryDisposes = 0;
    let materialDisposes = 0;
    for (const geometry of geometries) geometry.addEventListener("dispose", () => { geometryDisposes += 1; });
    for (const material of materials) material.addEventListener("dispose", () => { materialDisposes += 1; });
    avatar.dispose();
    expect(geometryDisposes).toBe(geometries.size);
    expect(materialDisposes).toBe(materials.size);
  });
});
