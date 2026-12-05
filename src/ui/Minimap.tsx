import { useEffect, useMemo, useRef } from "react";
import { UVA } from "@/lib/interface";
import type { WorldSnapshot } from "@/types/world";
import {
  boundsAround,
  getWorldMapModel,
  intersectsBounds,
  playerArrowRotation,
  type MapFeature,
  type WorldMapModel,
} from "./mapGeometry";
import {
  ATLAS_AREA_FILL,
  ATLAS_COLORS,
  atlasBuildingFill,
  atlasLineBucket,
  centeredMapView,
  drawAtlasCrop,
  useMapAtlas,
} from "./map-atlas";

export interface MinimapPlayer {
  x: number;
  z: number;
  yaw: number;
}

export interface MinimapProps {
  world: WorldSnapshot | null;
  player: MinimapPlayer | null;
  discovered: string[];
  tile?: string;
  onOpenMap?: () => void;
}

const SIZE = 148;
const RADIUS_M = 190;

const LINE_STYLE: Record<string, { stroke: string; width: number; opacity?: number }> = {
  road: { stroke: ATLAS_COLORS.roadMinor, width: 2.4, opacity: 0.92 },
  path: { stroke: ATLAS_COLORS.path, width: 1.1, opacity: 0.82 },
  wall: { stroke: ATLAS_COLORS.wall, width: 0.85, opacity: 0.7 },
  barrier: { stroke: ATLAS_COLORS.wall, width: 0.85, opacity: 0.7 },
  water: { stroke: ATLAS_COLORS.waterLine, width: 1.9, opacity: 0.9 },
};

const COMPASS_TICKS = [
  { id: "east", x1: SIZE - 6, y1: SIZE / 2, x2: SIZE - 12, y2: SIZE / 2 },
  { id: "south", x1: SIZE / 2, y1: SIZE - 6, x2: SIZE / 2, y2: SIZE - 12 },
  { id: "west", x1: 6, y1: SIZE / 2, x2: 12, y2: SIZE / 2 },
] as const;

const detailPathCache = new WeakMap<MapFeature, Path2D>();

function detailPath(feature: MapFeature): Path2D | null {
  if (!feature.detail) return null;
  let path = detailPathCache.get(feature);
  if (!path) {
    path = new Path2D(feature.detail);
    detailPathCache.set(feature, path);
  }
  return path;
}

function strokeDetail(
  ctx: CanvasRenderingContext2D,
  feature: MapFeature,
  stroke: string,
  widthPx: number,
  scale: number,
  opacity: number,
): void {
  const path = detailPath(feature);
  if (!path) return;
  ctx.globalAlpha = opacity;
  ctx.strokeStyle = stroke;
  ctx.lineWidth = widthPx / scale;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.stroke(path);
  ctx.globalAlpha = 1;
}

function drawMinimapVectorDetail(
  canvas: HTMLCanvasElement,
  model: WorldMapModel,
  centerX: number,
  centerY: number,
): void {
  if (typeof Path2D === "undefined") return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const scale = SIZE / (RADIUS_M * 2);
  const nearby = boundsAround(centerX, centerY, RADIUS_M + 42);
  ctx.save();
  ctx.beginPath();
  ctx.arc(SIZE / 2, SIZE / 2, SIZE / 2 - 2, 0, Math.PI * 2);
  ctx.clip();
  ctx.translate(SIZE / 2, SIZE / 2);
  ctx.scale(scale, scale);
  ctx.translate(-centerX, -centerY);

  const lines = model.lines.filter((feature) => intersectsBounds(feature.bbox, nearby, 8));
  for (const line of lines) {
    if (line.kind === "water") strokeDetail(ctx, line, ATLAS_COLORS.waterLine, 2, scale, 0.8);
  }
  for (const line of lines) {
    if (line.kind === "wall" || line.kind === "barrier") strokeDetail(ctx, line, ATLAS_COLORS.wall, 0.85, scale, 0.58);
  }
  for (const line of lines) {
    if (line.kind === "path") strokeDetail(ctx, line, ATLAS_COLORS.path, 1.35, scale, 0.76);
  }
  for (const line of lines) {
    if (line.kind === "road") {
      const major = atlasLineBucket(line) === "road-major";
      strokeDetail(ctx, line, ATLAS_COLORS.roadCasing, major ? 4.7 : 3.5, scale, 0.76);
    }
  }
  for (const line of lines) {
    if (line.kind === "road") {
      const major = atlasLineBucket(line) === "road-major";
      strokeDetail(ctx, line, major ? ATLAS_COLORS.roadMajor : ATLAS_COLORS.roadMinor, major ? 3 : 2.05, scale, 0.94);
    }
  }
  for (const building of model.buildings) {
    if (!intersectsBounds(building.bbox, nearby)) continue;
    const path = detailPath(building);
    if (!path) continue;
    ctx.globalAlpha = 0.32;
    ctx.fillStyle = atlasBuildingFill(building.material, Boolean(building.landmarkId));
    ctx.fill(path, "evenodd");
    ctx.globalAlpha = 0.72;
    ctx.strokeStyle = ATLAS_COLORS.buildingStroke;
    ctx.lineWidth = 0.72 / scale;
    ctx.stroke(path);
    ctx.globalAlpha = 1;
  }
  ctx.restore();
}

