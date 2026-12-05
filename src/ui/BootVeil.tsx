import { useEffect } from "react";
import { Button } from "@/components/motion/button";
import { EASE_OUT_CSS } from "@/lib/ease";
import { cn } from "@/lib/utils";
import type { WorldLoadingState } from "@/types/game";
import { bootLoadingSteps, worldLoadingCopy } from "./boot";
import { BOOT_VEIL_FADE_MS } from "./boot-veil-lifecycle";

/**
 * The loading veil. It reports measured phases and facts only — never a
 * smoothed percentage — then lifts to show the menu over the live scene. A
 * failed load names itself instead of stalling silently, with a retry.
 */
export function BootVeil({
  loading,
  exiting = false,
  onRetry,
  onSkip,
}: {
  loading: WorldLoadingState;
  exiting?: boolean;
  onRetry?: () => void;
  onSkip?: () => void;
}) {
  // The pre-React splash in index.html hands off here; remove whichever
  // copy survived so the veil never doubles up.
  useEffect(() => {
    document.getElementById("uva-splash")?.remove();
  }, []);

  const failed = loading.phase === "error";
  const copy = worldLoadingCopy(loading);
  const steps = bootLoadingSteps(loading.phase);

  return (
    <div
      data-boot-veil
      data-state={exiting ? "exiting" : "active"}
      data-world-loading-phase={loading.phase}
      className={`${exiting ? "pointer-events-none" : "pointer-events-auto"} absolute inset-0 z-50 grid place-items-center bg-background/95 px-6`}
      style={{
        opacity: exiting ? 0 : 1,
        transition: `opacity ${BOOT_VEIL_FADE_MS}ms ${EASE_OUT_CSS}`,
      }}
      role={failed ? "alert" : "status"}
      aria-hidden={exiting || undefined}
      inert={exiting || undefined}
      aria-label={failed ? "UVA Simulator world loading failed" : "Loading UVA Simulator"}
    >
      <div className="flex w-full max-w-xs flex-col items-center text-center">
        <h1 className="font-display text-4xl font-semibold tracking-tight text-foreground sm:text-5xl">
          UVA <span className="font-light text-foreground/80">Simulator</span>
        </h1>

        {failed ? (
          <div className="mt-8 flex flex-col items-center gap-4">
            <p className="text-sm leading-6 text-foreground">
              {copy.label}.
              <span className="block text-muted-foreground">{copy.detail}</span>
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              {onRetry ? (
                <Button type="button" size="lg" onClick={onRetry}>
                  Try again
                </Button>
              ) : null}
              {onSkip ? (
                <Button type="button" size="lg" variant="ghost" onClick={onSkip}>
                  Enter the Grounds without the world
                </Button>
              ) : null}
            </div>
          </div>
        ) : (
          <>
            <ol className="mt-8 grid w-full grid-cols-4 gap-2" aria-label="World loading phases">
              {steps.map((step) => (
                <li
                  key={step.id}
                  aria-current={step.state === "active" ? "step" : undefined}
                  className="flex flex-col items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground"
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "h-1.5 w-1.5 rotate-45",
                      step.state === "complete" && "bg-primary",
                      step.state === "active" && "bg-foreground",
                      step.state === "pending" && "bg-muted-foreground/25",
                    )}
                  />
                  <span className={cn(step.state === "pending" && "text-muted-foreground/55")}>{step.label}</span>
                </li>
              ))}
            </ol>
            <p className="mt-4 text-sm text-foreground">{copy.label}</p>
            <p className="mt-1 min-h-4 text-xs leading-4 text-muted-foreground/80" aria-hidden="true">
              {copy.detail}
            </p>
          </>
        )}

        <p className="mt-10 max-w-xs text-xs leading-5 text-muted-foreground/80">
          Map data © OpenStreetMap contributors, ODbL.
          <span className="block">Unofficial fan-made project; not affiliated with or endorsed by the University of Virginia.</span>
        </p>
      </div>
    </div>
  );
}
