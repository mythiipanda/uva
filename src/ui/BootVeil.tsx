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
      className="engraved-veil pointer-events-auto absolute inset-0 z-50 grid place-items-center"
      exit={{ opacity: 0, transition: { duration: 0.5 } }}
      role="status"
      aria-label={failed ? "UVA Simulator failed to load" : "Loading UVA Simulator"}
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

        {failed ? (
          <div className="mt-7 flex flex-col items-center gap-4">
            <p className="text-sm leading-6 text-parchment">
              The Grounds would not load.
              <span className="block text-xs text-parchment-dim">
                Check your connection and try again.
              </span>
            </p>
            <div className="flex items-center gap-3">
              {onRetry ? (
                <button
                  type="button"
                  onClick={onRetry}
                  className="press chip hover-lift inline-flex h-10 items-center rounded-full px-6 text-xs font-bold uppercase tracking-[0.16em] text-parchment hover:border-parchment/30"
                >
                  Try again
                </button>
              ) : null}
              {onSkip ? (
                <button
                  type="button"
                  onClick={onSkip}
                  className="press inline-flex h-10 items-center rounded-full px-4 text-[11px] font-semibold uppercase tracking-[0.16em] text-parchment-dim/70 hover:text-parchment"
                >
                  Enter anyway
                </button>
              ) : null}
            </div>
          </div>
        ) : (
          <>
            <div
              className="mt-7 h-px w-full overflow-hidden rounded-full bg-parchment/10"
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
            <p className="mt-4 flex w-full items-baseline justify-between text-xs font-medium uppercase tracking-[0.22em] text-parchment-dim">
              <span>
                {bootStageFor(progress)}
                <span className="animate-flicker" aria-hidden="true">…</span>
              </span>
              <span className="text-[10px] tabular-nums tracking-[0.14em] text-parchment-dim/70">
                {percent}%
              </span>
            </p>
          </>
        )}

        <p className="mt-10 max-w-xs text-[11px] leading-5 text-parchment-dim/70">
          OpenStreetMap contributors · ODbL. Not affiliated with or endorsed by the
          University of Virginia.
        </p>
      </div>
    </motion.div>
  );
}
