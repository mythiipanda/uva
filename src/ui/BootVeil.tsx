import { motion } from "motion/react";
import { useEffect } from "react";
import { EASE_OUT_CSS } from "@/lib/ease";
import { bootStageFor } from "./boot";

/**
 * The loading veil. Its bar is a real measure — world-data bytes fill the
 * first stretch and the reveal beat the rest — held under a short brand
 * minimum, then lifted to show the menu over the live scene. A failed
 * world fetch names itself instead of stalling silently, with a retry.
 */
export function BootVeil({
  progress,
  failed = false,
  onRetry,
  onSkip,
}: {
  progress: number;
  failed?: boolean;
  onRetry?: () => void;
  onSkip?: () => void;
}) {
  // The pre-React splash in index.html hands off here; remove whichever
  // copy survived so the veil never doubles up.
  useEffect(() => {
    document.getElementById("uva-splash")?.remove();
  }, []);

  const percent = Math.round(Math.min(Math.max(progress, 0), 1) * 100);
  return (
    <motion.div
      className="pointer-events-auto absolute inset-0 z-50 grid place-items-center bg-uva-ink/92"
      exit={{ opacity: 0, transition: { duration: 0.35 } }}
      role="status"
      aria-label={failed ? "UVA Simulator failed to load" : "Loading UVA Simulator"}
    >
      <div className="flex w-[min(80vw,24rem)] flex-col items-start">
        <h1 className="text-4xl font-bold tracking-[-0.04em] text-parchment sm:text-5xl">
          UVA <span className="font-light text-parchment/72">Simulator</span>
        </h1>

        {failed ? (
          <div className="mt-7 flex flex-col items-start gap-4">
            <p className="text-sm leading-6 text-parchment">
              The Grounds would not load.
              <span className="block text-parchment-dim">Check your connection and try again.</span>
            </p>
            <div className="flex items-center gap-3">
              {onRetry ? (
                <button
                  type="button"
                  onClick={onRetry}
                  className="press inline-flex h-10 items-center rounded-xl bg-uva-orange px-5 text-sm font-semibold text-uva-navy hover:bg-uva-flame"
                >
                  Try again
                </button>
              ) : null}
              {onSkip ? (
                <button
                  type="button"
                  onClick={onSkip}
                  className="press inline-flex h-10 items-center rounded-xl px-3 text-sm font-semibold text-parchment-dim hover:text-parchment"
                >
                  Enter anyway
                </button>
              ) : null}
            </div>
          </div>
        ) : (
          <>
            <div
              className="mt-7 h-1 w-full overflow-hidden rounded-full bg-white/10"
              role="progressbar"
              aria-valuenow={percent}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Loading progress"
            >
              <div
                className="h-full w-full rounded-full bg-uva-orange"
                style={{
                  transform: `scaleX(${percent / 100})`,
                  transformOrigin: "left center",
                  transition: `transform 240ms ${EASE_OUT_CSS}`,
                }}
              />
            </div>
            <p className="mt-3 flex w-full items-baseline justify-between text-sm text-parchment-dim">
              <span>{bootStageFor(progress)}</span>
              <span className="text-xs tabular-nums text-parchment-dim/70">{percent}%</span>
            </p>
          </>
        )}

        <p className="mt-10 max-w-xs text-[11px] leading-5 text-parchment-dim/70">
          OpenStreetMap contributors · ODbL. Not affiliated with or endorsed by the University of Virginia.
        </p>
      </div>
    </motion.div>
  );
}
