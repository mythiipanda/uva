import * as THREE from "three";
import type { WorldBuilding, WorldSnapshot } from "@/types/world";
import {
  BRICK,
  BRICK_DARK,
  BRONZE,
  COLUMN_WHITE,
  GLASS,
  STONE,
  UVA_BLUE,
  UVA_ORANGE,
} from "../materials/palette";
import type { WorldMaterials } from "../render/materials";
import { polygonCentroid } from "./geo";
import { mergeStaticGeometries } from "../render/merge";
import { lawnAxis, pavilionSpecs, type PavilionSpec } from "./lawn";
import { isCentralLawnColonnadeRoofMass } from "./lawn-section";
import { buildRotundaLandmark } from "./landmarks/rotunda";
import { buildBetaBridgeLandmark } from "./landmarks/beta-bridge";
import { buildCabellLandmark } from "./landmarks/cabell";
import { buildLawnLandmark } from "./landmarks/lawn";
import { buildPavilionLandmark } from "./landmarks/pavilion";
import { buildAldermanLibraryLandmark } from "./landmarks/alderman-library";
import { buildRiceLandmark } from "./landmarks/rice";
import { buildNewcombLandmark } from "./landmarks/newcomb";
import { buildScottStadiumLandmark, measureScottStadiumFootprintConsumption } from "./landmarks/scott-stadium";
import { buildJPJArenaLandmark } from "./landmarks/jpj-arena";
import { buildFralinMuseumLandmark, buildMcIntireAmphitheatreLandmark, buildMemorialGymnasiumLandmark, buildNewCabellLandmark } from "./landmarks/central-academic";
import { buildAldermanRoadDistrictLandmark } from "./landmarks/alderman-road";
import { buildAquaticFitnessCenterLandmark, buildDavenportFieldLandmark } from "./landmarks/athletics-edge";
import { buildEngineeringWayLandmarks } from "./landmarks/engineering-way";
import { buildCommercePrecinctLandmark } from "./landmarks/commerce";
import { buildBrandonResidentialLandmark } from "./landmarks/brandon-residential";
import { buildClemonsLibraryLandmark } from "./landmarks/clemons-library";
import { buildCampbellHallLandmark } from "./landmarks/campbell-hall";
import { buildJamesMonroeHallLandmark } from "./landmarks/james-monroe-hall";
import { buildMemorialEnslavedLaborersLandmark } from "./landmarks/memorial-enslaved-laborers";
import { buildKerchofHallLandmark } from "./landmarks/kerchof-hall";
import { buildNauHallLandmark } from "./landmarks/nau-hall";
import { buildGilmerHallLandmark } from "./landmarks/gilmer-hall";
import { buildMcCormickGeorgianDormCohortLandmark } from "./landmarks/mccormick-georgian-dorms";
import { buildSouthlawnSequenceLandmark } from "./landmarks/southlawn-sequence";
import { buildMadisonBowlDistrictLandmark } from "./landmarks/madison-district";
import { buildMcIntireAcademicCourtLandmark } from "./landmarks/mcintire-academic-court";
import { buildGoochDillardDistrictLandmark } from "./landmarks/gooch-dillard-district";
import { MCCORMICK_GEORGIAN_DORM_BUILDING_IDS } from "./mccormick-georgian-dorm";
import { measureTerrainPad, type TerrainSampler } from "./terrain-sampler";

export interface LandmarkKit {
  brick: THREE.MeshLambertMaterial;
  brickDark: THREE.MeshLambertMaterial;
  white: THREE.MeshLambertMaterial;
  stone: THREE.MeshLambertMaterial;
  bronze: THREE.MeshLambertMaterial;
  slate: THREE.MeshLambertMaterial;
  glass: THREE.MeshLambertMaterial;
  orange: THREE.MeshLambertMaterial;
  blue: THREE.MeshLambertMaterial;
  grass: THREE.MeshLambertMaterial;
  dark: THREE.MeshLambertMaterial;
  dispose(): void;
}

