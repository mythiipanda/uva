import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { WorldSnapshot } from "../src/types/world";
import { getWorldMapModel, type MapFeature, type WorldMapModel } from "../src/ui/mapGeometry";
import {
  ATLAS_COLORS,
  atlasBlitForView,
  atlasBuildingFill,
  atlasLineBucket,
  centeredMapView,
  createAtlasRenderSteps,
  createAtlasSpec,
  fitMapViewToViewport,
  mapViewHeight,
  projectMapPoint,
} from "../src/ui/map-atlas";
import { collectMapLabels } from "../src/ui/mapLabels";

function feature(id: string, kind: string, overrides: Partial<MapFeature> = {}): MapFeature {
  return {
    id,
    kind,
    detail: `detail-${id}`,
    overview: `overview-${id}`,
    bbox: { minX: 0, minY: 0, maxX: 10, maxY: 10 },
    ...overrides,
  };
}

function makeModel(): WorldMapModel {
  return {
    bounds: { minX: -100, minY: -50, maxX: 100, maxY: 50 },
    focusBounds: { minX: -100, minY: -50, maxX: 100, maxY: 50 },
    aspect: 0.5,
    home: { x: -100, y: -50, w: 200 },
    areas: [feature("grass", "grass")],
    lines: [
      feature("water", "water", { width: 3 }),
      feature("wall", "wall", { width: 1 }),
      feature("path", "path", { width: 2 }),
      feature("minor-road", "road", { width: 4.5 }),
      feature("major-road", "road", { width: 7 }),
    ],
    buildings: [feature("building", "academic", { material: "brick" })],
    landmarks: [],
    overview: { areas: {}, lines: {}, buildings: "" },
  };
}

class FakeContext {
  globalAlpha = 1;
  fillStyle = "";
  strokeStyle = "";
  lineWidth = 1;
  lineCap: CanvasLineCap = "butt";
  lineJoin: CanvasLineJoin = "miter";
  operations: string[] = [];

  fill(_path: Path2D, rule?: CanvasFillRule): void {
    this.operations.push(`fill:${rule ?? "nonzero"}:${this.fillStyle}`);
  }

  stroke(): void {
    this.operations.push(`stroke:${this.strokeStyle}:${this.lineWidth.toFixed(2)}`);
  }
}

describe("map atlas specification", () => {
  it("sizes one reusable north-up raster within the memory cap", () => {
    const spec = createAtlasSpec(makeModel(), 50, 600);
    expect(spec.originX).toBe(-150);
    expect(spec.originY).toBe(-100);
    expect(spec.widthPx).toBe(600);
    expect(spec.heightPx).toBe(400);
    expect(spec.scale).toBe(2);
  });

  it("fits the whole grounds to the actual viewport aspect", () => {
    const fit = fitMapViewToViewport(makeModel(), { width: 400, height: 200 }, 10);
    expect(fit).toEqual({ x: -120, y: -60, w: 240 });
  });

  it("projects map coordinates into screen coordinates without north inversion", () => {
    const point = projectMapPoint(50, -20, { x: 0, y: 0, w: 200 }, { width: 400, height: 200 });
    expect(point).toEqual({ x: 100, y: -40 });
  });

  it("creates the player-centered crop used by the minimap", () => {
    expect(centeredMapView(20, -10, 230)).toEqual({ x: -210, y: -240, w: 460, h: 460 });
  });
});

describe("atlas cropping", () => {
  const spec = {
    originX: -100,
    originY: -100,
    scale: 0.5,
    widthPx: 200,
    heightPx: 200,
    padding: 100,
  };

  it("maps a centered world crop into the destination canvas", () => {
    expect(atlasBlitForView(spec, { x: -50, y: -50, w: 100, h: 100 }, { width: 100, height: 100 })).toEqual({
      sx: 25,
      sy: 25,
      sw: 50,
      sh: 50,
      dx: 0,
      dy: 0,
      dw: 100,
      dh: 100,
    });
  });

  it("clips source geography at atlas edges and offsets the destination", () => {
    const blit = atlasBlitForView(spec, { x: -150, y: -50, w: 100, h: 100 }, { width: 100, height: 100 });
    expect(blit).toEqual({ sx: 0, sy: 25, sw: 25, sh: 50, dx: 50, dy: 0, dw: 50, dh: 100 });
  });

  it("returns no blit when the view is fully outside the baked world", () => {
    expect(atlasBlitForView(spec, { x: 500, y: 500, w: 100, h: 100 }, { width: 100, height: 100 })).toBeNull();
  });
});

