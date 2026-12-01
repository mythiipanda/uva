import * as THREE from "three";
import { WATER } from "../materials/palette";

export interface WorldMaterials {
  solid: THREE.MeshLambertMaterial;
  water: THREE.MeshLambertMaterial;
  window: THREE.MeshLambertMaterial;
  glow: THREE.MeshBasicMaterial;
  accent: THREE.MeshLambertMaterial;
  all: THREE.Material[];
  dispose(): void;
}

export function createWorldMaterials(): WorldMaterials {
  const solid = new THREE.MeshLambertMaterial({ vertexColors: true });
  const water = new THREE.MeshLambertMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.82,
  });
  water.color.setHex(WATER);
  const window = new THREE.MeshLambertMaterial({
    vertexColors: true,
    emissive: new THREE.Color(0xffb44d),
    emissiveIntensity: 0,
  });
  const glow = new THREE.MeshBasicMaterial({ color: 0xffd9a0 });
  const accent = new THREE.MeshLambertMaterial({ vertexColors: true });
  const all: THREE.Material[] = [solid, water, window, glow, accent];
  return {
    solid,
    water,
    window,
    glow,
    accent,
    all,
    dispose() {
      for (const material of all) material.dispose();
    },
  };
}
