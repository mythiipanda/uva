import { motion } from "motion/react";
import { forwardRef, type InputHTMLAttributes, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Shared text field material. Behavior stays native; the primitive only owns
 * the shell's field sizing, surface, placeholder and focus treatment. */
export const TextInput = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  function TextInput({ className, ...props }, ref) {
    return (
      <input
        ref={ref}
        {...props}
        className={cn(
          "chip h-10 w-full rounded-control px-3 text-base font-medium text-foreground outline-none transition-colors",
          "placeholder:font-normal placeholder:text-muted-foreground/70 focus:border-primary/70",
          "disabled:cursor-not-allowed disabled:opacity-50",
          className,
        )}
      />
    );
  },
);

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
              "press relative inline-flex h-9 items-center gap-1.5 rounded-control border px-3.5 text-xs font-semibold transition-colors",
              active
                ? "border-primary/70 bg-primary/15 text-primary-strong"
                : "border-border text-muted-foreground hover:border-border-strong hover:text-foreground",
            )}
          >
            {active ? (
              <motion.span className="h-1.5 w-1.5 rotate-45 bg-primary" aria-hidden="true" />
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
        checked ? "border-primary/70 bg-primary/25" : "border-border bg-muted",
      )}
    >
      <motion.span
        layout
        transition={{ type: "spring", stiffness: 500, damping: 32 }}
        className={cn(
          "absolute top-1/2 h-5 w-5 -translate-y-1/2 rounded-full",
          checked ? "left-6 bg-primary" : "left-1 bg-muted-foreground",
        )}
        aria-hidden="true"
      />
    </button>
  );
}