describe("atlas cartographic rendering", () => {
  it("classifies circulation into a restrained hierarchy", () => {
    expect(atlasLineBucket({ kind: "road", width: 7 })).toBe("road-major");
    expect(atlasLineBucket({ kind: "road", width: 4.5 })).toBe("road-minor");
    expect(atlasLineBucket({ kind: "barrier", width: 1 })).toBe("wall");
    expect(atlasBuildingFill("brick", true)).toBe("#a84f32");
    expect(atlasBuildingFill("white", false)).toBe("#c8bfa9");
  });

  it("keeps the baked production atlas bounded in memory and batched work", () => {
    const world = JSON.parse(readFileSync(new URL("../public/data/world.json", import.meta.url), "utf8")) as WorldSnapshot;
    const model = getWorldMapModel(world);
    const fake = new FakeContext();
    const createPath = (d: string) => ({ d }) as unknown as Path2D;
    const spec = createAtlasSpec(model);
    const steps = createAtlasRenderSteps(model, fake as unknown as CanvasRenderingContext2D, createPath);
    const roadCount = model.lines.filter((line) => line.kind === "road").length;
    const weightedFeatures = model.areas.length + model.lines.length + roadCount + model.buildings.length;

    expect(spec.widthPx).toBeLessThanOrEqual(3072);
    expect(spec.heightPx).toBeLessThanOrEqual(3072);
    expect(spec.widthPx * spec.heightPx * 4).toBeLessThan(40 * 1024 * 1024);
    expect(steps.reduce((sum, step) => sum + step.weight, 0)).toBe(weightedFeatures);
    expect(steps.length).toBeLessThan(40);

    const fullW = model.bounds.maxX - model.bounds.minX;
    const focusW = model.focusBounds.maxX - model.focusBounds.minX;
    expect(focusW).toBeLessThan(fullW * 0.82);
    expect(model.focusBounds.minX).toBeGreaterThanOrEqual(model.bounds.minX);
    expect(model.focusBounds.maxX).toBeLessThanOrEqual(model.bounds.maxX);
  });

  it("keeps area and line label anchors inside their source geography", () => {
    const world = JSON.parse(readFileSync(new URL("../public/data/world.json", import.meta.url), "utf8")) as WorldSnapshot;
    const model = getWorldMapModel(world);
    const lawn = model.areas.find((area) => area.name === "The Lawn");
    expect(lawn?.area).toBeGreaterThan(0);
    if (lawn) {
      expect(lawn.labelX).toBeGreaterThanOrEqual(lawn.bbox.minX);
      expect(lawn.labelX).toBeLessThanOrEqual(lawn.bbox.maxX);
      expect(lawn.labelY).toBeGreaterThanOrEqual(lawn.bbox.minY);
      expect(lawn.labelY).toBeLessThanOrEqual(lawn.bbox.maxY);
    }
    const namedRoad = model.lines.find((line) => line.kind === "road" && line.name === "Rugby Road");
    expect(namedRoad?.length).toBeGreaterThan(0);
    expect(namedRoad?.labelX).toBeTypeOf("number");
    expect(namedRoad?.labelY).toBeTypeOf("number");
  });

  it("produces a restrained mixed hierarchy of overview labels", () => {
    const world = JSON.parse(readFileSync(new URL("../public/data/world.json", import.meta.url), "utf8")) as WorldSnapshot;
    const model = getWorldMapModel(world);
    const viewport = { width: 756, height: 620 };
    const view = fitMapViewToViewport(model, viewport);
    const labels = collectMapLabels(model, view, mapViewHeight(view, viewport), viewport);
    const tiers = new Set(labels.map((label) => label.tier));

    expect(view.w).toBeLessThan(3400);
    expect(labels.length).toBeGreaterThan(8);
    expect(labels.length).toBeLessThan(36);
    expect(tiers.has("area")).toBe(true);
    expect(tiers.has("major-road")).toBe(true);
    expect(labels.some((label) => /parking/i.test(label.text))).toBe(false);
  });

  it("draws generalized areas, water, paths, cased roads, then buildings", () => {
    const fake = new FakeContext();
    const requestedPaths: string[] = [];
    const createPath = (d: string) => {
      requestedPaths.push(d);
      return { d } as unknown as Path2D;
    };
    const steps = createAtlasRenderSteps(makeModel(), fake as unknown as CanvasRenderingContext2D, createPath);

    expect(steps.map((step) => step.name)).toEqual([
      "areas",
      "water-lines",
      "walls",
      "paths",
      "road-casings",
      "minor-roads",
      "major-roads",
      "buildings",
    ]);
    for (const step of steps) step.run();

    expect(requestedPaths).toHaveLength(9);
    expect(requestedPaths.every((path) => path.startsWith("overview-"))).toBe(true);
    expect(fake.operations).toEqual([
      "fill:evenodd:#88976f",
      `stroke:${ATLAS_COLORS.waterLine}:2.46`,
      `stroke:${ATLAS_COLORS.wall}:0.72`,
      `stroke:${ATLAS_COLORS.path}:1.16`,
      `stroke:${ATLAS_COLORS.roadCasing}:6.05`,
      `stroke:${ATLAS_COLORS.roadCasing}:9.10`,
      `stroke:${ATLAS_COLORS.roadMinor}:2.97`,
      `stroke:${ATLAS_COLORS.roadMajor}:5.18`,
      "fill:evenodd:#9c4a36",
      `stroke:${ATLAS_COLORS.buildingStroke}:0.42`,
    ]);
  });
});
