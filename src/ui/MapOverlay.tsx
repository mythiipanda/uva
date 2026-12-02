import { Crosshair, MapPin, Minus, Plus } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useInterface } from "@/lib/context";
import { useInterfaceStore } from "@/lib/store";
import { cn } from "@/lib/utils";
import type { WorldLandmark } from "@/types/world";
import { PanelChrome } from "./PanelChrome";
import {
  getWorldMapModel,
  intersectsBounds,
  playerArrowRotation,
  viewBounds,
  type MapFeature,
  type MapView,
} from "./mapGeometry";

const AREA_FILL: Record<string, string> = {
  grass: "#2d4a34",
  plaza: "#626873",
  water: "#1e6882",
  wood: "#233b2a",
  parking: "#444b55",
  sports: "#4d5a38",
  construction: "#5f543c",
};

const AREA_ORDER = ["grass", "wood", "sports", "parking", "plaza", "construction", "water"];
const LINE_ORDER = ["water", "wall", "road-minor", "road-major", "path"];

const CATEGORY_LABEL: Record<WorldLandmark["category"], string> = {
  core: "The Lawn",
  academic: "Academics",
  athletics: "Athletics",
  "student-life": "Student life",
  memorial: "Memorials",
  nature: "Nature",
};

function lineBucket(line: MapFeature): string {
  if (line.kind === "road") return (line.width ?? 0) >= 5.5 ? "road-major" : "road-minor";
  if (line.kind === "wall" || line.kind === "barrier") return "wall";
  return line.kind;
}

function buildingFill(building: MapFeature, discovered: readonly string[], selected: string | null): string {
  if (building.landmarkId) {
    if (building.landmarkId === selected) return "#d96f28";
    return discovered.includes(building.landmarkId) ? "#b95f32" : "#96523f";
  }
  if (building.material === "white") return "#a79d89";
  if (building.material === "concrete") return "#73736e";
  if (building.material === "glass") return "#526c78";
  return "#754a3f";
}

function niceScaleMeters(metersPerPixel: number): number {
  const target = metersPerPixel * 88;
  const options = [25, 50, 100, 200, 500, 1000, 2000];
  return options.reduce((best, next) => (Math.abs(next - target) < Math.abs(best - target) ? next : best), options[0]!);
}

