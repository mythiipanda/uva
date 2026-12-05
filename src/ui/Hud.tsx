import { Hand, Pause, Volume2, VolumeX } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/motion/button";
import { useCoarsePointer } from "@/hooks/use-media";
import { useInterface } from "@/lib/context";
import { EASE_OUT } from "@/lib/ease";
import { SEASON_LABEL, TIME_LABEL } from "@/lib/interface";
import { useInterfaceStore, type NetworkStatus } from "@/lib/store";
import { cn } from "@/lib/utils";
import { hudWorldNotice } from "./boot";
import { Minimap } from "./Minimap";

function StatusDot({ status }: { status: NetworkStatus }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-block h-1.5 w-1.5 shrink-0 rounded-full",
        status === "online" && "bg-accent",
        (status === "degraded" || status === "connecting") && "bg-warning",
        status === "offline" && "bg-muted-foreground/50",
      )}
    />
  );
}

function networkStatusLabel(status: NetworkStatus, onlineCount: number): string {
  if (status === "online") return `${Math.max(onlineCount, 1)} online`;
  if (status === "degraded") return "Degraded";
  if (status === "connecting") return "Connecting";
  return "Offline";
}

function landmarkObjective(foundCount: number, total: number): string {
  const remaining = total - foundCount;
  if (remaining > 0) return `Register ${remaining} more landmark${remaining === 1 ? "" : "s"}`;
  if (total > 0) return "The Grounds are yours";
  return "Walk the Lawn";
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

  return (
    <AnimatePresence>
      {banner ? (
        <motion.div
          key={banner.id}
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.2, ease: EASE_OUT }}
          className="safe-pt pointer-events-none absolute left-1/2 top-16 z-10 -translate-x-1/2"
          role="status"
          aria-live="polite"
        >
          <div className="hud-panel flex max-w-72 items-center gap-2.5 rounded-hud px-3 py-2">
            <span className="h-2 w-2 shrink-0 rotate-45 bg-primary" aria-hidden="true" />
            <span className="min-w-0">
              <span className="block text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {banner.contained ? "Now entering" : "Arriving at"}
              </span>
              <span className="mt-0.5 block truncate text-sm font-semibold text-foreground">{banner.name}</span>
            </span>
          </div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

/** Live overlay during play: place, progress, minimap, and the active prompt. */
export function Hud() {
  const { send } = useInterface();
  const coarse = useCoarsePointer();
  const phase = useInterfaceStore((s) => s.phase);
  const world = useInterfaceStore((s) => s.world);
  const worldLoading = useInterfaceStore((s) => s.worldLoading);
  const placeName = useInterfaceStore((s) => s.placeName);
  const currentPlace = useInterfaceStore((s) => s.place);
  const playerPos = useInterfaceStore((s) => s.playerPos);
  const discovered = useInterfaceStore((s) => s.discoveredLandmarks);
  const onlineCount = useInterfaceStore((s) => s.onlineCount);
  const network = useInterfaceStore((s) => s.network);
  const prompt = useInterfaceStore((s) => s.prompt);
  const chatOpen = useInterfaceStore((s) => s.chatOpen);
  const settings = useInterfaceStore((s) => s.settings);
  const updateSettings = useInterfaceStore((s) => s.updateSettings);
  const openOverlay = useInterfaceStore((s) => s.openOverlay);

  if (phase !== "game") return null;

  const foundCount = discovered.length;
  const total = (world?.landmarks ?? []).filter((l) => !l.hidden).length;
  const remaining = total - foundCount;
  const objective = landmarkObjective(foundCount, total);
  const progressPct = total > 0 ? Math.min(100, (foundCount / total) * 100) : 0;
  const progressMarkerPct = Math.min(97, Math.max(3, progressPct));
  const networkLabel = networkStatusLabel(network, onlineCount);
  const worldNotice = hudWorldNotice(worldLoading);
  const pauseGame = () => {
    openOverlay("pause");
    send({ type: "pause" });
  };

  return (
    <div className="pointer-events-none absolute inset-0 z-20">
      {/* One quiet field-guide module carries place, presence, atmosphere, and register progress. */}
      <section aria-label="Grounds status" className="safe-pl pointer-events-auto absolute left-3 top-3 sm:left-4 sm:top-4">
        <div className="hud-panel w-36 rounded-hud px-3 py-2.5 sm:w-64 sm:px-3.5">
          <div className="flex items-start gap-2.5">
            <span className="mt-1.5 h-2 w-2 shrink-0 rotate-45 bg-primary" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-sm font-semibold leading-5 text-foreground">
                {currentPlace?.name ?? placeName ?? "The Grounds"}
              </h2>
              <p className="mt-0.5 flex items-center gap-1.5 text-xs leading-4 text-muted-foreground">
                <StatusDot status={network} />
                <span className="whitespace-nowrap">{networkLabel}</span>
                <span className="hidden whitespace-nowrap sm:inline">
                  · {SEASON_LABEL[settings.season]} · {TIME_LABEL[settings.timeOfDay]}
                </span>
              </p>
              {worldNotice ? (
                <p
                  className="mt-1 flex items-center gap-1.5 text-xs leading-4 text-muted-foreground"
                  role="status"
                  data-world-loading-phase={worldLoading.phase}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "h-1.5 w-1.5 shrink-0 rotate-45",
                      worldLoading.phase === "error" ? "bg-warning" : "bg-primary",
                    )}
                  />
                  <span>{worldNotice}</span>
                </p>
              ) : null}
            </div>
            <div className="shrink-0 text-right">
              <p className="text-sm font-semibold leading-5 tabular-nums text-foreground">
                {foundCount}<span className="text-muted-foreground/80">/{total}</span>
              </p>
              <p className="hidden text-xs leading-4 text-muted-foreground sm:block">
                {remaining > 0 ? `${remaining} left` : total > 0 ? "Complete" : "Register"}
              </p>
            </div>
          </div>
          <p className="sr-only">{objective}</p>
          {total > 0 ? (
            <div className="relative mt-2 h-1 rounded-full bg-muted-foreground/15" aria-hidden="true">
              <div className="h-full rounded-full bg-primary/85" style={{ width: `${progressPct}%` }} />
              <span
                className="absolute top-1/2 h-1.5 w-1.5 -translate-y-1/2 rotate-45 bg-primary"
                style={{ left: `calc(${progressMarkerPct}% - 3px)` }}
              />
            </div>
          ) : null}
        </div>
      </section>

      {/* Desktop play actions collapse to pause plus sound; map, style, and settings remain one pause menu away. */}
      <div className="safe-pt pointer-events-auto absolute left-1/2 top-3 hidden -translate-x-1/2 lg:block">
        <div className="hud-panel flex h-10 items-center rounded-hud p-1">
          <Button type="button" variant="ghost" size="sm" onClick={pauseGame} className="h-8 px-2.5">
            <Pause className="h-3.5 w-3.5" aria-hidden="true" />
            Pause
          </Button>
          <span className="mx-0.5 h-4 w-px bg-border" aria-hidden="true" />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={settings.sound ? "Mute sound" : "Enable sound"}
            onClick={() => {
              const sound = !settings.sound;
              updateSettings({ sound });
              send({ type: "apply-settings", settings: { sound } });
            }}
            className="h-8 w-8"
          >
            {settings.sound ? <Volume2 className="h-3.5 w-3.5" aria-hidden="true" /> : <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />}
          </Button>
        </div>
      </div>

      {/* Small screens keep pause reachable without crowding the corner instruments. */}
      <div className="safe-pr pointer-events-auto absolute right-3 top-32 sm:right-4 sm:top-40 lg:hidden">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Pause"
          onClick={pauseGame}
          className="hud-panel text-foreground"
        >
          <Pause className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>

      <div className="safe-pr pointer-events-auto absolute right-3 top-3 sm:right-4 sm:top-4">
        <Minimap
          world={world}
          player={playerPos}
          discovered={discovered}
          onOpenMap={() => openOverlay("map")}
        />
      </div>

      <PlaceBanner />

      <AnimatePresence>
        {prompt ? (
          <motion.div
            key="interaction-prompt"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 4 }}
            transition={{ duration: 0.16, ease: EASE_OUT }}
            className={cn(
              "safe-pb absolute left-1/2 -translate-x-1/2 sm:bottom-28",
              chatOpen ? "bottom-72" : "bottom-36",
            )}
            role="status"
            aria-live="polite"
          >
            <div className="hud-panel pointer-events-auto flex h-10 max-w-[calc(100vw-2rem)] items-center gap-2 rounded-hud px-2.5">
              {coarse ? (
                <Hand className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
              ) : (
                <kbd className="keycap text-primary">E</kbd>
              )}
              <span className="max-w-48 truncate text-sm font-medium text-foreground sm:max-w-64">{prompt.label}</span>
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
