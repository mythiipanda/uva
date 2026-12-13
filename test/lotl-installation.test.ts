import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { axisCoords, lawnAxis } from "../src/game/world/lawn";
import {
  buildLotlInstallationLayout,
  LOTL_ROPE_LIGHT_DIAMETER_METERS,
  polylineLength3,
  resamplePolyline3,
} from "../src/game/world/lotl-installation-layout";
import {
  createLotlInstallation,
  LOTL_AUTUMN_PARTIAL_PRESENCE,
  LOTL_DEFAULT_FOCAL_PIXELS,
  lotlBillboardEnergyScale,
  lotlBillboardLodScale,
  lotlProjectedFullQuadWidthPx,
  lotlIllumination,
  lotlNightRamp,
  lotlSeasonalPresence,
} from "../src/game/world/lotl-installation";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import { createWorldRenderer } from "../src/game/world/index";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const terrain = createTerrainSampler(world.terrain);
const axis = lawnAxis(world)!;
const layout = buildLotlInstallationLayout(world, terrain)!;

function lawnIntegrationWorld(): WorldSnapshot {
  const mini = emptyWorldSnapshot();
  mini.bounds = { minX: -160, minZ: -30, maxX: 60, maxZ: 340 };
  mini.landmarks = world.landmarks.filter((landmark) => ["rotunda", "the-lawn", "old-cabell-hall"].includes(landmark.id));
  mini.lines = world.lines.filter((line) => ["w267801594", "w267801599"].includes(line.id));
  return mini;
}

function axisPositionOf(point: readonly [number, number, number]) {
  return axisCoords(axis, point[0], point[2]);
}

function residentMeshCost(group: THREE.Group): { objects: number; triangles: number } {
  const cost = { objects: 0, triangles: 0 };
  group.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const baseTriangles = Math.floor((object.geometry.index ? object.geometry.index.count : object.geometry.getAttribute("position").count) / 3);
    const instances = object.geometry instanceof THREE.InstancedBufferGeometry
      ? object.geometry.instanceCount
      : object instanceof THREE.InstancedMesh
        ? object.count
        : 1;
    cost.objects += 1;
    cost.triangles += baseTriangles * instances;
  });
  return cost;
}

