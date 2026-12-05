import { useCallback, useSyncExternalStore } from "react";
import type { MapFeature, MapView, WorldMapModel } from "./mapGeometry";

export const ATLAS_PADDING_METERS = 96;
export const ATLAS_MAX_DIMENSION_PX = 3072;
export const MAP_DETAIL_VECTOR_WIDTH_M = 520;

export const ATLAS_AREA_FILL: Record<string, string> = {
  grass: "#88976f",
  plaza: "#c3baa5",
  water: "#789ca8",
  wood: "#708660",
  parking: "#a09d93",
  sports: "#809061",
  construction: "#b4a37e",
};

export const ATLAS_COLORS = {
  paper: "#d6ceb8",
  ink: "#232d4b",
  roadMajor: "#e8dfc9",
  roadMinor: "#ddd4be",
  roadCasing: "#73766f",
  path: "#eee5cf",
  graticule: "#a79e88",
  wall: "#827d70",
  waterLine: "#668f9e",
  buildingStroke: "#5d4038",
  orange: "#e57200",
  buildingSelected: "#d96f28",
  buildingRegistered: "#b8592c",
  buildingBrick: "#9c4a36",
  miniWater: "#426f80",
  miniArea: "#4f6246",
  miniBuilding: "#3f4a5e",
  miniRoadMajor: "#555a55",
  miniRoadMinor: "#68675e",
  mapPaperLight: "#e8dfc9",
  landmarkCore: "#ece2c9",
  landmarkMuted: "#687889",
  landmarkLabel: "#424d61",
  player: "#009fdf",
  minimapAreaFallback: "#b9b09d",
  minimapLandmarkMuted: "#5f6d78",
  parchment: "#f2ead6",
} as const;

const AREA_ORDER = ["grass", "wood", "sports", "parking", "plaza", "construction", "water"];
const FEATURE_BATCH_SIZE = 500;

export interface MapAtlasSpec {
  originX: number;
  originY: number;
  scale: number;
  widthPx: number;
  heightPx: number;
  padding: number;
}

export interface MapAtlasEntry {
  canvas: HTMLCanvasElement | null;
  spec: MapAtlasSpec;
  status: "rendering" | "ready" | "error";
  progress: number;
  renderMs: number;
  error: string | null;
  subscribe(listener: () => void): () => void;
}

export interface AtlasRenderStep {
  name: string;
  weight: number;
  run(): void;
}

export interface AtlasViewBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface AtlasViewport {
  width: number;
  height: number;
}

export interface AtlasBlit {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  dx: number;
  dy: number;
  dw: number;
  dh: number;
}

export function createAtlasSpec(
  model: WorldMapModel,
  padding = ATLAS_PADDING_METERS,
  maxDimensionPx = ATLAS_MAX_DIMENSION_PX,
): MapAtlasSpec {
  const contentW = Math.max(model.bounds.maxX - model.bounds.minX + padding * 2, 1);
  const contentH = Math.max(model.bounds.maxY - model.bounds.minY + padding * 2, 1);
  const scale = maxDimensionPx / Math.max(contentW, contentH);
  return {
    originX: model.bounds.minX - padding,
    originY: model.bounds.minY - padding,
    scale,
    widthPx: Math.max(1, Math.ceil(contentW * scale)),
    heightPx: Math.max(1, Math.ceil(contentH * scale)),
    padding,
  };
}

export function atlasLineBucket(line: Pick<MapFeature, "kind" | "width">): string {
  if (line.kind === "road") return (line.width ?? 0) >= 5.5 ? "road-major" : "road-minor";
  if (line.kind === "wall" || line.kind === "barrier") return "wall";
  return line.kind;
}

export function atlasBuildingFill(material: string | undefined, landmark: boolean): string {
  if (landmark) return "#a84f32";
  if (material === "white") return "#c8bfa9";
  if (material === "concrete") return "#85857e";
  if (material === "glass") return "#6e8390";
  if (material === "unknown") return "#8f6a56";
  return "#9c4a36";
}

