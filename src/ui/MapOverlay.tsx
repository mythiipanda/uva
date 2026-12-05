import { Crosshair, MapPin, Minus, Plus, Search } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/motion/button";
import { useInterface } from "@/lib/context";
import { useInterfaceStore } from "@/lib/store";
import { cn } from "@/lib/utils";
import type { WorldLandmark } from "@/types/world";
import { PanelChrome } from "./PanelChrome";
import { TextInput } from "./controls";
import {
  getWorldMapModel,
  intersectsBounds,
  playerArrowRotation,
  viewBounds,
  type MapFeature,
  type MapView,
} from "./mapGeometry";
import {
  ATLAS_AREA_FILL,
  ATLAS_COLORS,
  MAP_DETAIL_VECTOR_WIDTH_M,
  atlasBuildingFill,
  atlasLineBucket,
  drawAtlasCrop,
  fitMapViewToViewport,
  mapScaleForViewport,
  mapViewHeight,
  projectMapPoint,
  useMapAtlas,
} from "./map-atlas";
import { collectMapLabels, type MapLabel } from "./mapLabels";

const AREA_ORDER = ["grass", "wood", "sports", "parking", "plaza", "construction", "water"];
const LINE_ORDER = ["water", "wall", "path", "road-minor", "road-major"];

const CATEGORY_LABEL: Record<WorldLandmark["category"], string> = {
  core: "The Lawn",
  academic: "Academics",
  athletics: "Athletics",
  "student-life": "Student life",
  memorial: "Memorials",
  nature: "Nature",
};

function buildingFill(building: MapFeature, discovered: readonly string[], selected: string | null): string {
  if (building.landmarkId) {
    if (building.landmarkId === selected) return ATLAS_COLORS.buildingSelected;
    if (discovered.includes(building.landmarkId)) return ATLAS_COLORS.buildingRegistered;
  }
  return atlasBuildingFill(building.material, Boolean(building.landmarkId));
}

function niceScaleMeters(metersPerPixel: number): number {
  const target = metersPerPixel * 88;
  const options = [25, 50, 100, 200, 500, 1000, 2000];
  return options.reduce((best, next) => (Math.abs(next - target) < Math.abs(best - target) ? next : best), options[0]!);
}

function collectGraticule(view: MapView, viewHeight: number): { verticals: number[]; horizontals: number[] } {
  const steps = [25, 50, 100, 250, 500, 1000, 2000];
  const step = steps.find((candidate) => view.w / candidate <= 8) ?? 2000;
  const verticals: number[] = [];
  const horizontals: number[] = [];
  for (let x = Math.ceil(view.x / step) * step; x <= view.x + view.w; x += step) verticals.push(x);
  for (let y = Math.ceil(view.y / step) * step; y <= view.y + viewHeight; y += step) horizontals.push(y);
  return { verticals, horizontals };
}

function cartographicLabelFill(tier: MapLabel["tier"]): string {
  if (tier === "water") return ATLAS_COLORS.miniWater;
  if (tier === "area") return ATLAS_COLORS.miniArea;
  if (tier === "building") return ATLAS_COLORS.miniBuilding;
  if (tier === "major-road") return ATLAS_COLORS.miniRoadMajor;
  return ATLAS_COLORS.miniRoadMinor;
}

