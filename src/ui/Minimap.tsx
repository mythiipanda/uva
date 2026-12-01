import type { WorldSnapshot } from "@/types/world";

export interface MinimapPlayer {
  x: number;
  z: number;
  yaw: number;
}

/**
 * The minimap contract. The shell renders a vector placeholder from the
 * world snapshot now; when the engine can rasterise its own tiles it passes
 * `tile` (a data URL or remote URL) and the same frame draws that instead.
 * `player` arrives at a low cadence (≈4 Hz snapshot poll), never per frame.
 */
export interface MinimapProps {
  world: WorldSnapshot | null;
  player: MinimapPlayer | null;
  discovered: string[];
  /** Engine-rendered base image; replaces the vector placeholder when set. */
  tile?: string;
  onOpenMap?: () => void;
}

const SIZE = 132;

export function Minimap({ world, player, discovered, tile, onOpenMap }: MinimapProps) {
  const bounds = world?.bounds ?? { minX: -1, minZ: -1, maxX: 1, maxZ: 1 };
  const spanX = Math.max(bounds.maxX - bounds.minX, 1);
  const spanZ = Math.max(bounds.maxZ - bounds.minZ, 1);
  const pad = 10;
  const scale = (SIZE - pad * 2) / Math.max(spanX, spanZ);
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cz = (bounds.minZ + bounds.maxZ) / 2;
  const px = (x: number) => SIZE / 2 + (x - cx) * scale;
  const pz = (z: number) => SIZE / 2 + (z - cz) * scale;

  return (
    <button
      type="button"
      onClick={onOpenMap}
      aria-label="Open Grounds map"
      className="press chip hover-lift relative grid h-[132px] w-[132px] place-items-center overflow-hidden rounded-full p-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-uva-orange"
    >
      <svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`} className="block">
        <circle cx={SIZE / 2} cy={SIZE / 2} r={SIZE / 2 - 1} fill="rgb(11 15 34 / 0.85)" />
        {tile ? (
          <image href={tile} x={pad} y={pad} width={SIZE - pad * 2} height={SIZE - pad * 2} />
        ) : null}
        {(world?.landmarks ?? [])
          .filter((landmark) => !landmark.hidden)
          .map((landmark) => {
            const found = discovered.includes(landmark.id);
            return (
              <circle
                key={landmark.id}
                cx={px(landmark.position[0])}
                cy={pz(landmark.position[1])}
                r={found ? 3 : 2}
                fill={found ? "#E57200" : "none"}
                stroke={found ? "#E57200" : "rgb(242 234 214 / 0.5)"}
                strokeWidth={1}
              />
            );
          })}
        {player ? (
          <g transform={`translate(${px(player.x)} ${pz(player.z)}) rotate(${(-player.yaw * 180) / Math.PI})`}>
            <path d="M0 -6 L4.4 4.6 L0 2.4 L-4.4 4.6 Z" fill="#F2EAD6" stroke="#0B0F22" strokeWidth={1} />
          </g>
        ) : null}
        <circle
          cx={SIZE / 2}
          cy={SIZE / 2}
          r={SIZE / 2 - 2.5}
          fill="none"
          stroke="rgb(242 234 214 / 0.28)"
          strokeWidth={1}
        />
        <circle
          cx={SIZE / 2}
          cy={SIZE / 2}
          r={SIZE / 2 - 6}
          fill="none"
          stroke="rgb(242 234 214 / 0.14)"
          strokeWidth={0.75}
        />
        <text
          x={SIZE / 2}
          y={13}
          textAnchor="middle"
          fontSize={9}
          fontWeight={700}
          fill="rgb(229 114 0 / 0.9)"
          style={{ fontFamily: "var(--font-sans)", letterSpacing: "0.1em" }}
        >
          N
        </text>
      </svg>
    </button>
  );
}
