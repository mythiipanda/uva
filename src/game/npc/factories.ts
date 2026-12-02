import * as THREE from "three";
import type { NpcState } from "./types";

const UVA_ORANGE = 0xe57200;
const UVA_BLUE = 0x232d4b;
const HOKIE_MAROON = 0x861f41;
const HOKIE_ORANGE = 0xe87722;

const STUDENT_COLORS = [0x4f7fb0, 0xb0563f, 0x6b9e5a, 0x8a7fb8, 0xc9a24b, 0x7a8b99];

function colorForId(id: string): number {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return STUDENT_COLORS[hash % STUDENT_COLORS.length] ?? UVA_BLUE;
}

function body(color: number): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.28, 0.75, 4, 10),
    new THREE.MeshStandardMaterial({ color, roughness: 0.8 }),
  );
  mesh.position.y = 0.8;
  mesh.castShadow = true;
  return mesh;
}

function head(color: number): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.22, 12, 10),
    new THREE.MeshStandardMaterial({ color, roughness: 0.7 }),
  );
  mesh.position.y = 1.62;
  mesh.castShadow = true;
  return mesh;
}

/** Low-poly stand-in for an NPC; kind picks the silhouette and palette. */
export function createNpcObject(npc: NpcState): THREE.Group {
  const group = new THREE.Group();
  group.name = npc.id;

  if (npc.kind === "shuttle") {
    const bus = new THREE.Mesh(
      new THREE.BoxGeometry(2.2, 2.2, 6),
      new THREE.MeshStandardMaterial({ color: UVA_ORANGE, roughness: 0.6 }),
    );
    bus.position.y = 1.4;
    bus.castShadow = true;
    group.add(bus);
    const stripe = new THREE.Mesh(
      new THREE.BoxGeometry(2.24, 0.35, 6.02),
      new THREE.MeshStandardMaterial({ color: UVA_BLUE, roughness: 0.6 }),
    );
    stripe.position.y = 1.6;
    group.add(stripe);
    return group;
  }

  if (npc.kind === "mascot") {
    group.add(body(HOKIE_MAROON));
    group.add(head(HOKIE_MAROON));
    const beak = new THREE.Mesh(
      new THREE.ConeGeometry(0.12, 0.3, 8),
      new THREE.MeshStandardMaterial({ color: HOKIE_ORANGE, roughness: 0.6 }),
    );
    beak.position.set(0, 1.62, 0.28);
    beak.rotation.x = Math.PI / 2;
    group.add(beak);
    return group;
  }

  if (npc.kind === "heckler") {
    group.add(body(HOKIE_MAROON));
    group.add(head(HOKIE_MAROON));
    const finger = new THREE.Mesh(
      new THREE.BoxGeometry(0.16, 0.55, 0.1),
      new THREE.MeshStandardMaterial({ color: HOKIE_ORANGE, roughness: 0.6 }),
    );
    finger.position.set(0.36, 1.3, 0);
    finger.rotation.z = -0.25;
    group.add(finger);
    const cap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.25, 0.25, 0.12, 12),
      new THREE.MeshStandardMaterial({ color: HOKIE_ORANGE, roughness: 0.7 }),
    );
    cap.position.y = 1.82;
    group.add(cap);
    return group;
  }

  group.add(body(colorForId(npc.id)));
  group.add(head(0xd9b48a));
  return group;
}

export function createDiscObject(): THREE.Mesh {
  const disc = new THREE.Mesh(
    new THREE.CylinderGeometry(0.22, 0.22, 0.05, 12),
    new THREE.MeshStandardMaterial({ color: 0xf4efe1, roughness: 0.4 }),
  );
  disc.castShadow = true;
  return disc;
}

/** Copy simulation state into the mesh each frame. */
export function syncNpcObject(group: THREE.Group, npc: NpcState, elapsedSeconds: number, groundY = 0): void {
  group.position.set(npc.x, groundY, npc.z);
  group.rotation.y = npc.heading;
  if (
    npc.kind === "walker" ||
    npc.kind === "mascot" ||
    npc.kind === "jogger" ||
    npc.kind === "heckler"
  ) {
    group.position.y = groundY + Math.abs(Math.sin(npc.phase * 2 + elapsedSeconds)) * 0.06;
  }
  if (npc.activity === "sitting") {
    group.scale.y = 0.72;
  } else if (npc.activity === "tagged") {
    group.rotation.z = 0.55;
  } else if (npc.activity === "surrendering") {
    // Dramatic comic surrender: a fast spin with a wobble, no harm done.
    group.rotation.y = npc.heading + npc.phase;
    group.rotation.z = Math.sin(npc.phase * 1.5) * 0.18;
  } else {
    group.scale.y = 1;
    group.rotation.z = 0;
  }
}
