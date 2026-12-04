import { useEffect } from "react";
import { Button } from "@/components/motion/button";
import { EASE_OUT_CSS } from "@/lib/ease";
import { bootStageFor } from "./boot";
import { BOOT_VEIL_FADE_MS } from "./boot-veil-lifecycle";

/**
 * The loading veil. Its bar is a real measure — world-data bytes fill the
 * first stretch and the reveal beat the rest — held under a short brand
 * minimum, then lifted to show the menu over the live scene. A failed
 * world fetch names itself instead of stalling silently, with a retry.
 */
export function BootVeil({
  progress,
  failed = false,
  exiting = false,
  onRetry,
  onSkip,
}: {
  progress: number;
  failed?: boolean;
  exiting?: boolean;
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
    <div
      data-boot-veil
      data-state={exiting ? "exiting" : "active"}
      className={`${exiting ? "pointer-events-none" : "pointer-events-auto"} absolute inset-0 z-50 grid place-items-center bg-background/90`}
      style={{
        opacity: exiting ? 0 : 1,
        transition: `opacity ${BOOT_VEIL_FADE_MS}ms ${EASE_OUT_CSS}`,
      }}
      role="status"
      aria-hidden={exiting || undefined}
      inert={exiting || undefined}
      aria-label={failed ? "UVA Simulator failed to load" : "Loading UVA Simulator"}
    >
      <div className="flex w-[min(80vw,24rem)] flex-col items-start">
        <h1 className="font-display text-4xl font-bold tracking-tight text-foreground sm:text-5xl">
          UVA <span className="font-light text-foreground/75">Simulator</span>
        </h1>

        {failed ? (
          <div className="mt-7 flex flex-col items-start gap-4">
            <p className="text-sm leading-6 text-foreground">
              The Grounds would not load.
              <span className="block text-muted-foreground">Check your connection and try again.</span>
            </p>
            <div className="flex items-center gap-3">
              {onRetry ? (
                <Button type="button" onClick={onRetry}>
                  Try again
                </Button>
              ) : null}
              {onSkip ? (
                <Button type="button" variant="ghost" onClick={onSkip}>
                  Enter anyway
                </Button>
              ) : null}
            </div>
          </div>
        ) : (
          <>
            <div
              className="mt-7 h-1 w-full overflow-hidden rounded-full bg-foreground/10"
              role="progressbar"
              aria-valuenow={percent}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Loading progress"
            >
              <div
                className="h-full w-full rounded-full bg-primary"
                style={{
                  transform: `scaleX(${percent / 100})`,
                  transformOrigin: "left center",
                  transition: `transform 240ms ${EASE_OUT_CSS}`,
                }}
              />
            </div>
            <p className="mt-3 flex w-full items-baseline justify-between text-sm text-muted-foreground">
              <span>{bootStageFor(progress)}</span>
              <span className="text-xs tabular-nums text-muted-foreground/80">{percent}%</span>
            </p>
          </>
        )}

        <p className="mt-10 max-w-xs text-xs leading-5 text-muted-foreground/80">
          OpenStreetMap contributors · ODbL. Not affiliated with or endorsed by the University of Virginia.
        </p>
      </div>
    </div>
  );
}
