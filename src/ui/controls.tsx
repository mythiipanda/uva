import { motion } from "motion/react";
import { forwardRef, type InputHTMLAttributes, type ReactNode } from "react";
import { SPRING_LAYOUT } from "@/lib/ease";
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
          "chip h-11 w-full rounded-control px-3 text-base font-medium text-foreground outline-none transition-colors sm:h-10",
          "placeholder:font-normal placeholder:text-muted-foreground/75",
          "focus:border-primary/70 focus:ring-2 focus:ring-ring/30",
          "aria-invalid:border-destructive/70 aria-invalid:ring-2 aria-invalid:ring-destructive/20",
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
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className="chip flex w-full flex-wrap items-stretch gap-0.5 rounded-control p-0.5"
    >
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
              "press inline-flex h-9 min-w-16 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-control px-3 text-xs font-semibold transition-colors",
              active
                ? "bg-primary/15 text-primary-strong"
                : "text-muted-foreground hover:bg-foreground/5 hover:text-foreground",
            )}
          >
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
      className="press inline-flex h-10 w-14 shrink-0 items-center justify-center rounded-control transition-colors hover:bg-foreground/5"
    >
      <span
        className={cn(
          "press relative h-7 w-12 shrink-0 rounded-full border transition-colors",
          checked ? "border-primary/70 bg-primary/25" : "border-border bg-muted",
        )}
        aria-hidden="true"
      >
        <motion.span
          layout
          transition={SPRING_LAYOUT}
          className={cn(
            "absolute top-1/2 h-5 w-5 -translate-y-1/2 rounded-full",
            checked ? "left-6 bg-primary" : "left-1 bg-muted-foreground",
          )}
          aria-hidden="true"
        />
      </span>
    </button>
  );
}