export function createLandmarkKit(): LandmarkKit {
  const make = (color: number) => new THREE.MeshLambertMaterial({ color });
  const kit = {
    brick: make(BRICK),
    brickDark: make(BRICK_DARK),
    white: make(COLUMN_WHITE),
    stone: make(STONE),
    bronze: make(BRONZE),
    slate: make(0x555b63),
    glass: make(GLASS),
    orange: make(UVA_ORANGE),
    blue: make(UVA_BLUE),
    grass: make(0x557a3d),
    dark: make(0x2c2f36),
    dispose() {
      for (const key of Object.keys(kit) as (keyof LandmarkKit)[]) {
        const m = kit[key];
        if (m && typeof m === "object" && "dispose" in m) (m as THREE.Material).dispose();
      }
    },
  };
  return kit;
}

function mesh(
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  x: number,
  y: number,
  z: number,
): THREE.Mesh {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

function buildHomerStatue(
  group: THREE.Group,
  kit: LandmarkKit,
  position: readonly [number, number],
): void {
  const [cx, cz] = position;
  const g = new THREE.Group();
  g.name = "landmark-homer-statue";
  g.add(mesh(new THREE.CylinderGeometry(1.4, 1.8, 2.4, 8), kit.stone, 0, 1.2, 0));
  g.add(mesh(new THREE.CylinderGeometry(0.55, 0.75, 1.4, 8), kit.bronze, 0, 3.0, 0));
  g.add(mesh(new THREE.SphereGeometry(0.42, 8, 6), kit.bronze, 0, 4.0, 0));
  g.position.set(cx, 0, cz);
  group.add(g);
}

type LandmarkBuilder = (
  group: THREE.Group,
  kit: LandmarkKit,
  position: readonly [number, number],
  building: WorldBuilding | undefined,
  world: WorldSnapshot,
  materials: WorldMaterials,
  terrain?: TerrainSampler,
) => void;

const LANDMARK_BUILDERS: Record<string, LandmarkBuilder> = {
  rotunda: (g, _kit, pos, _b, world, materials, terrain) => buildRotundaLandmark(g, pos, world, materials, terrain),
  "the-lawn": (g, _kit, _pos, _b, world, materials, terrain) => buildLawnLandmark(g, world, materials, terrain),
  "old-cabell-hall": (g, _kit, pos, _b, world, materials) => buildCabellLandmark(g, pos, world, materials),
  "new-cabell-hall": (g, _kit, pos, building, _world, materials, terrain) => buildNewCabellLandmark(g, pos, building, materials, terrain),
  "fralin-museum": (g, _kit, pos, building, _world, materials, terrain) => buildFralinMuseumLandmark(g, pos, building, materials, terrain),
  "memorial-gymnasium": (g, _kit, pos, building, _world, materials, terrain) => buildMemorialGymnasiumLandmark(g, pos, building, materials, terrain),
  "mcintire-amphitheatre": (g, _kit, pos, building, _world, materials, terrain) => buildMcIntireAmphitheatreLandmark(g, pos, building, materials, terrain),
  "shannon-library": (g, _kit, pos, building, _world, materials, terrain) => buildAldermanLibraryLandmark(g, pos, building, materials, terrain),
  "rice-hall": (g, _kit, pos, building, _world, materials, terrain) => buildRiceLandmark(g, pos, building, materials, terrain),
  "newcomb-hall": (g, _kit, pos, building, world, materials, terrain) => buildNewcombLandmark(g, pos, building, world, materials, terrain),
  "memorial-to-enslaved-laborers": (g, _kit, pos, _building, _world, materials, terrain) => buildMemorialEnslavedLaborersLandmark(g, pos, materials, terrain),
  "beta-bridge": (g, _kit, _pos, _building, _world, materials, terrain) => buildBetaBridgeLandmark(g, materials, terrain),
  "scott-stadium": (g, _kit, pos, _building, _world, materials, terrain) => buildScottStadiumLandmark(g, pos, materials, terrain),
  "john-paul-jones-arena": (g, _kit, pos, building, _world, materials, terrain) => buildJPJArenaLandmark(g, pos, building, materials, terrain),
  "davenport-field": (g, _kit, pos, building, world, materials) => buildDavenportFieldLandmark(g, pos, building, world, materials),
  "aquatic-fitness-center": (g, _kit, pos, building, world, materials) => buildAquaticFitnessCenterLandmark(g, pos, building, world, materials),
};

export const LANDMARK_OVERRIDE_IDS = Object.keys(LANDMARK_BUILDERS);

export interface LandmarkBuildResult {
  group: THREE.Group;
  consumedBuildingIds: Set<string>;
}

interface MaterialBucket {
  material: THREE.Material;
  colored: boolean;
  castShadow: boolean;
  receiveShadow: boolean;
  geometries: THREE.BufferGeometry[];
}

/**
 * Collapses a static landmark group's many small meshes into one mesh per
 * material bucket so each landmark costs a handful of draw calls instead of
 * dozens. Geometry is baked into landmark-local space; the landmark group
 * transform is preserved.
 */
function mergeStaticLandmark(group: THREE.Group): void {
  group.updateMatrixWorld(true);
  const inverseRoot = new THREE.Matrix4().copy(group.matrixWorld).invert();
  const intoLocal = new THREE.Matrix4();
  const buckets = new Map<string, MaterialBucket>();
  const originals = new Set<THREE.BufferGeometry>();
  group.traverse((object) => {
    if (!(object instanceof THREE.Mesh) || Array.isArray(object.material)) return;
    const material = object.material;
    const colored = object.geometry.hasAttribute("color");
    const key = `${material.uuid}:${colored ? "c" : "p"}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { material, colored, castShadow: false, receiveShadow: false, geometries: [] };
      buckets.set(key, bucket);
    }
    bucket.castShadow ||= object.castShadow;
    bucket.receiveShadow ||= object.receiveShadow;
    const geometry = object.geometry.clone();
    originals.add(object.geometry);
    geometry.applyMatrix4(intoLocal.multiplyMatrices(inverseRoot, object.matrixWorld));
    bucket.geometries.push(geometry);
  });
  if (buckets.size === 0) return;
  group.clear();
  for (const bucket of buckets.values()) {
    const merged = new THREE.Mesh(mergeStaticGeometries(bucket.geometries, bucket.colored), bucket.material);
    merged.name = `${group.name}-merged`;
    merged.castShadow = bucket.castShadow;
    merged.receiveShadow = bucket.receiveShadow;
    group.add(merged);
    for (const geometry of bucket.geometries) geometry.dispose();
  }
  for (const geometry of originals) geometry.dispose();
}

/**
 * Consumes ordinary source footprints only when their measured two-dimensional
 * extent is demonstrably the same object as a detailed authored landmark. This
 * is runtime compatibility for baked world snapshots whose source entity was
 * not linked during generation; it is not a kind- or id-based visibility rule.
 */
function consumeScottFootprintsRepresentedByDetailedLandmark(world: WorldSnapshot, consumed: Set<string>): string[] {
  const landmark = world.landmarks.find((candidate) => candidate.id === "scott-stadium");
  if (!landmark || LANDMARK_BUILDERS["scott-stadium"] === undefined) return [];
  const consumedIds: string[] = [];
  for (const building of world.buildings) {
    if (building.landmarkId || consumed.has(building.id)) continue;
    if (!measureScottStadiumFootprintConsumption(building, landmark.position).consume) continue;
    consumed.add(building.id);
    consumedIds.push(building.id);
  }
  return consumedIds;
}

export function buildLandmarks(world: WorldSnapshot, materials: WorldMaterials, terrain?: TerrainSampler): LandmarkBuildResult {
  const group = new THREE.Group();
  group.name = "landmarks";
  const kit = createLandmarkKit();
  const consumed = new Set<string>();
  const buildingsByLandmark = new Map<string, WorldBuilding>();
  for (const building of world.buildings) {
    if (building.landmarkId) buildingsByLandmark.set(building.landmarkId, building);
  }

  const axis = lawnAxis(world);
  const pavilions = new Map<string, PavilionSpec>();
  const pavilionGroup = new THREE.Group();
  pavilionGroup.name = "landmark-pavilions";
  if (axis) {
    for (const spec of pavilionSpecs(world, axis)) pavilions.set(spec.id, spec);
    for (const building of world.buildings) {
      if (isCentralLawnColonnadeRoofMass(building, axis)) consumed.add(building.id);
    }
  }

  const representedScottFootprintIds = consumeScottFootprintsRepresentedByDetailedLandmark(world, consumed);

  for (const landmark of world.landmarks) {
    const pavilion = pavilions.get(landmark.id);
    if (pavilion && axis) {
      if (pavilion.building) consumed.add(pavilion.building.id);
      buildPavilionLandmark(pavilionGroup, pavilion, materials, axis);
      continue;
    }
    const builder = LANDMARK_BUILDERS[landmark.id];
    if (!builder) continue;
    const building = buildingsByLandmark.get(landmark.id);
    if (building) consumed.add(building.id);
    const position = building ? polygonCentroid(building.footprint) : landmark.position;
    const before = group.children.length;
    builder(group, kit, position, building, world, materials, terrain);
    const child = group.children[group.children.length - 1];
    if (terrain && landmark.id !== "the-lawn" && landmark.id !== "rotunda" && landmark.id !== "beta-bridge" && group.children.length > before && child instanceof THREE.Group) {
      child.position.y = building ? measureTerrainPad(terrain, building.footprint).base : terrain.sampleHeight(position[0], position[1]);
    }
    if (landmark.id === "scott-stadium" && child instanceof THREE.Group && representedScottFootprintIds.length > 0) {
      child.userData.consumedMeasuredFootprints = [...representedScottFootprintIds];
    }
  }

  for (const building of world.buildings) {
    if (consumed.has(building.id)) continue;
    const builder = building.landmarkId ? LANDMARK_BUILDERS[building.landmarkId] : undefined;
    if (builder) {
      consumed.add(building.id);
      const before = group.children.length;
      builder(
        group,
        kit,
        polygonCentroid(building.footprint),
        building,
        world,
        materials,
        terrain,
      );
      const child = group.children[group.children.length - 1];
      if (terrain && building.landmarkId !== "the-lawn" && building.landmarkId !== "rotunda" && building.landmarkId !== "beta-bridge" && group.children.length > before && child instanceof THREE.Group) {
        child.position.y = measureTerrainPad(terrain, building.footprint).base;
      }
    }
  }

  if (terrain) {
    for (const child of pavilionGroup.children) {
      child.position.y = terrain.sampleHeight(child.position.x, child.position.z);
    }
  }
  if (pavilionGroup.children.length > 0) group.add(pavilionGroup);

  const homer = world.points.find((p) => p.nameIndex !== undefined && world.names[p.nameIndex]?.toLowerCase() === "homer");
  if (homer) {
    buildHomerStatue(group, kit, homer.position);
    const statue = group.children[group.children.length - 1];
    if (terrain && statue instanceof THREE.Group) statue.position.y = terrain.sampleHeight(homer.position[0], homer.position[1]);
  }

  const clemons = world.buildings.find((building) => building.id === "w44528141");
  if (clemons && !consumed.has(clemons.id)) {
    consumed.add(clemons.id);
    const position = polygonCentroid(clemons.footprint);
    const before = group.children.length;
    buildClemonsLibraryLandmark(group, position, clemons, materials, terrain);
    const child = group.children[group.children.length - 1];
    if (terrain && group.children.length > before && child instanceof THREE.Group) {
      child.position.y = measureTerrainPad(terrain, clemons.footprint).base;
    }
  }

  const campbell = world.buildings.find((building) => building.id === "w44528176");
  if (campbell && !consumed.has(campbell.id)) {
    consumed.add(campbell.id);
    const position = polygonCentroid(campbell.footprint);
    const before = group.children.length;
    buildCampbellHallLandmark(group, position, campbell, materials, terrain);
    const child = group.children[group.children.length - 1];
    if (terrain && group.children.length > before && child instanceof THREE.Group) {
      child.position.y = measureTerrainPad(terrain, campbell.footprint).base;
    }
  }

  const jamesMonroe = world.buildings.find((building) => building.id === "r4167951");
  if (jamesMonroe && !consumed.has(jamesMonroe.id)) {
    consumed.add(jamesMonroe.id);
    const position = polygonCentroid(jamesMonroe.footprint);
    const before = group.children.length;
    buildJamesMonroeHallLandmark(group, position, jamesMonroe, materials, terrain);
    const child = group.children[group.children.length - 1];
    if (terrain && group.children.length > before && child instanceof THREE.Group) {
      child.position.y = measureTerrainPad(terrain, jamesMonroe.footprint).base;
    }
  }

  const kerchof = world.buildings.find((building) => building.id === "w44528119");
  if (kerchof && !consumed.has(kerchof.id)) {
    consumed.add(kerchof.id);
    const position = polygonCentroid(kerchof.footprint);
    const before = group.children.length;
    buildKerchofHallLandmark(group, position, kerchof, materials, terrain);
    const child = group.children[group.children.length - 1];
    if (terrain && group.children.length > before && child instanceof THREE.Group) {
      child.position.y = measureTerrainPad(terrain, kerchof.footprint).base;
    }
  }

  const nau = world.buildings.find((building) => building.id === "w153041025");
  if (nau && !consumed.has(nau.id)) {
    consumed.add(nau.id);
    const position = polygonCentroid(nau.footprint);
    const before = group.children.length;
    buildNauHallLandmark(group, position, nau, materials, terrain);
    const child = group.children[group.children.length - 1];
    if (terrain && group.children.length > before && child instanceof THREE.Group) {
      child.position.y = measureTerrainPad(terrain, nau.footprint).base;
    }
  }

  const madison = world.buildings.find((building) => building.id === "w44528323");
  if (madison && !consumed.has(madison.id)) {
    consumed.add(madison.id);
    const position = polygonCentroid(madison.footprint);
    const before = group.children.length;
    buildMadisonBowlDistrictLandmark(group, position, madison, world, materials, terrain);
    const child = group.children[group.children.length - 1];
    if (terrain && group.children.length > before && child instanceof THREE.Group) {
      child.position.y = measureTerrainPad(terrain, madison.footprint).base;
    }
  }

  const gilmer = world.buildings.find((building) => building.id === "w44528558");
  if (gilmer && !consumed.has(gilmer.id)) {
    consumed.add(gilmer.id);
    const position = polygonCentroid(gilmer.footprint);
    const before = group.children.length;
    buildGilmerHallLandmark(group, position, gilmer, materials, terrain);
    const child = group.children[group.children.length - 1];
    if (terrain && group.children.length > before && child instanceof THREE.Group) {
      child.position.y = measureTerrainPad(terrain, gilmer.footprint).base;
    }
  }

  for (const id of buildMcIntireAcademicCourtLandmark(group, world, materials, terrain)) consumed.add(id);

  const mccormickCohort = MCCORMICK_GEORGIAN_DORM_BUILDING_IDS
    .map((id) => world.buildings.find((building) => building.id === id))
    .filter((building): building is WorldBuilding => building !== undefined && !consumed.has(building.id));
  if (mccormickCohort.length > 0) {
    for (const building of mccormickCohort) consumed.add(building.id);
    buildMcCormickGeorgianDormCohortLandmark(group, mccormickCohort, materials, terrain);
  }

  buildSouthlawnSequenceLandmark(group, world, materials, terrain);
  buildEngineeringWayLandmarks(group, world, materials, terrain);
  for (const id of buildAldermanRoadDistrictLandmark(group, world, materials, terrain)) consumed.add(id);
  buildCommercePrecinctLandmark(group, world, materials, terrain);
  for (const id of buildGoochDillardDistrictLandmark(group, world, materials, terrain)) consumed.add(id);
  for (const id of buildBrandonResidentialLandmark(group, world, materials, terrain)) consumed.add(id);

  for (const child of group.children) {
    // Beta Bridge paint slabs are recolored live and must stay separate meshes.
    if (child instanceof THREE.Group && child.name !== "landmark-beta-bridge") {
      mergeStaticLandmark(child);
    }
  }

  return { group, consumedBuildingIds: consumed };
}