function chunkSteps<T>(name: string, items: readonly T[], draw: (item: T) => void): AtlasRenderStep[] {
  const steps: AtlasRenderStep[] = [];
  for (let start = 0; start < items.length; start += FEATURE_BATCH_SIZE) {
    const batch = items.slice(start, start + FEATURE_BATCH_SIZE);
    steps.push({
      name,
      weight: batch.length,
      run() {
        for (const item of batch) draw(item);
      },
    });
  }
  return steps;
}

function featurePath(feature: MapFeature): string {
  return feature.overview || feature.detail;
}

function makePath(createPath: (d: string) => Path2D, d: string): Path2D | null {
  if (!d) return null;
  try {
    return createPath(d);
  } catch {
    return null;
  }
}

function fillFeature(
  ctx: CanvasRenderingContext2D,
  createPath: (d: string) => Path2D,
  feature: MapFeature,
  fill: string,
  alpha: number,
): void {
  const path = makePath(createPath, featurePath(feature));
  if (!path) return;
  ctx.globalAlpha = alpha;
  ctx.fillStyle = fill;
  ctx.fill(path, "evenodd");
  ctx.globalAlpha = 1;
}

function strokeFeature(
  ctx: CanvasRenderingContext2D,
  createPath: (d: string) => Path2D,
  feature: MapFeature,
  stroke: string,
  width: number,
  alpha: number,
): void {
  const path = makePath(createPath, featurePath(feature));
  if (!path) return;
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = stroke;
  ctx.lineWidth = width;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.stroke(path);
  ctx.globalAlpha = 1;
}

function roadWidths(line: MapFeature): { casing: number; core: number } {
  const major = atlasLineBucket(line) === "road-major";
  const nominal = line.width ?? (major ? 7 : 4.5);
  return {
    casing: nominal + (major ? 2.1 : 1.55),
    core: Math.max(nominal * (major ? 0.74 : 0.66), major ? 3.6 : 2.1),
  };
}

export function createAtlasRenderSteps(
  model: WorldMapModel,
  ctx: CanvasRenderingContext2D,
  createPath: (d: string) => Path2D = (d) => new Path2D(d),
): AtlasRenderStep[] {
  const areas = AREA_ORDER.flatMap((kind) => model.areas.filter((area) => area.kind === kind));
  const linesByBucket = new Map<string, MapFeature[]>();
  for (const line of model.lines) {
    const bucket = atlasLineBucket(line);
    const lines = linesByBucket.get(bucket) ?? [];
    lines.push(line);
    linesByBucket.set(bucket, lines);
  }
  const water = linesByBucket.get("water") ?? [];
  const walls = linesByBucket.get("wall") ?? [];
  const paths = linesByBucket.get("path") ?? [];
  const minorRoads = linesByBucket.get("road-minor") ?? [];
  const majorRoads = linesByBucket.get("road-major") ?? [];
  const roads = [...minorRoads, ...majorRoads];

  return [
    ...chunkSteps("areas", areas, (area) => {
      fillFeature(ctx, createPath, area, ATLAS_AREA_FILL[area.kind] ?? "#b9b09d", area.kind === "plaza" ? 0.9 : 0.96);
    }),
    ...chunkSteps("water-lines", water, (line) => {
      strokeFeature(ctx, createPath, line, ATLAS_COLORS.waterLine, Math.max((line.width ?? 3) * 0.82, 2), 0.9);
    }),
    ...chunkSteps("walls", walls, (line) => {
      strokeFeature(ctx, createPath, line, ATLAS_COLORS.wall, Math.max((line.width ?? 1) * 0.45, 0.72), 0.72);
    }),
    ...chunkSteps("paths", paths, (line) => {
      strokeFeature(ctx, createPath, line, ATLAS_COLORS.path, Math.max((line.width ?? 2) * 0.58, 1.05), 0.88);
    }),
    ...chunkSteps("road-casings", roads, (line) => {
      const widths = roadWidths(line);
      strokeFeature(ctx, createPath, line, ATLAS_COLORS.roadCasing, widths.casing, 0.9);
    }),
    ...chunkSteps("minor-roads", minorRoads, (line) => {
      strokeFeature(ctx, createPath, line, ATLAS_COLORS.roadMinor, roadWidths(line).core, 0.96);
    }),
    ...chunkSteps("major-roads", majorRoads, (line) => {
      strokeFeature(ctx, createPath, line, ATLAS_COLORS.roadMajor, roadWidths(line).core, 0.98);
    }),
    ...chunkSteps("buildings", model.buildings, (building) => {
      const path = makePath(createPath, featurePath(building));
      if (!path) return;
      ctx.fillStyle = atlasBuildingFill(building.material, Boolean(building.landmarkId));
      ctx.globalAlpha = 0.9;
      ctx.fill(path, "evenodd");
      ctx.strokeStyle = ATLAS_COLORS.buildingStroke;
      ctx.lineWidth = 0.42;
      ctx.globalAlpha = 0.48;
      ctx.stroke(path);
      ctx.globalAlpha = 1;
    }),
  ];
}

