import { motion } from "motion/react";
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
      className="pointer-events-auto absolute inset-0 z-30 overflow-y-auto bg-[linear-gradient(90deg,rgb(7_12_22/0.9),rgb(7_12_22/0.56)_52%,rgb(7_12_22/0.18))] p-5 sm:p-8"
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
          <p className="text-sm font-semibold text-uva-orange">Unofficial fan-made Grounds explorer</p>
          <h1 className="mt-3 text-[clamp(3.1rem,8vw,6.8rem)] font-bold leading-[0.92] tracking-[-0.055em] text-parchment">
            UVA <span className="font-light text-parchment/78">Simulator</span>
          </h1>
          <p className="mt-5 max-w-md text-pretty text-base leading-7 text-parchment-dim">
            Walk the Lawn, visit the Rotunda, repaint Beta Bridge, and explore the real places and traditions of Grounds.
          </p>

          <div className="mt-8 flex flex-wrap items-center gap-3">
            <button
              type="button"
              autoFocus
              onClick={() => {
                send({ type: "enter-grounds" });
                enterGrounds();
              }}
              className="press inline-flex h-12 items-center rounded-xl bg-uva-orange px-7 text-base font-semibold text-uva-navy shadow-[0_14px_34px_rgb(0_0_0/0.32)] hover:bg-uva-flame focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-parchment"
            >
              Enter the Grounds
            </button>
            <button
              type="button"
              onClick={() => openOverlay("customize")}
              className="press inline-flex h-11 items-center rounded-xl border border-white/12 bg-white/6 px-5 text-sm font-semibold text-parchment hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-uva-orange"
            >
              Customize
            </button>
            <button
              type="button"
              onClick={() => openOverlay("settings")}
              className="press inline-flex h-11 items-center rounded-xl px-4 text-sm font-semibold text-parchment-dim hover:bg-white/6 hover:text-parchment focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-uva-orange"
            >
              Settings
            </button>
          </div>

          {discovered > 0 ? (
            <p className="mt-4 text-sm font-medium text-uva-orange">
              {discovered} landmark{discovered === 1 ? "" : "s"} on your register
            </p>
          ) : null}

          <div className="mt-10 grid max-w-lg grid-cols-2 gap-x-6 gap-y-2 text-xs text-parchment-dim sm:grid-cols-4">
            {HINTS.map(([key, action]) => (
              <span key={key} className="flex items-center gap-1.5 whitespace-nowrap">
                <kbd className="rounded-md border border-white/10 bg-white/7 px-1.5 py-0.5 font-sans text-[10px] font-semibold text-parchment">
                  {key}
                </kbd>
                {action}
              </span>
            ))}
          </div>

          <p className="mt-9 max-w-md text-[11px] leading-5 text-parchment-dim/70">
            Built from OpenStreetMap data © OpenStreetMap contributors, ODbL. Not affiliated with,
            endorsed by, or sponsored by the University of Virginia.
          </p>
        </motion.div>
      </div>
    </motion.section>
  );
}
