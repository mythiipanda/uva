import { Pause, Volume2, VolumeX } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useInterface } from "@/lib/context";
import { SEASON_LABEL, TIME_LABEL } from "@/lib/interface";
import { useInterfaceStore, type NetworkStatus } from "@/lib/store";
import { cn } from "@/lib/utils";
import { Minimap } from "./Minimap";

function StatusDot({ status }: { status: NetworkStatus }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-block h-1.5 w-1.5 rounded-full",
        status === "online" && "bg-uva-cyan",
        (status === "degraded" || status === "connecting") && "bg-uva-yellow",
        status === "offline" && "bg-parchment-dim/50",
      )}
    />
  );
}

const PLACE_BANNER_MS = 3900;
const PLACE_BANNER_GAP_MS = 7000;

function PlaceBanner() {
  const place = useInterfaceStore((s) => s.place);
  const [banner, setBanner] = useState<typeof place>(null);
  const lastPlaceId = useRef<string | null>(null);
  const lastBannerAt = useRef(0);
  const hideTimer = useRef<number | null>(null);

  useEffect(() => {
    if (!place) {
      lastPlaceId.current = null;
      return;
    }
    if (place.id === lastPlaceId.current) return;
    lastPlaceId.current = place.id;
    if (!place.banner) return;
    const now = Date.now();
    if (now - lastBannerAt.current < PLACE_BANNER_GAP_MS) return;
    lastBannerAt.current = now;
    if (hideTimer.current !== null) window.clearTimeout(hideTimer.current);
    setBanner(place);
    hideTimer.current = window.setTimeout(() => {
      setBanner(null);
      hideTimer.current = null;
    }, PLACE_BANNER_MS);
  }, [place]);

  useEffect(
    () => () => {
      if (hideTimer.current !== null) window.clearTimeout(hideTimer.current);
    },
    [],
  );

  if (!banner) return null;
  return (
    <div className="safe-pt pointer-events-none absolute left-1/2 top-16 z-10 -translate-x-1/2" role="status" aria-live="polite">
      <div className="hud-panel flex items-center gap-3 rounded-xl px-4 py-3">
        <span className="h-2.5 w-2.5 rotate-45 bg-uva-orange" aria-hidden="true" />
        <span>
          <span className="block text-[10px] font-bold uppercase tracking-[0.2em] text-parchment-dim/80">
            {banner.contained ? "Now entering" : "Arriving at"}
          </span>
          <span className="mt-0.5 block max-w-64 truncate text-base font-semibold text-parchment">{banner.name}</span>
        </span>
      </div>
    </div>
  );
}

