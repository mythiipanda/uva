import { motion } from "motion/react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Radio-row of engraved segments; the active one fills with orange.
 * Roving tabindex + arrow keys, as a radiogroup expects. */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
}: {
  value: T;
  options: Array<{ value: T; label: ReactNode; ariaLabel?: string }>;
  onChange: (value: T) => void;
  ariaLabel: string;
}) {
  const move = (from: number, step: number) => {
    const next = (from + step + options.length) % options.length;
    onChange(options[next]!.value);
  };
  return (
    <div role="radiogroup" aria-label={ariaLabel} className="flex flex-wrap gap-1.5">
      {options.map((option, index) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={option.ariaLabel}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => {
              const radios = event.currentTarget.parentElement?.querySelectorAll('[role="radio"]');
              const focus = (i: number) => (radios?.[i] as HTMLElement | undefined)?.focus();
              if (event.key === "ArrowRight" || event.key === "ArrowDown") {
                event.preventDefault();
                move(index, 1);
                focus((index + 1) % options.length);
              } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
                event.preventDefault();
                move(index, -1);
                focus((index - 1 + options.length) % options.length);
              } else if (event.key === "Home") {
                event.preventDefault();
                move(0, 0);
                focus(0);
              } else if (event.key === "End") {
                event.preventDefault();
                move(options.length - 1, 0);
                focus(options.length - 1);
              }
            }}
            className={cn(
              "press relative inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-xs font-semibold transition-colors",
              active
                ? "border-uva-orange/70 bg-uva-orange/15 text-uva-flame"
                : "border-border text-parchment-dim hover:border-parchment/30 hover:text-parchment",
            )}
          >
            {active ? (
              <motion.span className="h-1.5 w-1.5 rotate-45 bg-uva-orange" aria-hidden="true" />
            ) : null}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/** Engraved switch. */
export function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cn(
        "press relative h-7 w-12 shrink-0 rounded-full border transition-colors",
        checked ? "border-uva-orange/70 bg-uva-orange/25" : "border-border bg-uva-navy",
      )}
    >
      <motion.span
        layout
        transition={{ type: "spring", stiffness: 500, damping: 32 }}
        className={cn(
          "absolute top-1/2 h-5 w-5 -translate-y-1/2 rounded-full",
          checked ? "left-6 bg-uva-orange" : "left-1 bg-parchment-dim",
        )}
        aria-hidden="true"
      />
    </button>
  );
}