describe("Lighting of the Lawn evidence-backed layout", () => {
  it("attaches continuous mini-light runs to both Chinese-railing edges without crossing the central grass panel", () => {
    const railRuns = layout.miniRuns.filter((run) => run.family === "railing-mini-lights");
    expect(railRuns.map((run) => run.zone).sort()).toEqual(["east-railing", "west-railing"]);
    expect(layout.totals.railingLengthMeters).toBeGreaterThan(360);
    expect(layout.totals.railingLengthMeters).toBeLessThan(385);

    for (const run of railRuns) {
      expect(polylineLength3(run.centerline)).toBeGreaterThan(178);
      expect(polylineLength3(run.centerline)).toBeLessThan(196);
      expect(run.evidence.placement).toBe("measured");
      expect(run.evidence.routing).toBe("measured");
      expect(run.evidence.density).toBe("derived");
      for (const point of resamplePolyline3(run.centerline, 8)) {
        const coords = axisPositionOf(point);
        expect(coords.t).toBeGreaterThanOrEqual(11.9);
        expect(coords.t).toBeLessThanOrEqual(198.1);
        expect(Math.abs(coords.l)).toBeGreaterThan(28);
        expect(Math.abs(coords.l)).toBeLessThan(33);
        expect(point[1] - terrain.sampleHeight(point[0], point[2])).toBeGreaterThan(4.42);
        expect(point[1] - terrain.sampleHeight(point[0], point[2])).toBeLessThan(4.54);
      }
    }

    for (const run of layout.miniRuns) {
      for (const point of run.centerline) {
        const coords = axisPositionOf(point);
        if (coords.t > 30 && coords.t < 190) expect(Math.abs(coords.l)).toBeGreaterThan(20);
      }
    }
  });

  it("places the bounded Rotunda slice on south columns, the portico silhouette, and dome rope routes within documented scale", () => {
    const columnRuns = layout.miniRuns.filter((run) => run.family === "column-mini-lights");
    expect(columnRuns).toHaveLength(8);
    for (const run of columnRuns) {
      expect(run.zone).toBe("rotunda-south");
      expect(run.evidence.placement).toBe("measured");
      expect(run.evidence.routing).toBe("inferred");
      expect(polylineLength3(run.centerline)).toBeGreaterThan(11.5);
      expect(polylineLength3(run.centerline)).toBeLessThan(14.5);
    }
    expect(layout.totals.columnWrapLengthMeters).toBeGreaterThan(95);
    expect(layout.totals.columnWrapLengthMeters).toBeLessThan(115);

    const domeRuns = layout.ropeRuns.filter((run) => run.family === "dome-rope-light");
    expect(domeRuns.filter((run) => run.id.includes("meridian"))).toHaveLength(4);
    const ring = domeRuns.find((run) => run.id === "rotunda-dome-springing-ring")!;
    // The HABS-measured Rotunda radius is 11.7348 m, so even before the
    // small proud offset the springing circumference is about 73.73 m.
    // Keep these bounds tied to that measured architecture rather than the
    // older pre-correction dome proxy.
    expect(polylineLength3(ring.centerline)).toBeGreaterThan(73.5);
    expect(polylineLength3(ring.centerline)).toBeLessThan(74.5);
    expect(layout.totals.domeRopeLengthMeters).toBeGreaterThan(190);
    expect(layout.totals.domeRopeLengthMeters).toBeLessThan(205);
    expect(layout.totals.porticoRopeLengthMeters).toBeGreaterThan(30);
    expect(layout.totals.porticoRopeLengthMeters).toBeLessThan(42);
    expect(layout.totals.ropeLengthMeters).toBeLessThan(341);
    for (const run of domeRuns) expect(run.evidence.routing).toBe("inferred");
  });


  it("uses deterministic projected-size support expansion with exact inverse-area energy conservation", () => {
    const focal = 768.3928507884664;
    const scale = 0.125;
    expect(LOTL_DEFAULT_FOCAL_PIXELS).toBe(focal);
    expect(lotlProjectedFullQuadWidthPx(scale, focal, 37.3296)).toBeCloseTo(2.573001220172686, 12);
    expect(lotlBillboardLodScale(scale, focal, 37.3296)).toBe(1);
    expect(lotlBillboardEnergyScale(scale, focal, 37.3296)).toBe(1);

    expect(lotlBillboardLodScale(scale, focal, 69.9957)).toBeCloseTo(1.457, 3);
    expect(lotlBillboardEnergyScale(scale, focal, 69.9957)).toBeCloseTo(0.471, 3);
    expect(lotlBillboardLodScale(scale, focal, 139.1227)).toBeCloseTo(2.897, 3);
    expect(lotlBillboardEnergyScale(scale, focal, 139.1227)).toBeCloseTo(0.119, 3);

    for (const depth of [50, 69.9957, 90, 115, 139.1227, 148.6]) {
      const lod = lotlBillboardLodScale(scale, focal, depth);
      expect(lotlBillboardEnergyScale(scale, focal, depth)).toBeCloseTo(1 / (lod * lod), 12);
    }
    expect(lotlBillboardEnergyScale(scale, focal, 69.9957)).toBeLessThanOrEqual(1);

    const installation = createLotlInstallation(layout, { quality: "high", season: "winter", nightAmount: 1 });
    const bulbMesh = installation.group.children.find((child) => child.name.startsWith("lotl-mini-bulbs")) as THREE.Mesh;
    const material = bulbMesh.material as THREE.ShaderMaterial;
    expect(material.uniforms.uFocalPixels?.value).toBe(LOTL_DEFAULT_FOCAL_PIXELS);
    installation.setCameraFocalPixels(401.5);
    expect(material.uniforms.uFocalPixels?.value).toBe(401.5);
    installation.setCameraFocalPixels(0);
    installation.setCameraFocalPixels(Number.NaN);
    expect(material.uniforms.uFocalPixels?.value).toBe(401.5);
    installation.dispose();
  });

  it("uses dense mini-light spacing derived from the documented installation scale and excludes unsupported installation families", () => {
    expect(layout.miniRuns.every((run) => run.bulbSpacingMeters >= 0.095 && run.bulbSpacingMeters <= 0.115)).toBe(true);
    expect(layout.totals.highDensityBulbCount).toBeGreaterThan(4500);
    expect(layout.totals.highDensityBulbCount).toBeLessThan(5100);
    const serialized = JSON.stringify(layout);
    expect(serialized).not.toMatch(/luminaria|tree-wrap|catenary|open-lawn/i);
  });

  it("carries explicit citations and honest evidence classes on every rendered run", () => {
    expect(layout.sources).toHaveLength(2);
    const article = layout.sources.find((source) => source.id === "uva-today-2016-lighting-of-the-lawn");
    const photo = layout.sources.find((source) => source.id === "uva-today-2016-lighting-header-photo");
    expect(article?.url).toContain("archive.news.virginia.edu/content/lighting-lawn-2016");
    expect(article?.observed.join(" ")).toMatch(/Annual December tradition/);
    expect(article?.observed.join(" ")).toMatch(/7 to 10 p\.m\./);
    expect(photo?.url).toContain("lighting-lawn-2016-evening-lights-music-dance-and-inclusivity-header.jpg");
    expect(photo?.observed.join(" ")).toMatch(/does not establish year-round permanence/);

    for (const run of layout.ropeRuns) {
      expect(run.diameterMeters).toBeCloseTo(0.036, 5);
      expect(run.diameterMeters).toBe(LOTL_ROPE_LIGHT_DIAMETER_METERS);
      expect(run.evidence.note).toMatch(/authored 36 mm low-poly visual proxy/);
      expect(run.evidence.note).toMatch(/not a measured hardware dimension/);
    }

    for (const run of [...layout.miniRuns, ...layout.ropeRuns]) {
      expect(run.evidence.sourceRefs).toEqual([
        "uva-today-2016-lighting-of-the-lawn",
        "uva-today-2016-lighting-header-photo",
      ]);
      expect(run.evidence.note.length).toBeGreaterThan(24);
      expect(["measured", "derived", "inferred", "authored"]).toContain(run.evidence.placement);
      expect(["measured", "derived", "inferred", "authored"]).toContain(run.evidence.routing);
    }
  });
  it("keeps the luminous kernel inside the authored walking-scale halo budget", () => {
    // These source-level gates intentionally pin an authored visual
    // calibration. They are not evidence of measured mini-light optics; they
    // prevent the additive halo envelope from silently widening back across
    // the 105 mm bulb pitch.
    const source = readFileSync(new URL("../src/game/world/lotl-installation.ts", import.meta.url), "utf8");
    expect(source).toContain("smoothstep(0.018, 0.16, radius2)");
    expect(source).toContain("smoothstep(0.03, 0.36, radius2)");
    expect(source).toContain("halo * 0.24");
    expect(source).toContain("min((core * 0.88 + halo * 0.24) * uIntensity * vEnergyScale, 1.0)");
    expect(source).toContain("float widthPx = instanceScale * uFocalPixels / max(0.1, -mvCenter.z);");
    expect(source).toContain("float lodScale = max(1.0, 2.0 / widthPx);");
    expect(source).toContain("vEnergyScale = 1.0 / (lodScale * lodScale);");
    expect(source).toContain("0.16 + lampRamp * 0.28");
    expect(source).not.toMatch(/instancePosition[^\n]*instanceWarmth[^\n]*attribute float instance[^\n]*;/);

    const highBulbScale = 0.125;
    const haloZeroRadius = 0.6;
    const coreZeroRadius = Math.sqrt(0.16);
    expect(highBulbScale * haloZeroRadius).toBeCloseTo(0.075, 6);
    expect(highBulbScale * haloZeroRadius).toBeLessThanOrEqual(0.095);
    expect(highBulbScale * coreZeroRadius).toBeCloseTo(0.05, 6);
    expect(highBulbScale * coreZeroRadius).toBeGreaterThanOrEqual(0.03);
    expect(highBulbScale * coreZeroRadius).toBeLessThanOrEqual(0.055);
    expect(layout.miniRuns.every((run) => run.bulbSpacingMeters === 0.105)).toBe(true);
  });

});