export function MapOverlay() {
  const { send } = useInterface();
  const world = useInterfaceStore((s) => s.world);
  const discovered = useInterfaceStore((s) => s.discoveredLandmarks);
  const playerPos = useInterfaceStore((s) => s.playerPos);
  const closeOverlay = useInterfaceStore((s) => s.closeOverlay);
  const model = useMemo(() => (world ? getWorldMapModel(world) : null), [world]);

  const [view, setView] = useState<MapView | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [canvasWidth, setCanvasWidth] = useState(720);
  const drag = useRef<{ x: number; y: number; vx: number; vy: number } | null>(null);
  const canvasRef = useRef<HTMLDivElement>(null);

  const aspect = model?.aspect ?? 1;
  const current = useMemo(
    () => view ?? model?.home ?? { x: -500, y: -500, w: 1000 },
    [view, model],
  );
  const vh = current.w * aspect;
  const metersPerPixel = current.w / Math.max(canvasWidth, 1);
  const detailed = current.w < 1050;

  useEffect(() => {
    const element = canvasRef.current;
    if (!element) return;
    const measure = () => setCanvasWidth(element.getBoundingClientRect().width);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const zoom = useCallback(
    (factor: number) => {
      const next = Math.min(Math.max(current.w / factor, 70), (model?.home.w ?? 1000) * 1.15);
      setView({
        x: current.x + (current.w - next) / 2,
        y: current.y + (vh - next * aspect) / 2,
        w: next,
      });
    },
    [current, vh, aspect, model],
  );

  const onPointerDown = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      drag.current = { x: e.clientX, y: e.clientY, vx: current.x, vy: current.y };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    [current],
  );
  const onPointerMove = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      const d = drag.current;
      if (!d) return;
      const rect = e.currentTarget.getBoundingClientRect();
      setView({
        x: d.vx - ((e.clientX - d.x) / rect.width) * current.w,
        y: d.vy - ((e.clientY - d.y) / rect.height) * current.w * aspect,
        w: current.w,
      });
    },
    [current, aspect],
  );
  const endDrag = useCallback(() => {
    drag.current = null;
  }, []);
  const onWheel = useCallback(
    (e: React.WheelEvent<SVGSVGElement>) => zoom(e.deltaY > 0 ? 1 / 1.2 : 1.2),
    [zoom],
  );

  const flyTo = useCallback(
    (landmark: { id: string; x: number; y: number }) => {
      setSelected(landmark.id);
      const w = Math.min(current.w, 260);
      setView({ x: landmark.x - w / 2, y: landmark.y - (w * aspect) / 2, w });
    },
    [current.w, aspect],
  );

  const goHome = useCallback(() => {
    if (model) setView(model.home);
  }, [model]);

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

  const detailFeatures = useMemo(() => {
    if (!model || !detailed) return { areas: [], lines: [], buildings: [] };
    const bounds = viewBounds(current, aspect, 60);
    const areaRank = (kind: string) => AREA_ORDER.indexOf(kind);
    const lineRank = (line: MapFeature) => LINE_ORDER.indexOf(lineBucket(line));
    return {
      areas: model.areas
        .filter((feature) => intersectsBounds(feature.bbox, bounds))
        .sort((a, b) => areaRank(a.kind) - areaRank(b.kind)),
      lines: model.lines
        .filter((feature) => intersectsBounds(feature.bbox, bounds, 12))
        .sort((a, b) => lineRank(a) - lineRank(b)),
      buildings: model.buildings.filter((feature) => intersectsBounds(feature.bbox, bounds)),
    };
  }, [model, detailed, current, aspect]);

  const unit = metersPerPixel;
  const labelSize = Math.max(11 * unit, 2.8);
  const smallLabelSize = Math.max(9 * unit, 2.2);
  const markerRadius = Math.max(4.2 * unit, 1.4);
  const hitRadius = Math.max(14 * unit, 7);
  const scaleMeters = niceScaleMeters(metersPerPixel);
  const total = (model?.landmarks ?? []).filter((l) => !l.hidden).length;

  const renderLine = (line: MapFeature) => {
    const bucket = lineBucket(line);
    const width =
      bucket === "road-major"
        ? Math.max(line.width ?? 6, 1.7 * unit)
        : bucket === "road-minor"
          ? Math.max((line.width ?? 4) * 0.72, 1.1 * unit)
          : bucket === "water"
            ? Math.max(line.width ?? 3, 1.4 * unit)
            : bucket === "path"
              ? Math.max((line.width ?? 2) * 0.55, 0.65 * unit)
              : Math.max(0.7 * unit, 0.7);
    const stroke =
      bucket === "road-major"
        ? "#ddd5be"
        : bucket === "road-minor"
          ? "#b9b19e"
          : bucket === "water"
            ? "#59a9bf"
            : bucket === "path"
              ? "#a99f89"
              : "#817b70";
    return (
      <path
        key={line.id}
        d={line.detail}
        fill="none"
        stroke={stroke}
        strokeWidth={width}
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity={bucket === "path" || bucket === "wall" ? 0.62 : 0.86}
      />
    );
  };

  return (
    <PanelChrome
      title="Grounds map"
      onClose={closeOverlay}
      panelClassName="max-w-6xl h-[min(45rem,100%)]"
    >
      {!model ? (
        <p className="py-16 text-center text-sm text-parchment-dim">Map data is still loading.</p>
      ) : (
        <div className="grid h-full min-h-0 gap-4 md:grid-cols-[minmax(0,1fr)_17rem]">
          <div ref={canvasRef} className="relative min-h-[18rem] overflow-hidden rounded-xl border border-white/10 bg-[#17211f] md:min-h-0">
            <svg
              className="absolute inset-0 h-full w-full cursor-grab select-none active:cursor-grabbing"
              viewBox={`${current.x} ${current.y} ${current.w} ${vh}`}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              onWheel={onWheel}
              role="img"
              aria-label="Map of the Grounds"
              style={{ touchAction: "none" }}
            >
              <rect x={current.x} y={current.y} width={current.w} height={vh} fill="#17211f" />

              {detailed ? (
                <>
                  {detailFeatures.areas.map((area) => (
                    <path key={area.id} d={area.detail} fill={AREA_FILL[area.kind] ?? "#3d4745"} fillRule="evenodd" opacity={area.kind === "plaza" ? 0.76 : 0.96} />
                  ))}
                  {detailFeatures.lines.map(renderLine)}
                  {detailFeatures.buildings.map((building) => (
                    <path
                      key={building.id}
                      d={building.detail}
                      fill={buildingFill(building, discovered, selected)}
                      fillRule="evenodd"
                      stroke="#101820"
                      strokeWidth={Math.max(0.45 * unit, 0.35)}
                      opacity={0.97}
                    />
                  ))}
                </>
              ) : (
                <>
                  {AREA_ORDER.map((kind) =>
                    model.overview.areas[kind] ? (
                      <path key={kind} d={model.overview.areas[kind]} fill={AREA_FILL[kind]} fillRule="evenodd" opacity={kind === "plaza" ? 0.76 : 0.96} />
                    ) : null,
                  )}
                  {LINE_ORDER.map((bucket) => {
                    const d = model.overview.lines[bucket];
                    if (!d) return null;
                    const width =
                      bucket === "road-major" ? 7 : bucket === "road-minor" ? 4 : bucket === "water" ? 4 : bucket === "path" ? 1.8 : 1.4;
                    const stroke =
                      bucket === "road-major" ? "#ddd5be" : bucket === "road-minor" ? "#b9b19e" : bucket === "water" ? "#59a9bf" : bucket === "path" ? "#a99f89" : "#817b70";
                    return <path key={bucket} d={d} fill="none" stroke={stroke} strokeWidth={Math.max(width, unit)} strokeLinecap="round" strokeLinejoin="round" opacity={bucket === "path" || bucket === "wall" ? 0.58 : 0.84} />;
                  })}
                  {model.overview.buildings ? (
                    <path d={model.overview.buildings} fill="#754a3f" fillRule="evenodd" opacity={0.78} />
                  ) : null}
                  {model.buildings.filter((building) => building.landmarkId).map((building) => (
                    <path
                      key={building.id}
                      d={building.overview}
                      fill={buildingFill(building, discovered, selected)}
                      fillRule="evenodd"
                      opacity={0.95}
                    />
                  ))}
                </>
              )}

              {detailed && current.w < 430
                ? detailFeatures.buildings.map((building) => {
                    if (!building.name || (!building.landmarkId && building.kind !== "academic")) return null;
                    const x = (building.bbox.minX + building.bbox.maxX) / 2;
                    const y = (building.bbox.minY + building.bbox.maxY) / 2;
                    return (
                      <text
                        key={`${building.id}-label`}
                        x={x}
                        y={y}
                        textAnchor="middle"
                        fontSize={smallLabelSize}
                        fontWeight={500}
                        fill="#c9c2b0"
                        stroke="#101820"
                        strokeWidth={smallLabelSize * 0.28}
                        paintOrder="stroke"
                        style={{ fontFamily: "var(--font-sans)" }}
                        pointerEvents="none"
                      >
                        {building.name}
                      </text>
                    );
                  })
                : null}

              {visibleLandmarks.map((landmark) => {
                const found = discovered.includes(landmark.id);
                const isSelected = landmark.id === selected;
                const major = landmark.id === "rotunda" || landmark.id === "the-lawn";
                const core = landmark.category === "core";
                const showLabel = isSelected || major || (core && current.w < 1550) || current.w < 850;
                const radius = markerRadius * (major ? 1.28 : core ? 1 : 0.78);
                return (
                  <g
                    key={landmark.id}
                    transform={`translate(${landmark.x} ${landmark.y})`}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      flyTo(landmark);
                    }}
                    className="cursor-pointer"
                    aria-hidden="true"
                  >
                    <circle r={hitRadius} fill="transparent" />
                    <rect
                      x={-radius}
                      y={-radius}
                      width={radius * 2}
                      height={radius * 2}
                      transform="rotate(45)"
                      fill={found ? "#e57200" : isSelected ? "#f2ead6" : core ? "#d9d0ba" : "#8995a0"}
                      stroke="#101820"
                      strokeWidth={Math.max(0.7 * unit, 0.35)}
                      opacity={found || core || isSelected ? 0.96 : 0.68}
                    />
                    {showLabel ? (
                      <text
                        y={-radius - 3.5 * unit}
                        textAnchor="middle"
                        fontSize={labelSize * (major ? 1.12 : 0.9)}
                        fontWeight={major || isSelected ? 700 : 600}
                        fill={found ? "#f2ead6" : "#d2cab8"}
                        stroke="#101820"
                        strokeWidth={labelSize * 0.32}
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

              {playerPos ? (
                <g transform={`translate(${playerPos.x} ${-playerPos.z}) rotate(${playerArrowRotation(playerPos.yaw)})`}>
                  <circle r={Math.max(7 * unit, 2.5)} fill="rgb(0 159 223 / 0.2)" />
                  <path
                    d={`M0 ${-6 * unit} L${4.2 * unit} ${4.6 * unit} L0 ${2.4 * unit} L${-4.2 * unit} ${4.6 * unit} Z`}
                    fill="#36b7eb"
                    stroke="#101820"
                    strokeWidth={Math.max(0.8 * unit, 0.4)}
                  />
                </g>
              ) : null}
            </svg>

            <div className="absolute left-3 top-3 flex items-center gap-1.5 text-xs font-semibold text-parchment" aria-hidden="true">
              <span className="grid h-7 w-7 place-items-center rounded-lg border border-white/10 bg-uva-ink/70">N</span>
              <span className="h-3 w-px rotate-0 bg-uva-orange" />
            </div>

            <div className="absolute bottom-3 left-3 text-[11px] font-medium text-parchment-dim" aria-hidden="true">
              <div className="mb-1 h-px bg-parchment/70" style={{ width: `${scaleMeters / metersPerPixel}px` }} />
              {scaleMeters} m
            </div>

            <div className="absolute bottom-3 right-3 flex overflow-hidden rounded-lg border border-white/10 bg-uva-ink/78 backdrop-blur-md">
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
                  className="press inline-flex h-9 w-9 items-center justify-center border-r border-white/10 text-parchment last:border-r-0 hover:bg-white/8"
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </button>
              ))}
            </div>
          </div>

          <aside className="relative z-10 flex min-h-0 flex-col">
            <div className="flex items-baseline justify-between gap-3 border-b border-white/10 pb-2">
              <p className="text-sm font-semibold text-parchment">Landmarks</p>
              <p className="text-xs tabular-nums text-parchment-dim">{discovered.length}/{total} registered</p>
            </div>
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Find a landmark"
              aria-label="Find a landmark"
              className="mt-3 h-10 w-full rounded-lg border border-white/10 bg-uva-ink/55 px-3 text-sm text-parchment outline-none placeholder:text-parchment-dim/55 focus:border-uva-orange/70"
            />
            <ul className="scroll-gutter mt-1 min-h-0 flex-1">
              {filteredLandmarks.map((landmark) => {
                const found = discovered.includes(landmark.id);
                const isSelected = landmark.id === selected;
                return (
                  <li key={landmark.id}>
                    <button
                      type="button"
                      onClick={() => flyTo(landmark)}
                      className={cn(
                        "flex w-full items-start gap-3 border-b border-white/8 px-1 py-2 text-left transition-colors hover:bg-white/5",
                        isSelected && "bg-uva-orange/10",
                      )}
                    >
                      <span
                        className={cn(
                          "mt-1.5 h-2 w-2 shrink-0 rotate-45",
                          found ? "bg-uva-orange" : "bg-parchment-dim/35",
                        )}
                        aria-hidden="true"
                      />
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium text-parchment">{landmark.name}</span>
                        <span className="mt-0.5 block text-xs text-parchment-dim/80">
                          {CATEGORY_LABEL[landmark.category]}{found ? " · Registered" : ""}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>

            {selectedLandmark ? (
              <div className="mt-3 border-t border-white/10 pt-3">
                <p className="text-base font-semibold text-parchment">{selectedLandmark.name}</p>
                <p className="mt-1.5 line-clamp-4 text-sm leading-6 text-parchment-dim">
                  {selectedLandmark.description}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    send({ type: "teleport", landmarkId: selectedLandmark.id });
                    closeOverlay();
                  }}
                  className="press mt-3 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-uva-orange px-4 py-2.5 text-sm font-semibold text-uva-navy hover:bg-uva-flame"
                >
                  <MapPin className="h-4 w-4" aria-hidden="true" />
                  Walk there
                </button>
              </div>
            ) : null}
          </aside>
        </div>
      )}
    </PanelChrome>
  );
}