function paintAtlasBase(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D, spec: MapAtlasSpec): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = ATLAS_COLORS.paper;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(spec.scale, 0, 0, spec.scale, -spec.originX * spec.scale, -spec.originY * spec.scale);
}

const atlasCache = new WeakMap<WorldMapModel, MapAtlasEntry>();

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function getMapAtlas(model: WorldMapModel): MapAtlasEntry {
  const cached = atlasCache.get(model);
  if (cached) return cached;

  const listeners = new Set<() => void>();
  const spec = createAtlasSpec(model);
  const entry: MapAtlasEntry = {
    canvas: null,
    spec,
    status: "rendering",
    progress: 0,
    renderMs: 0,
    error: null,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  atlasCache.set(model, entry);

  const notify = () => {
    for (const listener of [...listeners]) listener();
  };

  if (typeof document === "undefined" || typeof Path2D === "undefined") {
    entry.status = "error";
    entry.error = "Canvas rasterization is unavailable";
    return entry;
  }

  try {
    const canvas = document.createElement("canvas");
    canvas.width = spec.widthPx;
    canvas.height = spec.heightPx;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("Could not create a 2D map atlas context");
    entry.canvas = canvas;
    paintAtlasBase(canvas, ctx, spec);

    const steps = createAtlasRenderSteps(model, ctx);
    const totalWeight = Math.max(
      steps.reduce((sum, step) => sum + step.weight, 0),
      1,
    );
    let index = 0;
    let completedWeight = 0;

    const runBatch = () => {
      if (entry.status !== "rendering") return;
      const started = performance.now();
      try {
        while (index < steps.length && performance.now() - started < 10) {
          const step = steps[index]!;
          step.run();
          completedWeight += step.weight;
          index += 1;
        }
      } catch (error) {
        entry.status = "error";
        entry.error = errorMessage(error);
        notify();
        return;
      }
      entry.renderMs += performance.now() - started;
      entry.progress = completedWeight / totalWeight;
      if (index >= steps.length) {
        entry.progress = 1;
        entry.status = "ready";
      } else {
        setTimeout(runBatch, 0);
      }
      notify();
    };
    setTimeout(runBatch, 0);
  } catch (error) {
    entry.status = "error";
    entry.error = errorMessage(error);
  }

  return entry;
}

export function useMapAtlas(model: WorldMapModel | null): MapAtlasEntry | null {
  const entry = model ? getMapAtlas(model) : null;
  const subscribe = useCallback(
    (listener: () => void) => entry?.subscribe(listener) ?? (() => {}),
    [entry],
  );
  return useSyncExternalStore(subscribe, () => entry, () => entry);
}

export function centeredMapView(centerX: number, centerY: number, radius: number, aspect = 1): AtlasViewBox {
  const w = radius * 2;
  const h = w * aspect;
  return { x: centerX - w / 2, y: centerY - h / 2, w, h };
}

export function mapViewHeight(view: Pick<MapView, "w">, viewport: AtlasViewport): number {
  return (view.w * Math.max(viewport.height, 1)) / Math.max(viewport.width, 1);
}

export function fitMapViewToViewport(model: WorldMapModel, viewport: AtlasViewport, padding = 80): MapView {
  const viewportAspect = Math.max(viewport.width, 1) / Math.max(viewport.height, 1);
  const bounds = model.focusBounds ?? model.bounds;
  const contentW = bounds.maxX - bounds.minX + padding * 2;
  const contentH = bounds.maxY - bounds.minY + padding * 2;
  const w = Math.max(contentW, contentH * viewportAspect);
  const h = w / viewportAspect;
  return {
    x: (bounds.minX + bounds.maxX) / 2 - w / 2,
    y: (bounds.minY + bounds.maxY) / 2 - h / 2,
    w,
  };
}

export function mapScaleForViewport(view: Pick<MapView, "w">, viewport: AtlasViewport): number {
  return Math.max(viewport.width, 1) / Math.max(view.w, 1);
}

export function projectMapPoint(
  x: number,
  y: number,
  view: Pick<MapView, "x" | "y" | "w">,
  viewport: AtlasViewport,
): { x: number; y: number } {
  const scale = mapScaleForViewport(view, viewport);
  return { x: (x - view.x) * scale, y: (y - view.y) * scale };
}

export function atlasBlitForView(spec: MapAtlasSpec, view: AtlasViewBox, viewport: AtlasViewport): AtlasBlit | null {
  if (view.w <= 0 || view.h <= 0 || viewport.width <= 0 || viewport.height <= 0) return null;
  const sourceX = (view.x - spec.originX) * spec.scale;
  const sourceY = (view.y - spec.originY) * spec.scale;
  const sourceW = view.w * spec.scale;
  const sourceH = view.h * spec.scale;
  if (sourceW <= 0 || sourceH <= 0) return null;

  const ratioX = viewport.width / sourceW;
  const ratioY = viewport.height / sourceH;
  const sx0 = Math.max(0, sourceX);
  const sy0 = Math.max(0, sourceY);
  const sx1 = Math.min(spec.widthPx, sourceX + sourceW);
  const sy1 = Math.min(spec.heightPx, sourceY + sourceH);
  if (sx1 <= sx0 || sy1 <= sy0) return null;

  return {
    sx: sx0,
    sy: sy0,
    sw: sx1 - sx0,
    sh: sy1 - sy0,
    dx: (sx0 - sourceX) * ratioX,
    dy: (sy0 - sourceY) * ratioY,
    dw: (sx1 - sx0) * ratioX,
    dh: (sy1 - sy0) * ratioY,
  };
}

export function drawAtlasCrop(
  target: HTMLCanvasElement,
  atlas: MapAtlasEntry,
  view: AtlasViewBox,
  viewport: AtlasViewport,
  pixelRatio = 1,
): void {
  const ratio = Math.max(pixelRatio, 0.5);
  const widthPx = Math.max(1, Math.round(viewport.width * ratio));
  const heightPx = Math.max(1, Math.round(viewport.height * ratio));
  if (target.width !== widthPx) target.width = widthPx;
  if (target.height !== heightPx) target.height = heightPx;
  const ctx = target.getContext("2d", { alpha: false });
  if (!ctx) return;

  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.fillStyle = ATLAS_COLORS.paper;
  ctx.fillRect(0, 0, viewport.width, viewport.height);
  if (!atlas.canvas || atlas.status === "error") return;

  const blit = atlasBlitForView(atlas.spec, view, viewport);
  if (!blit) return;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(atlas.canvas, blit.sx, blit.sy, blit.sw, blit.sh, blit.dx, blit.dy, blit.dw, blit.dh);
}