export function MapOverlay() {
  const { send } = useInterface();
  const world = useInterfaceStore((s) => s.world);
  const discovered = useInterfaceStore((s) => s.discoveredLandmarks);
  const playerPos = useInterfaceStore((s) => s.playerPos);
  const closeOverlay = useInterfaceStore((s) => s.closeOverlay);
  const model = useMemo(() => (world ? getWorldMapModel(world) : null), [world]);
  const atlas = useMapAtlas(model);

  const [view, setView] = useState<MapView | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [viewport, setViewport] = useState({ width: 720, height: 480 });
  const drag = useRef<{ x: number; y: number; vx: number; vy: number; scale: number; w: number } | null>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const rasterRef = useRef<HTMLCanvasElement>(null);

  const home = useMemo(() => (model ? fitMapViewToViewport(model, viewport) : null), [model, viewport]);
  const current = useMemo(
    () => view ?? home ?? { x: -500, y: -500, w: 1000 },
    [view, home],
  );
  const viewH = mapViewHeight(current, viewport);
  const scale = mapScaleForViewport(current, viewport);
  const metersPerPixel = current.w / Math.max(viewport.width, 1);
  const detailed = current.w < MAP_DETAIL_VECTOR_WIDTH_M;
  const atlasStatus = atlas?.status ?? "missing";
  const atlasProgress = atlas?.progress ?? 0;

  useEffect(() => {
    const element = frameRef.current;
    if (!element) return;
    const measure = () => {
      const rect = element.getBoundingClientRect();
      const width = Math.max(rect.width, 1);
      const height = Math.max(rect.height, 1);
      setViewport((previous) =>
        Math.abs(previous.width - width) < 0.5 && Math.abs(previous.height - height) < 0.5
          ? previous
          : { width, height },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = rasterRef.current;
    if (!canvas || !atlas || atlas.status === "error") return;
    const pixelRatio = typeof window === "undefined" ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    drawAtlasCrop(
      canvas,
      atlas,
      { x: current.x, y: current.y, w: current.w, h: viewH },
      viewport,
      pixelRatio,
    );
  }, [atlas, atlasStatus, atlasProgress, current.x, current.y, current.w, viewH, viewport]);

  const zoom = useCallback(
    (factor: number, anchor?: { x: number; y: number }) => {
      const viewportAspect = Math.max(viewport.width, 1) / Math.max(viewport.height, 1);
      const outerW = model
        ? Math.max(
            model.bounds.maxX - model.bounds.minX + 160,
            (model.bounds.maxY - model.bounds.minY + 160) * viewportAspect,
          )
        : 1000;
      const maxW = Math.max((home?.w ?? 1000) * 1.15, outerW);
      const nextW = Math.min(Math.max(current.w / factor, 70), maxW);
      if (Math.abs(nextW - current.w) < 0.001) return;
      const px = anchor?.x ?? viewport.width / 2;
      const py = anchor?.y ?? viewport.height / 2;
      const anchorWorldX = current.x + px / scale;
      const anchorWorldY = current.y + py / scale;
      const nextScale = Math.max(viewport.width, 1) / nextW;
      setView({
        x: anchorWorldX - px / nextScale,
        y: anchorWorldY - py / nextScale,
        w: nextW,
      });
    },
    [current, home, model, scale, viewport],
  );

  const onPointerDown = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      if (e.button !== 0) return;
      drag.current = { x: e.clientX, y: e.clientY, vx: current.x, vy: current.y, scale, w: current.w };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    [current, scale],
  );
  const onPointerMove = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      const d = drag.current;
      if (!d) return;
      setView({
        x: d.vx - (e.clientX - d.x) / d.scale,
        y: d.vy - (e.clientY - d.y) / d.scale,
        w: d.w,
      });
    },
    [],
  );
  const endDrag = useCallback(() => {
    drag.current = null;
  }, []);
  const onWheel = useCallback(
    (e: React.WheelEvent<SVGSVGElement>) => {
      const rect = e.currentTarget.getBoundingClientRect();
      zoom(e.deltaY > 0 ? 1 / 1.2 : 1.2, { x: e.clientX - rect.left, y: e.clientY - rect.top });
    },
    [zoom],
  );

  const flyTo = useCallback(
    (landmark: { id: string; x: number; y: number }) => {
      setSelected(landmark.id);
      const w = Math.min(current.w, 260);
      const h = mapViewHeight({ w }, viewport);
      setView({ x: landmark.x - w / 2, y: landmark.y - h / 2, w });
    },
    [current.w, viewport],
  );

  const goHome = useCallback(() => {
    if (home) setView(home);
  }, [home]);

  const visibleLandmarks = useMemo(
    () => (model?.landmarks ?? []).filter((l) => !l.hidden || discovered.includes(l.id)),
    [model, discovered],
  );
  const sortedLandmarks = useMemo(
    () =>
      [...visibleLandmarks].sort((a, b) => {
        if ((a.category === "core") !== (b.category === "core")) return a.category === "core" ? -1 : 1;
        return a.name.localeCompare(b.name);
      }),
    [visibleLandmarks],
  );
  const filteredLandmarks = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return sortedLandmarks;
    return sortedLandmarks.filter((landmark) =>
      `${landmark.name} ${CATEGORY_LABEL[landmark.category]}`.toLowerCase().includes(needle),
    );
  }, [query, sortedLandmarks]);
  const selectedLandmark = visibleLandmarks.find((l) => l.id === selected) ?? null;
  const selectedBuilding = useMemo(
    () => model?.buildings.find((building) => building.landmarkId === selected) ?? null,
    [model, selected],
  );

  const detailFeatures = useMemo(() => {
    if (!model || !detailed) return { lines: [], buildings: [] };
    const bounds = viewBounds(current, viewH / current.w, 60);
    const lineRank = (line: MapFeature) => LINE_ORDER.indexOf(atlasLineBucket(line));
    return {
      lines: model.lines
        .filter((feature) => feature.kind !== "path" && intersectsBounds(feature.bbox, bounds, 12))
        .sort((a, b) => lineRank(a) - lineRank(b)),
      buildings: model.buildings.filter((feature) => intersectsBounds(feature.bbox, bounds)),
    };
  }, [model, detailed, current, viewH]);

  const cartographicLabels = useMemo(() => {
    if (!model) return [];
    const reserved = [];
    for (const landmark of visibleLandmarks) {
      const isSelected = landmark.id === selected;
      const major = landmark.id === "rotunda" || landmark.id === "the-lawn";
      const core = landmark.category === "core";
      const showLabel = isSelected || major || (core && current.w < 1550) || current.w < 850;
      if (!showLabel) continue;
      const point = projectMapPoint(landmark.x, landmark.y, current, viewport);
      if (point.x < -90 || point.x > viewport.width + 90 || point.y < -60 || point.y > viewport.height + 60) continue;
      const fontSize = major || isSelected ? 11.5 : 10.5;
      reserved.push({
        x: point.x,
        y: point.y - (major ? 5.6 : core ? 4.7 : 3.8) - 10,
        width: landmark.name.length * fontSize * 0.58 + 12,
        height: fontSize + 8,
      });
    }
    return collectMapLabels(model, current, viewH, viewport, reserved);
  }, [model, visibleLandmarks, selected, current, viewH, viewport]);

  const unit = metersPerPixel;
  const scaleMeters = niceScaleMeters(metersPerPixel);
  const total = (model?.landmarks ?? []).filter((l) => !l.hidden).length;
  const geographyTransform = `matrix(${scale} 0 0 ${scale} ${-current.x * scale} ${-current.y * scale})`;
  const graticule = useMemo(() => collectGraticule(current, viewH), [current, viewH]);

  const renderLine = (line: MapFeature) => {
    const bucket = atlasLineBucket(line);
    const width =
      bucket === "road-major"
        ? Math.max((line.width ?? 7) * 0.74, 2.2 * unit)
        : bucket === "road-minor"
          ? Math.max((line.width ?? 4.5) * 0.66, 1.5 * unit)
          : bucket === "water"
            ? Math.max((line.width ?? 3) * 0.82, 1.5 * unit)
            : bucket === "path"
              ? Math.max((line.width ?? 2) * 0.58, 0.75 * unit)
              : Math.max(0.65 * unit, 0.45);
    const stroke =
      bucket === "road-major"
        ? ATLAS_COLORS.roadMajor
        : bucket === "road-minor"
          ? ATLAS_COLORS.roadMinor
          : bucket === "water"
            ? ATLAS_COLORS.waterLine
            : bucket === "path"
              ? ATLAS_COLORS.path
              : ATLAS_COLORS.wall;
    return (
      <path
        key={line.id}
        d={line.detail}
        fill="none"
        stroke={stroke}
        strokeWidth={width}
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity={bucket === "path" || bucket === "wall" ? 0.78 : 0.94}
      />
    );
  };

  return (
    <PanelChrome
      title="Grounds map"
      onClose={closeOverlay}
      size="xl"
      panelClassName="h-[min(45rem,100%)]"
    >
      {!model ? (
        <p className="py-16 text-center text-sm text-muted-foreground">Map data is still loading.</p>
      ) : (
        <div className="flex h-full min-h-0 flex-col gap-4 md:grid md:grid-cols-[minmax(0,1fr)_18rem]">
          <div ref={frameRef} className="relative min-h-64 flex-1 overflow-hidden rounded-hud border border-uva-ink/25 bg-map-paper md:min-h-0">
            <canvas ref={rasterRef} className="absolute inset-0 h-full w-full" aria-hidden="true" />
            {atlasStatus === "rendering" ? (
              <div className="absolute inset-x-0 top-0 h-0.5 bg-uva-ink/10" aria-hidden="true">
                <div
                  className="h-full origin-left bg-primary transition-transform"
                  style={{ transform: `scaleX(${Math.max(0.04, atlasProgress)})` }}
                />
              </div>
            ) : null}
            <svg
              className="absolute inset-0 h-full w-full cursor-grab select-none active:cursor-grabbing"
              viewBox={`0 0 ${viewport.width} ${viewport.height}`}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              onWheel={onWheel}
              role="img"
              aria-label="Map of the Grounds"
              style={{ touchAction: "none" }}
            >
              <rect x={0} y={0} width={viewport.width} height={viewport.height} fill="transparent" />

              <g transform={geographyTransform} opacity={0.34} pointerEvents="none">
                {graticule.verticals.map((x) => (
                  <path
                    key={`graticule-x-${x}`}
                    d={`M${x} ${current.y}L${x} ${current.y + viewH}`}
                    stroke={ATLAS_COLORS.graticule}
                    strokeWidth={0.7}
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
                {graticule.horizontals.map((y) => (
                  <path
                    key={`graticule-y-${y}`}
                    d={`M${current.x} ${y}L${current.x + current.w} ${y}`}
                    stroke={ATLAS_COLORS.graticule}
                    strokeWidth={0.7}
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
              </g>

              <g transform={geographyTransform}>
                {detailed ? (
                  <>
                    {detailFeatures.lines.map(renderLine)}
                    {detailFeatures.buildings.map((building) => (
                      <path
                        key={building.id}
                        d={building.detail}
                        fill={buildingFill(building, discovered, selected)}
                        fillRule="evenodd"
                        stroke={ATLAS_COLORS.buildingStroke}
                        strokeWidth={Math.max(0.45 * unit, 0.28)}
                        opacity={0.95}
                      />
                    ))}
                  </>
                ) : null}
                {atlasStatus === "error" && !detailed ? (
                  <>
                    {AREA_ORDER.map((kind) =>
                      model.overview.areas[kind] ? (
                        <path
                          key={kind}
                          d={model.overview.areas[kind]}
                          fill={ATLAS_AREA_FILL[kind]}
                          fillRule="evenodd"
                          opacity={kind === "plaza" ? 0.9 : 0.96}
                        />
                      ) : null,
                    )}
                    {LINE_ORDER.map((bucket) => {
                      const d = model.overview.lines[bucket];
                      if (!d) return null;
                      const width = bucket === "road-major" ? 5.2 : bucket === "road-minor" ? 3 : bucket === "water" ? 2.6 : bucket === "path" ? 1.15 : 0.75;
                      const stroke =
                        bucket === "road-major"
                          ? ATLAS_COLORS.roadMajor
                          : bucket === "road-minor"
                            ? ATLAS_COLORS.roadMinor
                            : bucket === "water"
                              ? ATLAS_COLORS.waterLine
                              : bucket === "path"
                                ? ATLAS_COLORS.path
                                : ATLAS_COLORS.wall;
                      return (
                        <path
                          key={bucket}
                          d={d}
                          fill="none"
                          stroke={stroke}
                          strokeWidth={Math.max(width, unit)}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          opacity={bucket === "path" || bucket === "wall" ? 0.72 : 0.9}
                        />
                      );
                    })}
                    {model.overview.buildings ? (
                      <path d={model.overview.buildings} fill={ATLAS_COLORS.buildingBrick} fillRule="evenodd" opacity={0.82} />
                    ) : null}
                    {model.buildings.filter((building) => building.landmarkId).map((building) => (
                      <path
                        key={building.id}
                        d={building.overview}
                        fill={buildingFill(building, discovered, selected)}
                        fillRule="evenodd"
                        opacity={0.92}
                      />
                    ))}
                  </>
                ) : null}
                {selectedBuilding ? (
                  <path
                    d={selectedBuilding.detail}
                    fill={ATLAS_COLORS.orange}
                    fillRule="evenodd"
                    opacity={0.24}
                    stroke={ATLAS_COLORS.orange}
                    strokeWidth={Math.max(1.8 * unit, 0.6)}
                  />
                ) : null}
              </g>

              {cartographicLabels.map((label) => (
                <text
                  key={label.key}
                  x={label.x}
                  y={label.y}
                  textAnchor="middle"
                  fontSize={label.fontSize}
                  fontWeight={label.weight}
                  fontStyle={label.italic ? "italic" : undefined}
                  letterSpacing={label.letterSpacing}
                  fill={cartographicLabelFill(label.tier)}
                  stroke={ATLAS_COLORS.mapPaperLight}
                  strokeWidth={label.tier === "major-road" || label.tier === "area" ? 3 : 2.4}
                  paintOrder="stroke"
                  style={{ fontFamily: "var(--font-sans)", textTransform: label.uppercase ? "uppercase" : undefined }}
                  pointerEvents="none"
                  opacity={label.opacity}
                >
                  {label.text}
                </text>
              ))}

              {visibleLandmarks.map((landmark) => {
                const found = discovered.includes(landmark.id);
                const isSelected = landmark.id === selected;
                const major = landmark.id === "rotunda" || landmark.id === "the-lawn";
                const core = landmark.category === "core";
                const showLabel = isSelected || major || (core && current.w < 1550) || current.w < 850;
                const radius = major ? 5.6 : core ? 4.7 : 3.8;
                const point = projectMapPoint(landmark.x, landmark.y, current, viewport);
                if (point.x < -90 || point.x > viewport.width + 90 || point.y < -60 || point.y > viewport.height + 60) return null;
                return (
                  <g
                    key={landmark.id}
                    transform={`translate(${point.x} ${point.y})`}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      flyTo(landmark);
                    }}
                    className="cursor-pointer"
                    aria-hidden="true"
                  >
                    <circle r={14} fill="transparent" />
                    <rect
                      x={-radius}
                      y={-radius}
                      width={radius * 2}
                      height={radius * 2}
                      transform="rotate(45)"
                      fill={found ? ATLAS_COLORS.orange : isSelected ? ATLAS_COLORS.parchment : core ? ATLAS_COLORS.landmarkCore : ATLAS_COLORS.landmarkMuted}
                      stroke={ATLAS_COLORS.ink}
                      strokeWidth={1}
                      opacity={found || core || isSelected ? 0.98 : 0.78}
                    />
                    {showLabel ? (
                      <text
                        y={-radius - 6}
                        textAnchor="middle"
                        fontSize={major || isSelected ? 11.5 : 10.5}
                        fontWeight={major || isSelected ? 700 : 600}
                        fill={found ? ATLAS_COLORS.ink : ATLAS_COLORS.landmarkLabel}
                        stroke={ATLAS_COLORS.mapPaperLight}
                        strokeWidth={3}
                        paintOrder="stroke"
                        style={{ fontFamily: "var(--font-sans)" }}
                        pointerEvents="none"
                      >
                        {landmark.name}
                      </text>
                    ) : null}
                  </g>
                );
              })}

              {playerPos ? (() => {
                const point = projectMapPoint(playerPos.x, playerPos.z, current, viewport);
                return (
                  <g transform={`translate(${point.x} ${point.y}) rotate(${playerArrowRotation(playerPos.yaw)})`}>
                    <circle r={9} fill={ATLAS_COLORS.player} fillOpacity={0.2} />
                    <path
                      d="M0 -7 L4.8 5.2 L0 2.8 L-4.8 5.2 Z"
                      fill={ATLAS_COLORS.player}
                      stroke={ATLAS_COLORS.ink}
                      strokeWidth={1.1}
                    />
                  </g>
                );
              })() : null}
            </svg>

            <div className="absolute left-3 top-3 grid h-10 w-10 place-items-center rounded-control border border-uva-ink/20 bg-map-paper-light/85 text-uva-ink backdrop-blur-sm" aria-hidden="true">
              <span className="text-xs font-bold leading-none">N</span>
              <span className="-mt-1 h-2.5 w-px bg-primary" />
            </div>

            <div className="absolute bottom-3 left-3 rounded-control border border-uva-ink/15 bg-map-paper-light/85 px-2 py-1 text-xs font-semibold tabular-nums text-uva-ink backdrop-blur-sm" aria-hidden="true">
              <div className="mb-1 h-px bg-uva-ink/75" style={{ width: `${scaleMeters / metersPerPixel}px` }} />
              {scaleMeters} m
            </div>

            <div className="absolute bottom-3 right-3 flex overflow-hidden rounded-control border border-border bg-uva-ink/80 backdrop-blur-md">
              {[
                { icon: Plus, label: "Zoom in", onClick: () => zoom(1.4) },
                { icon: Minus, label: "Zoom out", onClick: () => zoom(1 / 1.4) },
                { icon: Crosshair, label: "Show whole Grounds", onClick: goHome },
              ].map(({ icon: Icon, label, onClick }) => (
                <button
                  key={label}
                  type="button"
                  onClick={onClick}
                  aria-label={label}
                  className="press inline-flex h-10 w-10 items-center justify-center border-r border-border text-foreground transition-colors last:border-r-0 hover:bg-foreground/10"
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </button>
              ))}
            </div>
          </div>

          <aside className="relative z-10 flex max-h-72 min-h-0 flex-col md:max-h-none">
            <div className="flex items-end justify-between gap-3 border-b border-border pb-3">
              <div>
                <h3 className="text-sm font-semibold text-foreground">Grounds register</h3>
                <p className="mt-1 text-xs text-muted-foreground">Choose a place to center the map. The Grounds keep moving while you browse.</p>
              </div>
              <p className="shrink-0 text-xs tabular-nums text-muted-foreground">
                <span className="font-semibold text-foreground">{discovered.length}</span>/{total} registered
              </p>
            </div>

            <div className="relative mt-3">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <TextInput
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search the register"
                aria-label="Search the Grounds register"
                className="pl-9"
              />
            </div>

            <ul className="scroll-gutter mt-1 min-h-0 flex-1" aria-label="Landmark results">
              {filteredLandmarks.length === 0 ? (
                <li className="flex h-32 flex-col items-center justify-center gap-2 border-b border-border/60 px-4 text-center">
                  <Search className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                  <div>
                    <p className="text-sm font-medium text-foreground">No places by that name.</p>
                    <p className="mt-1 text-xs text-muted-foreground">Try Rotunda or Beta Bridge.</p>
                  </div>
                </li>
              ) : null}
              {filteredLandmarks.map((landmark) => {
                const found = discovered.includes(landmark.id);
                const isSelected = landmark.id === selected;
                return (
                  <li key={landmark.id}>
                    <button
                      type="button"
                      onClick={() => flyTo(landmark)}
                      className={cn(
                        "flex min-h-14 w-full items-center gap-3 border-b border-border/60 px-2 py-2 text-left transition-colors hover:bg-foreground/5",
                        isSelected && "bg-primary/10",
                      )}
                    >
                      <span
                        className={cn(
                          "h-2.5 w-2.5 shrink-0 rotate-45 border",
                          found
                            ? "border-primary bg-primary"
                            : isSelected
                              ? "border-primary bg-transparent"
                              : "border-muted-foreground/45 bg-transparent",
                        )}
                        aria-hidden="true"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-foreground">{landmark.name}</span>
                        <span className="mt-0.5 block text-xs text-muted-foreground">
                          {CATEGORY_LABEL[landmark.category]} · {found ? "Registered" : "Unregistered"}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>

            {selectedLandmark ? (
              <div className="mt-3 shrink-0 border-t border-border pt-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-base font-semibold text-foreground">{selectedLandmark.name}</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {CATEGORY_LABEL[selectedLandmark.category]} · {discovered.includes(selectedLandmark.id) ? "Registered" : "Unregistered"}
                    </p>
                  </div>
                  <span
                    className={cn(
                      "mt-1 h-2.5 w-2.5 shrink-0 rotate-45 border",
                      discovered.includes(selectedLandmark.id) ? "border-primary bg-primary" : "border-primary bg-transparent",
                    )}
                    aria-hidden="true"
                  />
                </div>
                <p className="mt-2 line-clamp-4 text-sm leading-6 text-muted-foreground">
                  {selectedLandmark.description}
                </p>
                <p className="mt-2 text-xs leading-5 text-muted-foreground/90">
                  Walk there may choose a safe outdoor approach.
                </p>
                <Button
                  type="button"
                  onClick={() => {
                    send({ type: "teleport", landmarkId: selectedLandmark.id });
                    closeOverlay();
                  }}
                  className="mt-3 w-full"
                >
                  <MapPin className="h-4 w-4" aria-hidden="true" />
                  Walk there
                </Button>
              </div>
            ) : null}
          </aside>
        </div>
      )}
    </PanelChrome>
  );
}
