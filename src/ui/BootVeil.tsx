import { motion } from "motion/react";

const STAGES = ["Surveying the Grounds", "Raising the columns", "Rolling the Lawn"];

/**
 * The loading veil. It holds until the world data is in and a short brand
 * beat has passed, then lifts to reveal the menu over the live scene.
 */
export function BootVeil({ progress }: { progress: number }) {
  const stage = STAGES[Math.min(STAGES.length - 1, Math.floor(progress * STAGES.length))];
  return (
    <motion.div
      className="engraved-veil pointer-events-auto absolute inset-0 z-50 grid place-items-center"
      exit={{ opacity: 0, transition: { duration: 0.5 } }}
      role="status"
      aria-label="Loading UVA Simulator"
    >
      <div className="flex w-[min(80vw,26rem)] flex-col items-center text-center">
        <p className="eyebrow text-uva-orange">An academical village</p>
        <h1 className="mt-4 font-display text-5xl leading-none tracking-tight text-parchment sm:text-6xl">
          UVA
          <span className="mx-3 inline-block h-1.5 w-1.5 -translate-y-1 rotate-45 bg-uva-orange" aria-hidden="true" />
          <span className="font-light">Simulator</span>
        </h1>
        <div className="engraved-rule mt-5 w-full text-[10px]" aria-hidden="true">
          ◆
        </div>
        <div className="mt-6 h-px w-full overflow-hidden rounded-full bg-parchment/10">
          <motion.div
            className="h-full w-1/3 rounded-full bg-uva-orange"
            animate={{ x: ["-110%", "310%"] }}
            transition={{ duration: 1.4, repeat: Infinity, ease: [0.77, 0, 0.175, 1] }}
          />
        </div>
        <p className="mt-4 text-xs font-medium uppercase tracking-[0.22em] text-parchment-dim">
          {stage}
          <span className="animate-flicker" aria-hidden="true">…</span>
        </p>
        <p className="mt-10 max-w-xs text-[11px] leading-5 text-parchment-dim/70">
          OpenStreetMap contributors · ODbL. Not affiliated with or endorsed by the
          University of Virginia.
        </p>
      </div>
    </motion.div>
  );
}
