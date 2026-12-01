import { MapPin, Settings2, Shirt } from "lucide-react";
import { motion } from "motion/react";
import { MagneticButton } from "@/components/motion/button/magnetic";
import { useInterfaceStore } from "@/lib/store";
import { useInterface } from "@/lib/context";

const HINTS = [
  ["WASD", "walk"],
  ["Shift", "sprint"],
  ["Space", "jump"],
  ["E", "hitch"],
  ["M", "map"],
  ["Enter", "chat"],
  ["⌘K", "places"],
  ["Esc", "pause"],
] as const;

/**
 * The engraved title plate over the live scene. Enter Grounds is the one
 * loud object on the screen; everything else is letterpress.
 */
export function StartMenu() {
  const { send } = useInterface();
  const enterGrounds = useInterfaceStore((s) => s.enterGrounds);
  const openOverlay = useInterfaceStore((s) => s.openOverlay);
  const discovered = useInterfaceStore((s) => s.discoveredLandmarks.length);

  return (
    <motion.section
      className="engraved-veil pointer-events-auto absolute inset-0 z-30 grid place-items-center overflow-y-auto p-5"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.45, ease: [0.4, 0, 1, 1] } }}
      aria-label="Start menu"
    >
      <div className="flex w-full max-w-3xl flex-col items-center py-8 text-center">
        <motion.p
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.1, duration: 0.5 }}
          className="eyebrow text-uva-orange"
        >
          An unofficial fan-made Grounds explorer
        </motion.p>

        <motion.h1
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.18, duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
          className="mt-5 font-display text-[clamp(3.5rem,11vw,7.5rem)] leading-[0.9] tracking-tight text-parchment"
        >
          UVA
        </motion.h1>
        <motion.p
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.26, duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
          className="font-display text-[clamp(1.6rem,4.5vw,3rem)] font-light italic leading-none tracking-[0.28em] text-parchment/90"
        >
          SIMULATOR
        </motion.p>

        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.36, duration: 0.5 }}
          className="engraved-rule mt-7 w-full max-w-md text-[10px]"
          aria-hidden="true"
        >
          · MDCCCXIX ·
        </motion.div>

        <motion.p
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.42, duration: 0.5 }}
          className="mt-6 max-w-xl text-balance text-sm leading-7 text-parchment-dim sm:text-base"
        >
          Walk the Lawn, climb the Rotunda, repaint Beta Bridge, and find the
          marks of the Seven Society. After dusk, the Grounds open up.
        </motion.p>

        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.5, duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
          className="mt-10 flex flex-col items-center gap-5"
        >
          <MagneticButton
            strength={0.3}
            sound
            autoFocus
            onClick={() => {
              send({ type: "enter-grounds" });
              enterGrounds();
            }}
            className="h-14 rounded-full bg-uva-orange px-12 text-[15px] font-black uppercase tracking-[0.22em] text-uva-navy shadow-[0_18px_50px_-14px_rgb(229_114_0/0.55),0_0_0_1px_rgb(255_138_18/0.35)] hover:bg-uva-flame focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-parchment"
          >
            Enter Grounds
          </MagneticButton>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => openOverlay("customize")}
              className="press chip hover-lift inline-flex h-10 items-center gap-2 rounded-full px-5 text-[11px] font-bold uppercase tracking-[0.16em] text-parchment-dim hover:border-parchment/30 hover:text-parchment focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-uva-orange"
            >
              <Shirt className="h-3.5 w-3.5 text-uva-orange" aria-hidden="true" />
              Customize
            </button>
            <button
              type="button"
              onClick={() => openOverlay("settings")}
              aria-label="Open settings"
              className="press chip hover-lift inline-flex h-10 w-10 items-center justify-center rounded-full text-parchment-dim hover:border-parchment/30 hover:text-parchment focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-uva-orange"
            >
              <Settings2 className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </motion.div>

        {discovered > 0 ? (
          <motion.p
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="mt-6 inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-uva-orange"
          >
            <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
            {discovered} landmark{discovered === 1 ? "" : "s"} on your register
          </motion.p>
        ) : null}

        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.62, duration: 0.5 }}
          className="mt-12 flex max-w-lg flex-wrap items-center justify-center gap-x-4 gap-y-2"
        >
          {HINTS.map(([key, action]) => (
            <span key={key} className="inline-flex items-center gap-1.5 text-[11px] text-parchment-dim/80">
              <kbd className="chip rounded-md px-1.5 py-0.5 font-sans text-[10px] font-semibold text-parchment">
                {key}
              </kbd>
              {action}
            </span>
          ))}
        </motion.div>

        <motion.p
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.7, duration: 0.5 }}
          className="mt-9 max-w-md text-[10.5px] leading-5 text-parchment-dim/60"
        >
          Built from OpenStreetMap data © OpenStreetMap contributors, ODbL.
          Not affiliated with, endorsed by, or sponsored by the University of
          Virginia.
        </motion.p>
      </div>
    </motion.section>
  );
}
