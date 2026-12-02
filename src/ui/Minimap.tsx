import { useMemo } from "react";
import type { WorldSnapshot } from "@/types/world";
import {
  boundsAround,
  getWorldMapModel,
  intersectsBounds,
  playerArrowRotation,
} from "./mapGeometry";

export interface MinimapPlayer {
  x: number;
  z: number;
  yaw: number;
}

export interface MinimapProps {
  world: WorldSnapshot | null;
  player: MinimapPlayer | null;
  discovered: string[];
  /** Engine-rendered base image; vector geography still draws above it. */
  tile?: string;
  onOpenMap?: () => void;
}

const SIZE = 148;
const RADIUS_M = 230;

const AREA_FILL: Record<string, string> = {
  grass: "#2f4b35",
  plaza: "#5b6067",
  water: "#1f667e",
  wood: "#243b2a",
  parking: "#454c56",
  sports: "#4d5638",
  construction: "#5d5138",
};

const LINE_STYLE: Record<string, { stroke: string; width: number; opacity?: number }> = {
  road: { stroke: "#c9c1ae", width: 2.2, opacity: 0.82 },
  path: { stroke: "#a9a18e", width: 1.05, opacity: 0.58 },
  wall: { stroke: "#8d8678", width: 0.9, opacity: 0.48 },
  barrier: { stroke: "#8d8678", width: 0.9, opacity: 0.48 },
  water: { stroke: "#57a5bd", width: 1.8, opacity: 0.85 },
};

function buildingFill(material: string | undefined, landmark: boolean): string {
  if (landmark) return "#b55c37";
  if (material === "white") return "#a99f8b";
  if (material === "concrete") return "#72706a";
  return "#75483c";
}

export function Minimap({ world, player, discovered, tile, onOpenMap }: MinimapProps) {
  const model = useMemo(() => (world ? getWorldMapModel(world) : null), [world]);
  const centerX = player?.x ?? (model ? (model.bounds.minX + model.bounds.maxX) / 2 : 0);
  const centerY = player ? -player.z : model ? (model.bounds.minY + model.bounds.maxY) / 2 : 0;
  const scale = (SIZE - 18) / (RADIUS_M * 2);
  const tx = SIZE / 2 - centerX * scale;
  const ty = SIZE / 2 - centerY * scale;

  const visible = useMemo(() => {
    if (!model) return { areas: [], lines: [], buildings: [] };
    const nearby = boundsAround(centerX, centerY, RADIUS_M + 45);
    return {
      areas: model.areas.filter((feature) => intersectsBounds(feature.bbox, nearby)),
      lines: model.lines.filter((feature) => intersectsBounds(feature.bbox, nearby, 6)),
      buildings: model.buildings.filter((feature) => intersectsBounds(feature.bbox, nearby)),
    };
  }, [model, centerX, centerY]);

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
      className="press relative block h-32 w-32 overflow-hidden rounded-full border border-white/12 bg-[#15211f] shadow-[0_16px_42px_rgb(0_0_0/0.38)] outline-none transition-colors hover:border-white/24 focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-uva-orange sm:h-[148px] sm:w-[148px]"
    >
      <svg width="100%" height="100%" viewBox={`0 0 ${SIZE} ${SIZE}`} className="block" role="img" aria-hidden="true">
        <defs>
          <clipPath id="minimap-clip">
            <circle cx={SIZE / 2} cy={SIZE / 2} r={SIZE / 2 - 2} />
          </clipPath>
        </defs>
        <circle cx={SIZE / 2} cy={SIZE / 2} r={SIZE / 2} fill="#15211f" />
        <g clipPath="url(#minimap-clip)">
          {tile ? <image href={tile} x={0} y={0} width={SIZE} height={SIZE} preserveAspectRatio="xMidYMid slice" /> : null}
          <g transform={`matrix(${scale} 0 0 ${scale} ${tx} ${ty})`}>
            {visible.areas.map((area) => (
              <path
                key={area.id}
                d={area.detail}
                fill={AREA_FILL[area.kind] ?? "#3c4645"}
                fillRule="evenodd"
                opacity={area.kind === "plaza" ? 0.72 : 0.95}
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
                fill={buildingFill(building.material, Boolean(building.landmarkId))}
                fillRule="evenodd"
                stroke="#131a22"
                strokeWidth={0.45}
                vectorEffect="non-scaling-stroke"
                opacity={0.95}
              />
            ))}
          </g>
          {landmarks.map((landmark) => {
            const found = discovered.includes(landmark.id);
            const core = landmark.category === "core";
            const size = core ? 3.2 : 2.1;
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
                fill={found ? "#e57200" : core ? "#f2ead6" : "#8f9aa6"}
                stroke="#101820"
                strokeWidth={0.65}
                opacity={found || core ? 0.95 : 0.65}
              />
            );
          })}
          {player ? (
            <g transform={`translate(${SIZE / 2} ${SIZE / 2}) rotate(${playerArrowRotation(player.yaw)})`}>
              <path d="M0 -7.2 L5 5.4 L0 2.8 L-5 5.4 Z" fill="#f2ead6" stroke="#101820" strokeWidth={1.2} />
            </g>
          ) : null}
        </g>
        <circle cx={SIZE / 2} cy={SIZE / 2} r={SIZE / 2 - 1.5} fill="none" stroke="rgb(11 15 22 / 0.82)" strokeWidth={3} />
        <circle cx={SIZE / 2} cy={SIZE / 2} r={SIZE / 2 - 3.5} fill="none" stroke="rgb(242 234 214 / 0.18)" strokeWidth={1} />
        <text
          x={SIZE / 2}
          y={15}
          textAnchor="middle"
          fontSize={9}
          fontWeight={700}
          fill="#f2ead6"
          stroke="#101820"
          strokeWidth={2.5}
          paintOrder="stroke"
          style={{ fontFamily: "var(--font-sans)" }}
        >
          N
        </text>
      </svg>
    </button>
  );
}