/** Live overlay during play: place, progress, minimap, and the active prompt. */
export function Hud() {
  const { send } = useInterface();
  const phase = useInterfaceStore((s) => s.phase);
  const world = useInterfaceStore((s) => s.world);
  const placeName = useInterfaceStore((s) => s.placeName);
  const currentPlace = useInterfaceStore((s) => s.place);
  const playerPos = useInterfaceStore((s) => s.playerPos);
  const discovered = useInterfaceStore((s) => s.discoveredLandmarks);
  const onlineCount = useInterfaceStore((s) => s.onlineCount);
  const network = useInterfaceStore((s) => s.network);
  const prompt = useInterfaceStore((s) => s.prompt);
  const settings = useInterfaceStore((s) => s.settings);
  const updateSettings = useInterfaceStore((s) => s.updateSettings);
  const openOverlay = useInterfaceStore((s) => s.openOverlay);

  if (phase !== "game") return null;

  const foundCount = discovered.length;
  const total = (world?.landmarks ?? []).filter((l) => !l.hidden).length;
  const remaining = total - foundCount;
  const objective =
    remaining > 0
      ? `Register ${remaining} more landmark${remaining === 1 ? "" : "s"}`
      : total > 0
        ? "The Grounds are yours"
        : "Walk the Lawn";

  const networkLabel =
    network === "online" ? `${Math.max(onlineCount, 1)} online` : network === "offline" ? "Offline" : "Connecting";

  return (
    <div className="pointer-events-none absolute inset-0 z-20">
      {/* Desktop command strip: always visible, no expansion choreography. */}
      <div className="safe-pt pointer-events-auto absolute left-1/2 top-3 hidden -translate-x-1/2 lg:block">
        <div className="hud-panel flex h-10 items-center gap-3 rounded-xl px-3 text-sm text-parchment">
          <span className="flex min-w-0 items-center gap-2">
            <StatusDot status={network} />
            <span className="max-w-44 truncate font-medium">{currentPlace?.name ?? placeName ?? "The Grounds"}</span>
          </span>
          <span className="text-xs text-parchment-dim">
            {SEASON_LABEL[settings.season]} · {TIME_LABEL[settings.timeOfDay]}
          </span>
          <span className="text-xs text-parchment-dim/80">{networkLabel}</span>
          <span className="h-4 w-px bg-white/10" aria-hidden="true" />
          <button type="button" onClick={() => openOverlay("map")} className="press rounded-md px-2 py-1 text-xs font-semibold text-parchment-dim hover:text-parchment">
            Map
          </button>
          <button type="button" onClick={() => openOverlay("customize")} className="press rounded-md px-2 py-1 text-xs font-semibold text-parchment-dim hover:text-parchment">
            Style
          </button>
          <button type="button" onClick={() => openOverlay("settings")} className="press rounded-md px-2 py-1 text-xs font-semibold text-parchment-dim hover:text-parchment">
            Settings
          </button>
          <button
            type="button"
            aria-label={settings.sound ? "Mute sound" : "Enable sound"}
            onClick={() => {
              const sound = !settings.sound;
              updateSettings({ sound });
              send({ type: "apply-settings", settings: { sound } });
            }}
            className="press inline-flex h-7 w-7 items-center justify-center rounded-md text-parchment-dim hover:text-parchment"
          >
            {settings.sound ? <Volume2 className="h-3.5 w-3.5" aria-hidden="true" /> : <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />}
          </button>
        </div>
      </div>

      {/* Small screens keep pause reachable without crowding the touch stick. */}
      <div className="safe-pt pointer-events-auto absolute left-1/2 top-3 -translate-x-1/2 lg:hidden">
        <button
          type="button"
          aria-label="Pause"
          onClick={() => {
            openOverlay("pause");
            send({ type: "pause" });
          }}
          className="press hud-panel inline-flex h-9 w-9 items-center justify-center rounded-xl text-parchment"
        >
          <Pause className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <section
        aria-label="Landmark progress"
        className="hud-panel safe-pl pointer-events-auto absolute left-3 top-3 w-28 rounded-xl p-3 sm:left-4 sm:top-4 sm:w-52"
      >
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-xs font-semibold text-parchment">Landmarks</h2>
          <p className="text-sm font-semibold tabular-nums text-parchment">
            {foundCount}<span className="text-parchment-dim/70">/{total}</span>
          </p>
        </div>
        <p className="mt-1.5 hidden text-xs leading-5 text-parchment-dim sm:block">{objective}</p>
        <div className="mt-2.5 h-1.5 rounded-full bg-parchment-dim/15">
          <div className="h-full rounded-full bg-uva-orange" style={{ width: `${total > 0 ? Math.min(100, (foundCount / total) * 100) : 0}%` }} />
        </div>
      </section>

      <div className="safe-pr pointer-events-auto absolute right-3 top-3 sm:right-4 sm:top-4">
        <Minimap
          world={world}
          player={playerPos}
          discovered={discovered}
          onOpenMap={() => openOverlay("map")}
        />
      </div>

      <PlaceBanner />

      {prompt ? (
        <div className="safe-pb absolute bottom-24 left-1/2 -translate-x-1/2 sm:bottom-28" role="status" aria-live="polite">
          <div className="hud-panel pointer-events-auto flex items-center gap-2.5 rounded-xl px-3 py-2">
            <kbd className="rounded-md border border-white/12 bg-white/8 px-1.5 py-0.5 text-xs font-bold text-uva-orange">E</kbd>
            <span className="text-sm font-medium text-parchment">{prompt.label}</span>
          </div>
        </div>
      ) : null}
    </div>
  );
}