export function Minimap({ world, player, discovered, tile, onOpenMap }: MinimapProps) {
  const model = useMemo(() => (world ? getWorldMapModel(world) : null), [world]);
  const atlas = useMapAtlas(model);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const centerX = player?.x ?? (model ? (model.bounds.minX + model.bounds.maxX) / 2 : 0);
  const centerY = player ? player.z : model ? (model.bounds.minY + model.bounds.maxY) / 2 : 0;
  const scale = SIZE / (RADIUS_M * 2);
  const tx = SIZE / 2 - centerX * scale;
  const ty = SIZE / 2 - centerY * scale;
  const atlasStatus = atlas?.status ?? "missing";
  const atlasProgress = atlas?.progress ?? 0;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !atlas || atlas.status === "error") return;
    const pixelRatio = typeof window === "undefined" ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    drawAtlasCrop(
      canvas,
      atlas,
      centeredMapView(centerX, centerY, RADIUS_M),
      { width: SIZE, height: SIZE },
      pixelRatio,
    );
    if (model) drawMinimapVectorDetail(canvas, model, centerX, centerY);
  }, [atlas, atlasStatus, atlasProgress, model, centerX, centerY]);

  const vectorFallback = atlas?.status === "error";
  const visible = useMemo(() => {
    if (!model || !vectorFallback) return { areas: [], lines: [], buildings: [] };
    const nearby = boundsAround(centerX, centerY, RADIUS_M + 45);
    return {
      areas: model.areas.filter((feature) => intersectsBounds(feature.bbox, nearby)),
      lines: model.lines.filter((feature) => intersectsBounds(feature.bbox, nearby, 6)),
      buildings: model.buildings.filter((feature) => intersectsBounds(feature.bbox, nearby)),
    };
  }, [model, vectorFallback, centerX, centerY]);

  const projectX = (x: number) => SIZE / 2 + (x - centerX) * scale;
  const projectY = (y: number) => SIZE / 2 + (y - centerY) * scale;
  const landmarks = (model?.landmarks ?? []).filter((landmark) => {
    if (landmark.hidden && !discovered.includes(landmark.id)) return false;
    const dx = landmark.x - centerX;
    const dy = landmark.y - centerY;
    return dx * dx + dy * dy <= (RADIUS_M + 30) ** 2;
  });

  return (
    <button
      type="button"
      onClick={onOpenMap}
      aria-label="Open Grounds map"
      title="Open Grounds map"
      className="press relative block h-24 w-24 overflow-hidden rounded-full border border-border bg-map-paper shadow-hud outline-none transition-colors hover:border-border-strong focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-ring sm:h-32 sm:w-32"
    >
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" aria-hidden="true" />
      <svg width="100%" height="100%" viewBox={`0 0 ${SIZE} ${SIZE}`} className="absolute inset-0 block" role="img" aria-hidden="true">
        <defs>
          <clipPath id="minimap-clip">
            <circle cx={SIZE / 2} cy={SIZE / 2} r={SIZE / 2 - 2} />
          </clipPath>
          <radialGradient id="minimap-vignette" cx="50%" cy="50%" r="50%">
            <stop offset="72%" stopColor={UVA.ink} stopOpacity={0} />
            <stop offset="100%" stopColor={UVA.ink} stopOpacity={0.24} />
          </radialGradient>
        </defs>
        <g clipPath="url(#minimap-clip)">
          {vectorFallback && tile ? (
            <image href={tile} x={0} y={0} width={SIZE} height={SIZE} preserveAspectRatio="xMidYMid slice" opacity={0.35} />
          ) : null}
          {vectorFallback ? (
            <g transform={`matrix(${scale} 0 0 ${scale} ${tx} ${ty})`}>
              {visible.areas.map((area) => (
                <path
                  key={area.id}
                  d={area.detail}
                  fill={ATLAS_AREA_FILL[area.kind] ?? ATLAS_COLORS.minimapAreaFallback}
                  fillRule="evenodd"
                  opacity={area.kind === "plaza" ? 0.9 : 0.96}
                />
              ))}
              {visible.lines.map((line) => {
                const style = LINE_STYLE[line.kind] ?? LINE_STYLE.path!;
                return (
                  <path
                    key={line.id}
                    d={line.detail}
                    fill="none"
                    stroke={style.stroke}
                    strokeWidth={style.width}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    opacity={style.opacity}
                    vectorEffect="non-scaling-stroke"
                  />
                );
              })}
              {visible.buildings.map((building) => (
                <path
                  key={building.id}
                  d={building.detail}
                  fill={atlasBuildingFill(building.material, Boolean(building.landmarkId))}
                  fillRule="evenodd"
                  stroke={ATLAS_COLORS.buildingStroke}
                  strokeWidth={0.45}
                  vectorEffect="non-scaling-stroke"
                  opacity={0.92}
                />
              ))}
            </g>
          ) : null}
          {landmarks.map((landmark) => {
            const found = discovered.includes(landmark.id);
            const core = landmark.category === "core";
            const size = core ? 3.4 : 2.2;
            const x = projectX(landmark.x);
            const y = projectY(landmark.y);
            return (
              <rect
                key={landmark.id}
                x={x - size / 2}
                y={y - size / 2}
                width={size}
                height={size}
                transform={`rotate(45 ${x} ${y})`}
                fill={found ? ATLAS_COLORS.orange : core ? ATLAS_COLORS.parchment : ATLAS_COLORS.minimapLandmarkMuted}
                stroke={ATLAS_COLORS.ink}
                strokeWidth={0.7}
                opacity={found || core ? 0.98 : 0.72}
              />
            );
          })}
          {player ? (
            <g transform={`translate(${SIZE / 2} ${SIZE / 2}) rotate(${playerArrowRotation(player.yaw)})`}>
              <path d="M0 -7.2 L5 5.4 L0 2.8 L-5 5.4 Z" fill={ATLAS_COLORS.player} stroke={ATLAS_COLORS.ink} strokeWidth={1.25} />
            </g>
          ) : null}
          <circle cx={SIZE / 2} cy={SIZE / 2} r={SIZE / 2 - 2} fill="url(#minimap-vignette)" pointerEvents="none" />
        </g>
        <circle cx={SIZE / 2} cy={SIZE / 2} r={SIZE / 2 - 1.5} fill="none" stroke={UVA.ink} strokeOpacity={0.78} strokeWidth={2.4} />
        <circle cx={SIZE / 2} cy={SIZE / 2} r={SIZE / 2 - 4} fill="none" stroke={UVA.parchment} strokeOpacity={0.18} strokeWidth={1} />
        {COMPASS_TICKS.map((tick) => (
          <line
            key={tick.id}
            x1={tick.x1}
            y1={tick.y1}
            x2={tick.x2}
            y2={tick.y2}
            stroke={ATLAS_COLORS.ink}
            strokeWidth={1.6}
            strokeLinecap="round"
            opacity={0.66}
          />
        ))}
        <text
          x={SIZE / 2}
          y={15}
          textAnchor="middle"
          fontSize={9}
          fontWeight={700}
          fill={ATLAS_COLORS.ink}
          style={{ fontFamily: "var(--font-sans)" }}
        >
          N
        </text>
      </svg>
    </button>
  );
}
