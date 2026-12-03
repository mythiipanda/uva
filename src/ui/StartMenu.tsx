import { motion } from "motion/react";
import { Button } from "@/components/motion/button";
import { useInterfaceStore } from "@/lib/store";
import { useInterface } from "@/lib/context";

const HINTS = [
  ["WASD", "walk"],
  ["Shift", "sprint"],
  ["Space", "jump"],
  ["Drag", "look"],
  ["E", "interact"],
  ["M", "map"],
  ["Enter", "chat"],
  ["Ctrl/⌘ K", "places"],
  ["Esc", "pause"],
] as const;

/** Title menu over the live scene: one clear invitation, controls, and legal attribution. */
export function StartMenu() {
  const { send } = useInterface();
  const enterGrounds = useInterfaceStore((s) => s.enterGrounds);
  const openOverlay = useInterfaceStore((s) => s.openOverlay);
  const discovered = useInterfaceStore((s) => s.discoveredLandmarks.length);

  return (
    <motion.section
      className="menu-veil pointer-events-auto absolute inset-0 z-30 overflow-y-auto p-5 sm:p-8"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.3 } }}
      aria-label="Start menu"
    >
      <div className="safe-pt safe-pb flex min-h-full items-center">
        <motion.div
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
          className="w-full max-w-xl py-10 text-left"
        >
          <h1 className="font-display text-6xl font-bold leading-none tracking-tight sm:text-7xl text-foreground">
            UVA <span className="font-light text-foreground/80">Simulator</span>
          </h1>
          <p className="mt-5 max-w-md text-pretty text-base leading-7 text-muted-foreground">
            Walk the Lawn, visit the Rotunda, repaint Beta Bridge, and explore the real places and traditions of Grounds.
          </p>

          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Button
              size="lg"
              autoFocus
              onClick={() => {
                send({ type: "enter-grounds" });
                enterGrounds();
              }}
            >
              Enter the Grounds
            </Button>
            <Button variant="secondary" onClick={() => openOverlay("customize")}>
              Customize
            </Button>
            <Button variant="ghost" onClick={() => openOverlay("settings")}>
              Settings
            </Button>
          </div>

          {discovered > 0 ? (
            <p className="mt-4 text-sm font-medium text-primary">
              {discovered} landmark{discovered === 1 ? "" : "s"} on your register
            </p>
          ) : null}

          <div className="mt-10 grid max-w-lg grid-cols-2 gap-x-6 gap-y-2 text-xs text-muted-foreground sm:grid-cols-4">
            {HINTS.map(([key, action]) => (
              <span key={key} className="flex items-center gap-1.5 whitespace-nowrap">
                <kbd className="keycap">{key}</kbd>
                {action}
              </span>
            ))}
          </div>

          <p className="mt-9 max-w-md text-xs leading-5 text-muted-foreground/80">
            An unofficial fan-made Grounds explorer built from OpenStreetMap data © OpenStreetMap contributors, ODbL.
            Not affiliated with, endorsed by, or sponsored by the University of Virginia.
          </p>
        </motion.div>
      </div>
    </motion.section>
  );
}
