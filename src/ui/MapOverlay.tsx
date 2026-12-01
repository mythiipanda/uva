import { Crosshair, MapPin, Minus, Plus } from "lucide-react";
import { useCallback, useMemo, useRef, useState } from "react";
import { useInterface } from "@/lib/context";
import { useInterfaceStore } from "@/lib/store";
import { cn } from "@/lib/utils";
import type { Vec2, WorldLandmark, WorldSnapshot } from "@/types/world";
import { PanelChrome } from "./PanelChrome";

/**
 * The full Grounds map contract. World geometry projects straight through —
 * areas, roads, and footprints draw from the snapshot, the player wedge
 * follows `playerPos`, and picking a landmark dispatches `teleport`. If the
 * engine cannot teleport yet the command is simply dropped.
 */

interface View {
  x: number;
  y: number;
  w: number;
}

const LINE_STROKE: Record<string, string> = {
  road: "rgb(242 234 214 / 0.34)",
  path: "rgb(242 234 214 / 0.18)",
  wall: "rgb(242 234 214 / 0.22)",
  barrier: "rgb(242 234 214 / 0.22)",
  water: "rgb(0 159 223 / 0.55)",
};

const AREA_FILL: Record<string, string> = {
  grass: "rgb(62 92 58 / 0.28)",
  plaza: "rgb(242 234 214 / 0.07)",
  water: "rgb(0 159 223 / 0.22)",
  wood: "rgb(47 58 43 / 0.42)",
  parking: "rgb(85 94 117 / 0.22)",
  sports: "rgb(229 114 0 / 0.14)",
  construction: "rgb(253 218 36 / 0.1)",
};

const CATEGORY_LABEL: Record<WorldLandmark["category"], string> = {
  core: "The Lawn",
  academic: "Academics",
  athletics: "Athletics",
  "student-life": "Student life",
  memorial: "Memorials",
  nature: "Nature",
};

interface ProjectedLandmark extends WorldLandmark {
  mx: number;
  my: number;
}

interface Projection {
  /** Full-extent view in map space. */
  home: View;
  aspect: number;
  X: (x: number) => number;
  Y: (z: number) => number;
  ring: (points: readonly Vec2[]) => string;
  landmarks: ProjectedLandmark[];
}

function useProjection(world: WorldSnapshot | null): Projection | null {
  return useMemo(() => {
    if (!world) return null;
    const { minX, minZ, maxX, maxZ } = world.bounds;
    const cx = (minX + maxX) / 2;
    const cz = (minZ + maxZ) / 2;
    const s = 1000 / Math.max(maxX - minX, maxZ - minZ);
    const vw = (maxX - minX) * s;
    const vh = (maxZ - minZ) * s;
    const X = (x: number) => (x - cx) * s;
    const Y = (z: number) => (z - cz) * s;
    return {
      home: { x: -vw / 2, y: -vh / 2, w: vw },
      aspect: vh / vw,
      X,
      Y,
      ring: (points) => points.map(([x, z]) => `${X(x).toFixed(1)},${Y(z).toFixed(1)}`).join(" "),
      landmarks: world.landmarks.map((l) => ({ ...l, mx: X(l.position[0]), my: Y(l.position[1]) })),
    };
  }, [world]);
}