describe("Lighting of the Lawn season and night response", () => {
  it("follows the documented seasonal presence and night ramp", () => {
    expect(lotlSeasonalPresence("winter")).toBe(1);
    expect(LOTL_AUTUMN_PARTIAL_PRESENCE).toBe(0.45);
    expect(lotlSeasonalPresence("autumn")).toBe(LOTL_AUTUMN_PARTIAL_PRESENCE);
    expect(lotlSeasonalPresence("spring")).toBe(0);
    expect(lotlSeasonalPresence("summer")).toBe(0);
    expect(lotlNightRamp(0)).toBe(0);
    expect(lotlNightRamp(0.12)).toBe(0);
    expect(lotlNightRamp(0.35)).toBeGreaterThan(0.35);
    expect(lotlNightRamp(0.65)).toBe(1);
    expect(lotlNightRamp(1)).toBe(1);
    expect(lotlIllumination("winter", 0)).toBe(0);
    expect(lotlIllumination("winter", 0.65)).toBe(1);
    expect(lotlIllumination("autumn", 1)).toBeCloseTo(0.45, 5);
    expect(lotlIllumination("summer", 1)).toBe(0);
  });

  it("drives installation visibility and illumination through a bounded seasonal geometry lifecycle", () => {
    const installation = createLotlInstallation(layout, { quality: "high", season: "winter", nightAmount: 1 });
    expect(installation.group.visible).toBe(true);
    expect(installation.illumination).toBe(1);
    expect(installation.group.children.filter((child) => child.visible)).toHaveLength(3);
    expect(residentMeshCost(installation.group)).toEqual({ objects: 3, triangles: installation.statsByTier.high.totalTriangles });

    installation.setNightAmount(0);
    expect(installation.group.visible).toBe(true);
    expect(installation.illumination).toBe(0);
    installation.setNightAmount(0.35);
    expect(installation.illumination).toBeGreaterThan(0.35);
    expect(residentMeshCost(installation.group).objects).toBe(3);

    installation.setSeason("autumn");
    installation.setNightAmount(1);
    expect(installation.group.visible).toBe(true);
    expect(installation.seasonalPresence).toBe(0.45);
    expect(installation.illumination).toBeCloseTo(0.45, 5);
    expect(residentMeshCost(installation.group).objects).toBe(3);

    installation.setSeason("summer");
    expect(installation.group.visible).toBe(false);
    expect(installation.illumination).toBe(0);
    expect(residentMeshCost(installation.group)).toEqual({ objects: 0, triangles: 0 });

    installation.setSeason("winter");
    expect(installation.group.visible).toBe(true);
    expect(residentMeshCost(installation.group)).toEqual({ objects: 3, triangles: installation.statsByTier.high.totalTriangles });
    installation.dispose();
  });

  it("makes unlit daylight hardware thin and restrained while winter evening illumination warms up", () => {
    const opacityOf = (group: THREE.Group, prefix: string) => {
      const mesh = group.children.find((child) => child.name.startsWith(prefix));
      expect(mesh).toBeDefined();
      return ((mesh as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity;
    };
    const installation = createLotlInstallation(layout, { quality: "high", season: "winter", nightAmount: 0 });

    const winterDayWire = opacityOf(installation.group, "lotl-wire");
    const winterDayRope = opacityOf(installation.group, "lotl-rope");
    expect(installation.illumination).toBe(0);
    expect(winterDayWire).toBeCloseTo(0.16, 5);
    expect(winterDayRope).toBeCloseTo(0.02, 5);

    installation.setSeason("autumn");
    expect(opacityOf(installation.group, "lotl-wire")).toBeCloseTo(0.072, 5);
    expect(opacityOf(installation.group, "lotl-rope")).toBeCloseTo(0.009, 5);

    installation.setSeason("winter");
    installation.setNightAmount(0.3);
    const eveningRamp = lotlNightRamp(0.3);
    const winterEveningRope = opacityOf(installation.group, "lotl-rope");
    expect(eveningRamp).toBeGreaterThan(0.2);
    expect(winterEveningRope).toBeCloseTo(0.02 + eveningRamp * 0.865, 5);
    expect(winterEveningRope).toBeGreaterThan(winterDayRope * 8);

    installation.setNightAmount(1);
    expect(opacityOf(installation.group, "lotl-wire")).toBeCloseTo(0.44, 5);
    expect(opacityOf(installation.group, "lotl-rope")).toBeCloseTo(0.885, 5);
    installation.dispose();
  });

  it("keeps all quality tiers inside the installation triangle, draw-call, and memory budgets", () => {
    const installation = createLotlInstallation(layout, { quality: "high", season: "winter", nightAmount: 1 });
    const high = installation.statsByTier.high;
    const medium = installation.statsByTier.medium;
    const low = installation.statsByTier.low;

    expect(high.drawCalls).toBe(3);
    expect(medium.drawCalls).toBe(3);
    expect(low.drawCalls).toBe(3);
    expect(high.totalTriangles).toBe(20_548);
    expect(medium.totalTriangles).toBeLessThan(high.totalTriangles * 0.65);
    expect(low.totalTriangles).toBeLessThan(medium.totalTriangles * 0.7);
    expect(high.estimatedGeometryBytes).toBe(538_948);
    expect(medium.estimatedGeometryBytes).toBeLessThan(high.estimatedGeometryBytes);
    expect(low.estimatedGeometryBytes).toBeLessThan(medium.estimatedGeometryBytes);
    expect(residentMeshCost(installation.group)).toEqual({ objects: 3, triangles: high.totalTriangles });

    installation.setQuality("medium");
    expect(installation.activeStats.quality).toBe("medium");
    expect(installation.group.children.filter((child) => child.visible)).toHaveLength(3);
    expect(residentMeshCost(installation.group)).toEqual({ objects: 3, triangles: medium.totalTriangles });
    expect(installation.group.children.every((child) => child.name.endsWith("-medium"))).toBe(true);
    installation.setQuality("low");
    expect(installation.activeStats.quality).toBe("low");
    expect(installation.group.children.filter((child) => child.visible)).toHaveLength(3);
    expect(residentMeshCost(installation.group)).toEqual({ objects: 3, triangles: low.totalTriangles });
    expect(installation.group.children.every((child) => child.name.endsWith("-low"))).toBe(true);
    installation.dispose();
  });

  it("is wired into the world renderer while preserving the caller-selected season and quality", () => {
    const renderer = createWorldRenderer(lawnIntegrationWorld(), { quality: "low", season: "autumn", timeOfDay: 19, shadows: false });
    const installation = renderer.group.children.find((child) => child.name === "lighting-of-the-lawn-installation");
    expect(installation).toBeDefined();
    expect(installation?.visible).toBe(true);
    expect(renderer.stats.lotl?.active.quality).toBe("low");
    expect(renderer.stats.lotl?.byTier.high.totalTriangles).toBeLessThan(45_000);

    renderer.update(0, "low", "spring", { cameraX: 0, cameraZ: 0, resolutionScale: 1 });
    expect(installation?.visible).toBe(false);
    renderer.update(0, "low", "winter", { cameraX: 0, cameraZ: 0, resolutionScale: 1, cameraFocalPixels: 512.25 });
    expect(installation?.visible).toBe(true);
    const bulbMesh = installation?.children.find((child) => child.name.startsWith("lotl-mini-bulbs")) as THREE.Mesh | undefined;
    expect((bulbMesh?.material as THREE.ShaderMaterial | undefined)?.uniforms.uFocalPixels?.value).toBe(512.25);
    renderer.dispose();
  }, 15_000);
});
