import { motion, useReducedMotion } from "motion/react";
import { Button } from "@/components/motion/button";
import { primeAudioUserGesture } from "@/lib/audio-user-gesture";
import { EASE_OUT } from "@/lib/ease";
import { useInterfaceStore } from "@/lib/store";
import { useInterface } from "@/lib/context";
import { enterButtonLabel, entryWorldNotice } from "./boot";

const CONTROL_GROUPS = [
  { label: "Move", keys: ["WASD", "Shift", "Space"] },
  { label: "Look", keys: ["Drag"] },
  { label: "Explore", keys: ["E", "M", "Ctrl/⌘ K"] },
  { label: "Pause / chat", keys: ["Esc", "Enter"] },
] as const;

/** Title menu over the live scene: one clear invitation, controls, and legal attribution. */
export function StartMenu() {
  const { send } = useInterface();
  const enterGrounds = useInterfaceStore((s) => s.enterGrounds);
  const openOverlay = useInterfaceStore((s) => s.openOverlay);
  const discovered = useInterfaceStore((s) => s.discoveredLandmarks.length);
  const worldLoading = useInterfaceStore((s) => s.worldLoading);
  const reduceMotion = useReducedMotion();
  const entryNotice = entryWorldNotice(worldLoading);

  return (
    <motion.section
      className="menu-veil pointer-events-auto absolute inset-0 z-30 overflow-y-auto p-4 sm:p-8"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.18, ease: EASE_OUT } }}
      transition={{ duration: 0.22, ease: EASE_OUT }}
      aria-label="Start menu"
      data-world-loading-phase={worldLoading.phase}
    >
      <div className="safe-pt safe-pb safe-pl safe-pr flex min-h-full items-end pb-2 sm:items-center sm:pb-0">
        <motion.div
          initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 10 }}
          animate={reduceMotion ? { opacity: 1 } : { opacity: 1, y: 0 }}
          transition={{ duration: 0.26, ease: EASE_OUT }}
          className="plaque mx-auto w-full max-w-md rounded-panel p-5 sm:mx-0 sm:p-7"
        >
          <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
            Central Grounds · Charlottesville
          </p>
          <h1 className="mt-3 font-display text-4xl font-semibold leading-none tracking-tight text-foreground sm:text-5xl">
            UVA <span className="font-light text-foreground/80">Simulator</span>
          </h1>
          <p className="mt-4 max-w-sm text-pretty text-sm leading-6 text-muted-foreground sm:text-base sm:leading-7">
            Walk the Lawn and the paths around it — from the Rotunda to Beta Bridge — in a quiet model of Grounds.
          </p>

          <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:items-center">
            <Button
              size="lg"
              autoFocus
              className="w-full sm:w-auto"
              onClick={() => {
                primeAudioUserGesture();
                send({ type: "enter-grounds" });
                enterGrounds();
              }}
            >
              {enterButtonLabel(worldLoading)}
            </Button>
            <div className="grid grid-cols-2 gap-2 sm:contents">
              <Button
                size="lg"
                variant="secondary"
                className="w-full sm:w-auto"
                onClick={() => openOverlay("customize")}
              >
                Customize
              </Button>
              <Button
                size="lg"
                variant="ghost"
                className="w-full sm:w-auto"
                onClick={() => openOverlay("settings")}
              >
                Settings
              </Button>
            </div>
          </div>

          {entryNotice ? (
            <p className="mt-3 flex items-start gap-2.5 text-xs leading-5 text-muted-foreground" role="status">
              <span
                className={`mt-1.5 h-1.5 w-1.5 shrink-0 rotate-45 ${worldLoading.phase === "error" ? "bg-warning" : "bg-primary"}`}
                aria-hidden="true"
              />
              <span>{entryNotice}</span>
            </p>
          ) : null}

          {discovered > 0 ? (
            <p className="mt-4 flex items-center gap-2.5 text-sm text-muted-foreground">
              <span className="waymark" aria-hidden="true" />
              <span>
                <span className="font-semibold tabular-nums text-primary">{discovered}</span>{" "}
                landmark{discovered === 1 ? "" : "s"} on your register
              </span>
            </p>
          ) : null}

          <div className="mt-6 border-t border-border pt-4">
            <h2 className="sr-only">Controls</h2>
            <dl className="hidden gap-2 text-xs text-muted-foreground pointer-fine:grid">
              {CONTROL_GROUPS.map(({ label, keys }) => (
                <div key={label} className="flex items-center justify-between gap-4">
                  <dt className="shrink-0">{label}</dt>
                  <dd className="flex flex-wrap justify-end gap-1.5">
                    {keys.map((key) => (
                      <kbd key={key} className="keycap whitespace-nowrap">
                        {key}
                      </kbd>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
            <p className="hidden text-xs leading-5 text-muted-foreground pointer-coarse:block">
              Drag to look. Use the on-screen controls to walk, sprint, jump, and interact.
            </p>

            <p className="mt-4 text-xs leading-5 text-muted-foreground/80">
              Unofficial and fan-made. Map data © OpenStreetMap contributors, ODbL. Not affiliated with,
              endorsed by, or sponsored by the University of Virginia.
            </p>
          </div>
        </motion.div>
      </div>
    </motion.section>
  );
}
