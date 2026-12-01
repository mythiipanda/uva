import { Keyboard, Map, Pause, Settings2, Shirt, Volume2, VolumeX } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { DynamicIsland, DynamicIslandView } from "@/components/motion/dynamic-island";
import { NumberTicker } from "@/components/motion/number-ticker";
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
        (status === "degraded" || status === "connecting") && "animate-flicker bg-uva-yellow",
        status === "offline" && "bg-parchment-dim/50",
      )}
    />
  );
}

/** Live overlay during play: island status, objectives, minimap, prompt. */
export function Hud() {
  const { send } = useInterface();
  const phase = useInterfaceStore((s) => s.phase);
  const world = useInterfaceStore((s) => s.world);
  const placeName = useInterfaceStore((s) => s.placeName);
  const playerPos = useInterfaceStore((s) => s.playerPos);
  const discovered = useInterfaceStore((s) => s.discoveredLandmarks);
  const marksFound = useInterfaceStore((s) => s.progress.foundSevenMarks.length);
  const onlineCount = useInterfaceStore((s) => s.onlineCount);
  const network = useInterfaceStore((s) => s.network);
  const prompt = useInterfaceStore((s) => s.prompt);
  const settings = useInterfaceStore((s) => s.settings);
  const updateSettings = useInterfaceStore((s) => s.updateSettings);
  const openOverlay = useInterfaceStore((s) => s.openOverlay);
  const fps = useInterfaceStore((s) => s.fps);

  const [islandView, setIslandView] = useState<string | null>(null);
  if (phase !== "game") return null;

  const foundCount = discovered.length;
  const total = (world?.landmarks ?? []).filter((l) => !l.hidden).length;
  const remaining = total - foundCount;
  const objective =
    remaining > 0
      ? `Register ${remaining} more landmark${remaining === 1 ? "" : "s"} across the Grounds`
      : total > 0
        ? marksFound < 7
          ? `Every landmark registered — ${7 - marksFound} society mark${7 - marksFound === 1 ? "" : "s"} remain`
          : "The Grounds are yours"
        : "Walk the Lawn";

  return (
    <div className="pointer-events-none absolute inset-0 z-20">
      {/* Island: place + session, expandable for quick actions */}
      <div className="safe-pt pointer-events-auto absolute left-1/2 top-3 hidden -translate-x-1/2 sm:block">
        <DynamicIsland
          view={islandView}
          className="border border-parchment/15 bg-uva-ink/90 text-parchment backdrop-blur-xl"
          compact={
            <button
              type="button"
              onClick={() => setIslandView(islandView === null ? "status" : null)}
              className="flex items-center gap-2.5 px-1 py-0.5 text-left"
              aria-expanded={islandView === "status"}
            >
              <StatusDot status={network} />
              <span className="font-display text-sm text-parchment">
                {placeName ?? "The Grounds"}
              </span>
              <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-parchment-dim">
                {SEASON_LABEL[settings.season]} · {TIME_LABEL[settings.timeOfDay]}
              </span>
              {onlineCount > 0 ? (
                <span className="text-[10px] font-semibold text-uva-cyan">{onlineCount} online</span>
              ) : null}
            </button>
          }
        >
          <DynamicIslandView id="status" className="w-[19rem]">
            <div className="flex flex-col gap-3">
              <p className="eyebrow text-uva-orange">On the register</p>
              <p className="text-sm leading-6 text-parchment">{objective}</p>
              <div className="flex items-center gap-2 border-t border-border/70 pt-3">
                <button
                  type="button"
                  onClick={() => openOverlay("map")}
                  className="press chip inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold text-parchment"
                >
                  <Map className="h-3.5 w-3.5 text-uva-orange" aria-hidden="true" /> Map
                </button>
                <button
                  type="button"
                  onClick={() => openOverlay("customize")}
                  className="press chip inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold text-parchment"
                >
                  <Shirt className="h-3.5 w-3.5 text-uva-orange" aria-hidden="true" /> Style
                </button>
                <button
                  type="button"
                  onClick={() => openOverlay("settings")}
                  className="press chip inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold text-parchment"
                >
                  <Settings2 className="h-3.5 w-3.5 text-uva-orange" aria-hidden="true" /> Settings
                </button>
                <button
                  type="button"
                  aria-label={settings.sound ? "Mute sound" : "Enable sound"}
                  onClick={() => {
                    const sound = !settings.sound;
                    updateSettings({ sound });
                    send({ type: "apply-settings", settings: { sound } });
                  }}
                  className="press chip ml-auto inline-flex h-7 w-7 items-center justify-center rounded-full text-parchment"
                >
                  {settings.sound ? (
                    <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>
          </DynamicIslandView>
        </DynamicIsland>
      </div>

      {/* Mobile pause chip: the island is desktop-only, so small screens
          get their own way into the pause sheet. */}
      <div className="safe-pt pointer-events-auto absolute left-1/2 top-3 -translate-x-1/2 sm:hidden">
        <button
          type="button"
          aria-label="Pause"
          onClick={() => {
            openOverlay("pause");
            send({ type: "pause" });
          }}
          className="press chip inline-flex h-9 w-9 items-center justify-center rounded-full text-parchment"
        >
          <Pause className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {/* Objectives plaque */}
      <motion.div
        initial={{ opacity: 0, x: -12 }}
        animate={{ opacity: 1, x: 0 }}
        className="safe-pl plaque pointer-events-auto absolute left-3 top-3 w-40 rounded-xl p-4 sm:left-4 sm:top-4 sm:w-56"
      >
        <p className="eyebrow text-uva-orange">Bucket list</p>
        <p className="mt-2 font-display text-3xl text-parchment">
          <NumberTicker value={foundCount} />
          <span className="ml-1 text-sm text-parchment-dim">/ {total}</span>
        </p>
        <p className="mt-1.5 text-xs leading-5 text-parchment-dim">{objective}</p>
        <div className="mt-3 flex gap-1.5" aria-label={`${marksFound} of 7 society marks found`}>
          {Array.from({ length: 7 }).map((_, i) => (
            <span
              key={i}
              className={cn(
                "h-2 w-2 rotate-45 border",
                i < marksFound ? "border-uva-yellow bg-uva-yellow" : "border-parchment-dim/40",
              )}
            />
          ))}
        </div>
      </motion.div>

      {/* Minimap + session badge */}
      <div className="safe-pr pointer-events-auto absolute right-3 top-3 flex flex-col items-end gap-2 sm:right-4 sm:top-4">
        <Minimap
          world={world}
          player={playerPos}
          discovered={discovered}
          onOpenMap={() => openOverlay("map")}
        />
        <div className="chip inline-flex items-center gap-2 rounded-full px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-parchment-dim">
          <StatusDot status={network} />
          {network === "online" ? `${onlineCount} online` : network}
          {fps !== null ? (
            <span className="hidden text-parchment-dim/60 sm:inline">· {fps}fps</span>
          ) : null}
        </div>
      </div>

      {/* Interaction prompt */}
      <AnimatePresence mode="wait">
        {prompt ? (
          <motion.div
            key={prompt.id}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 6 }}
            className="safe-pb absolute bottom-24 left-1/2 -translate-x-1/2 sm:bottom-28"
            role="status"
            aria-live="polite"
          >
            <div className="plaque pointer-events-auto inline-flex items-center gap-2.5 rounded-full py-2 pl-3 pr-5">
              <kbd className="animate-keypulse chip rounded-lg px-2 py-0.5 text-xs font-black text-uva-orange">
                E
              </kbd>
              <span className="text-sm font-semibold text-parchment">{prompt.label}</span>
            </div>
          </motion.div>
        ) : (
          <motion.div
            key="hints"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: { delay: 1.2 } }}
            exit={{ opacity: 0 }}
            className="safe-pb absolute bottom-24 left-1/2 hidden -translate-x-1/2 items-center gap-2 text-[11px] text-parchment-dim/70 sm:bottom-28 sm:flex"
          >
            <Keyboard className="h-3.5 w-3.5" aria-hidden="true" />
            WASD walk · M map · Enter chat · Esc pause
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
