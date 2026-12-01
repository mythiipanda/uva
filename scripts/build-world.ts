import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Vec2, WorldSnapshot } from "../src/types/world";
import { emptyWorldSnapshot, validateWorldSnapshot } from "./lib/world-schema";

function rect(cx: number, cz: number, width: number, depth: number): Vec2[] {
  const x = width / 2;
  const z = depth / 2;
  return [
    [cx - x, cz - z],
    [cx + x, cz - z],
    [cx + x, cz + z],
    [cx - x, cz + z],
  ];
}

function buildPlaceholderWorld(): WorldSnapshot {
  const world = emptyWorldSnapshot();
  world.names = [
    "Rotunda",
    "The Lawn",
    "Old Cabell Hall",
    "Shannon Library",
    "Memorial to Enslaved Laborers",
    "Beta Bridge",
    "Scott Stadium",
    "John Paul Jones Arena",
  ];
  const nameIndex = new Map(world.names.map((name, index) => [name, index]));
  const named = (name: string): { nameIndex?: number } => {
    const index = nameIndex.get(name);
    return index === undefined ? {} : { nameIndex: index };
  };

  world.areas.push(
    { id: "lawn", outline: rect(0, -95, 45, 210), kind: "grass", ...named("The Lawn") },
    { id: "central-grounds", outline: rect(0, 0, 700, 900), kind: "grass" },
  );

  world.buildings.push(
    {
      id: "rotunda",
      footprint: rect(0, 52, 24, 24),
      height: 20,
      kind: "landmark",
      roof: "dome",
      material: "brick",
      ...named("Rotunda"),
      landmarkId: "rotunda",
    },
    {
      id: "old-cabell",
      footprint: rect(0, -220, 44, 18),
      height: 14,
      kind: "academic",
      roof: "hipped",
      material: "brick",
      ...named("Old Cabell Hall"),
      landmarkId: "old-cabell-hall",
    },
  );

  for (let row = 0; row < 5; row += 1) {
    for (const side of [-1, 1]) {
      world.buildings.push({
        id: `pavilion-${side}-${row}`,
        footprint: rect(side * 31, -15 - row * 42, 12, 10),
        height: 9,
        kind: "landmark",
        roof: "hipped",
        material: "brick",
      });
    }
  }

  for (const side of [-1, 1]) {
    world.lines.push({
      id: `colonnade-${side}`,
      points: [
        [side * 24, 30],
        [side * 24, -205],
      ],
      kind: "path",
      width: 4,
    });
  }

  world.points.push(
    { id: "jefferson-statue", position: [0, 34], kind: "artwork" },
    { id: "homer-statue", position: [0, -190], kind: "artwork" },
  );

  for (let i = 0; i < 80; i += 1) {
    const side = i % 2 === 0 ? -1 : 1;
    world.points.push({
      id: `tree-${i}`,
      position: [side * (45 + (i % 9) * 14), 60 - i * 7],
      kind: "tree",
    });
  }

  world.landmarks.push(
    {
      id: "rotunda",
      name: "Rotunda",
      position: [0, 52],
      radius: 34,
      category: "core",
      description: "Jefferson's architectural centerpiece, rebuilt as a walkable toy monument.",
    },
    {
      id: "the-lawn",
      name: "The Lawn",
      position: [0, -95],
      radius: 110,
      category: "core",
      description: "The green heart of the Academical Village.",
    },
    {
      id: "old-cabell-hall",
      name: "Old Cabell Hall",
      position: [0, -220],
      radius: 34,
      category: "academic",
      description: "The grand southern end of the Lawn.",
    },
    {
      id: "memorial-to-enslaved-laborers",
      name: "Memorial to Enslaved Laborers",
      position: [210, 0],
      radius: 35,
      category: "memorial",
      description: "A circular memorial honoring the enslaved people who built and sustained the University.",
    },
    {
      id: "beta-bridge",
      name: "Beta Bridge",
      position: [350, 420],
      radius: 30,
      category: "student-life",
      description: "A repainting tradition rendered as a living canvas.",
    },
    {
      id: "scott-stadium",
      name: "Scott Stadium",
      position: [-900, 300],
      radius: 130,
      category: "athletics",
      description: "Game day energy at the edge of Grounds.",
    },
    {
      id: "john-paul-jones-arena",
      name: "John Paul Jones Arena",
      position: [420, -920],
      radius: 130,
      category: "athletics",
      description: "Home court for Cavalier basketball.",
    },
  );

  world.stats = {
    buildingCount: world.buildings.length,
    lineCount: world.lines.length,
    areaCount: world.areas.length,
    pointCount: world.points.length,
    treeCount: world.points.filter((point) => point.kind === "tree").length,
  };
  return world;
}

async function main(): Promise<void> {
  const world = buildPlaceholderWorld();
  const errors = validateWorldSnapshot(world);
  if (errors.length) throw new Error(errors.join("\n"));

  const outPath = path.join(process.cwd(), "public", "data", "world.json");
  await mkdir(path.dirname(outPath), { recursive: true });
  await writeFile(outPath, `${JSON.stringify(world)}\n`, "utf8");
  console.log(`wrote ${outPath}`);
  console.log(`buildings=${world.stats.buildingCount} trees=${world.stats.treeCount} landmarks=${world.landmarks.length}`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
