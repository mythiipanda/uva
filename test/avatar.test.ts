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
    const materials = new Set<THREE.Material>();
    let textures = 0;
    avatar.group.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      meshes += 1;
      triangles += triangleCount(object.geometry);
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
        materials.add(material);
        for (const value of Object.values(material)) {
          if (value instanceof THREE.Texture) textures += 1;
        }
      }
    });
    expect(meshes).toBeLessThanOrEqual(16);
    expect(triangles).toBeLessThanOrEqual(420);
    expect(materials.size).toBeLessThanOrEqual(5);
    expect(textures).toBe(0);
    avatar.dispose();
  });

  it("keeps customization colors on the intended clothing, skin, shoe, and accent owners", () => {
    const avatar = createAvatar({ hat: "cap", skinTone: "#111111", shirtColor: "#222222", pantsColor: "#333333", accentColor: "#444444" });
    const colorOf = (name: string) => {
      const mesh = avatar.group.getObjectByName(name) as THREE.Mesh;
      return (mesh.material as THREE.MeshStandardMaterial).color.getHexString();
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
      return mesh ? (mesh.material as THREE.MeshStandardMaterial).color.getHexString() : null;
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