export function MapOverlay() {
  const { send } = useInterface();
  const world = useInterfaceStore((s) => s.world);
  const discovered = useInterfaceStore((s) => s.discoveredLandmarks);
  const playerPos = useInterfaceStore((s) => s.playerPos);
  const closeOverlay = useInterfaceStore((s) => s.closeOverlay);
  const proj = useProjection(world);

  const [view, setView] = useState<View | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const drag = useRef<{ x: number; y: number; vx: number; vy: number } | null>(null);

  const aspect = proj?.aspect ?? 1;
  const current = useMemo(
    () => view ?? proj?.home ?? { x: -500, y: -500, w: 1000 },
    [view, proj],
  );
  const vh = current.w * aspect;

  const zoom = useCallback(
    (factor: number) => {
      const next = Math.min(Math.max(current.w / factor, 50), (proj?.home.w ?? 1000) * 1.5);
      setView({
        x: current.x + (current.w - next) / 2,
        y: current.y + (vh - next * aspect) / 2,
        w: next,
      });
    },
    [current, vh, aspect, proj],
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
    (landmark: ProjectedLandmark) => {
      setSelected(landmark.id);
      const w = Math.min(current.w, 220);
      setView({ x: landmark.mx - w / 2, y: landmark.my - (w * aspect) / 2, w });
    },
    [current.w, aspect],
  );

  const goHome = useCallback(() => {
    if (proj) setView(proj.home);
  }, [proj]);

  const selectedLandmark = proj?.landmarks.find((l) => l.id === selected) ?? null;
  const visibleLandmarks = (proj?.landmarks ?? []).filter((l) => !l.hidden || discovered.includes(l.id));

  return (
    <PanelChrome
      title="Grounds Map"
      eyebrow={`${discovered.length} of ${(proj?.landmarks ?? []).filter((l) => !l.hidden).length} registered`}
      onClose={closeOverlay}
      panelClassName="max-w-5xl h-[min(44rem,100%)]"
    >
      {!proj ? (
        <p className="py-16 text-center text-sm text-parchment-dim">
          The map room is still being surveyed.
        </p>
      ) : (
        <div className="grid h-full min-h-0 gap-5 md:grid-cols-[1fr_16rem]">
          {/* Map canvas */}
          <div className="plaque-inner relative min-h-[18rem] overflow-hidden rounded-xl bg-uva-ink/70 md:min-h-0">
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
              {(world?.areas ?? []).map((area) => (
                <polygon
                  key={area.id}
                  points={proj.ring(area.outline)}
                  fill={AREA_FILL[area.kind] ?? "rgb(242 234 214 / 0.05)"}
                />
              ))}
              {(world?.lines ?? []).map((line) => (
                <polyline
                  key={line.id}
                  points={proj.ring(line.points)}
                  fill="none"
                  stroke={LINE_STROKE[line.kind] ?? "rgb(242 234 214 / 0.15)"}
                  strokeWidth={Math.max(line.width * 0.3, 0.8)}
                  strokeLinecap="round"
                />
              ))}
              {(world?.buildings ?? []).map((building) => (
                <polygon
                  key={building.id}
                  points={proj.ring(building.footprint)}
                  fill={
                    building.landmarkId && discovered.includes(building.landmarkId)
                      ? "rgb(229 114 0 / 0.35)"
                      : "rgb(155 63 50 / 0.35)"
                  }
                  stroke="rgb(242 234 214 / 0.3)"
                  strokeWidth={0.8}
                />
              ))}
              {visibleLandmarks.map((landmark) => {
                const found = discovered.includes(landmark.id);
                const isSelected = landmark.id === selected;
                return (
                  <g
                    key={landmark.id}
                    transform={`translate(${landmark.mx} ${landmark.my})`}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      flyTo(landmark);
                    }}
                    className="cursor-pointer"
                    role="button"
                    aria-label={landmark.name}
                  >
                    <circle r={Math.max(landmark.radius * 0.35, 8)} fill="transparent" />
                    <circle
                      r={isSelected ? 7 : 5}
                      fill={found ? "#E57200" : "rgb(35 45 75 / 0.9)"}
                      stroke={isSelected ? "#F2EAD6" : found ? "#FF8A12" : "rgb(242 234 214 / 0.6)"}
                      strokeWidth={isSelected ? 2 : 1.2}
                    />
                    {isSelected ? (
                      <circle r={11} fill="none" stroke="rgb(229 114 0 / 0.6)" strokeWidth={1} />
                    ) : null}
                    <text
                      y={-10}
                      textAnchor="middle"
                      fontSize={11}
                      fontWeight={isSelected ? 700 : 500}
                      fill={found ? "#F2EAD6" : "rgb(185 178 160 / 0.9)"}
                      stroke="rgb(11 15 34 / 0.85)"
                      strokeWidth={3}
                      paintOrder="stroke"
                      style={{ fontFamily: "var(--font-sans)" }}
                    >
                      {landmark.name}
                    </text>
                  </g>
                );
              })}
              {playerPos ? (
                <g
                  transform={`translate(${proj.X(playerPos.x)} ${proj.Y(playerPos.z)}) rotate(${(-playerPos.yaw * 180) / Math.PI})`}
                >
                  <circle r={10} fill="rgb(0 159 223 / 0.18)" />
                  <path d="M0 -7 L5 5.4 L0 2.8 L-5 5.4 Z" fill="#009FDF" stroke="#0B0F22" strokeWidth={1} />
                </g>
              ) : null}
            </svg>

            {/* Zoom / recenter controls */}
            <div className="absolute bottom-3 right-3 flex flex-col gap-1.5">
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
                  className="press chip inline-flex h-9 w-9 items-center justify-center rounded-full text-parchment hover:border-parchment/30"
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </button>
              ))}
            </div>
          </div>

          {/* Landmark register */}
          <div className="scroll-gutter min-h-0 pr-1">
            <ul className="space-y-1.5">
              {visibleLandmarks.map((landmark) => {
                const found = discovered.includes(landmark.id);
                const isSelected = landmark.id === selected;
                return (
                  <li key={landmark.id}>
                    <button
                      type="button"
                      onClick={() => flyTo(landmark)}
                      className={cn(
                        "press hover-lift w-full rounded-xl border px-3.5 py-2.5 text-left transition-colors",
                        isSelected
                          ? "border-uva-orange/60 bg-uva-orange/10"
                          : "border-border hover:border-parchment/25",
                      )}
                    >
                      <span className="flex items-center gap-2">
                        <span
                          className={cn(
                            "h-1.5 w-1.5 shrink-0 rotate-45",
                            found ? "bg-uva-orange" : "bg-parchment-dim/40",
                          )}
                          aria-hidden="true"
                        />
                        <span className="font-display text-sm leading-tight text-parchment">
                          {landmark.name}
                        </span>
                      </span>
                      <span className="mt-1 block pl-3.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-parchment-dim/80">
                        {CATEGORY_LABEL[landmark.category]}
                        {found ? " · Registered" : ""}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>

            {selectedLandmark ? (
              <div className="plaque mt-4 rounded-xl p-4">
                <p className="font-display text-base text-parchment">{selectedLandmark.name}</p>
                <p className="mt-1.5 text-xs leading-5 text-parchment-dim">
                  {selectedLandmark.description}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    send({ type: "teleport", landmarkId: selectedLandmark.id });
                    closeOverlay();
                  }}
                  className="press mt-3 inline-flex w-full items-center justify-center gap-2 rounded-full bg-uva-orange px-4 py-2.5 text-xs font-black uppercase tracking-[0.16em] text-uva-navy hover:bg-uva-flame"
                >
                  <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                  Walk there
                </button>
              </div>
            ) : null}
          </div>
        </div>
      )}
    </PanelChrome>
  );
}
