import { X } from "lucide-react";
import { motion } from "motion/react";
import { useRef, type ReactNode } from "react";
import { Button } from "@/components/motion/button";
import { EASE_OUT, SPRING_PANEL } from "@/lib/ease";
import { useFocusTrap } from "@/lib/hooks/use-focus-trap";
import { cn } from "@/lib/utils";

type PanelSize = "sm" | "md" | "lg" | "xl";

const PANEL_SIZE_CLASS: Record<PanelSize, string> = {
  sm: "max-w-md",
  md: "max-w-xl",
  lg: "max-w-3xl",
  xl: "max-w-6xl",
};

/**
 * The shared overlay frame: dim veil, engraved plaque, serif title, close.
 * Every full-screen surface in the shell sits in this so they read as one
 * printed set rather than separate dialogs.
 */
export function PanelChrome({
  title,
  onClose,
  children,
  className,
  panelClassName,
  closeLabel = "Close",
  size = "md",
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  className?: string;
  panelClassName?: string;
  closeLabel?: string;
  size?: PanelSize;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  // A modal surface: focus moves in on open, Tab cycles inside, and focus
  // returns to whatever opened it on close. Escape stays with the shell's
  // overlay stack, so it is deliberately not handled here.
  useFocusTrap(true, panelRef);

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18, ease: EASE_OUT }}
      className={cn(
        "pointer-events-auto absolute inset-0 z-40 flex items-end justify-center bg-background/70 sm:items-center",
        className,
      )}
      style={{
        padding:
          "max(0.75rem, env(safe-area-inset-top)) max(0.75rem, env(safe-area-inset-right)) max(0.75rem, env(safe-area-inset-bottom)) max(0.75rem, env(safe-area-inset-left))",
      }}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <motion.div
        ref={panelRef}
        tabIndex={-1}
        initial={{ opacity: 0, y: 14, scale: 0.992 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 8, scale: 0.996 }}
        transition={SPRING_PANEL}
        className={cn(
          "plaque-solid relative flex max-h-full w-full flex-col overflow-hidden rounded-panel",
          PANEL_SIZE_CLASS[size],
          panelClassName,
        )}
      >
        <header className="flex shrink-0 items-center justify-between gap-4 border-b border-border px-5 py-4 sm:px-6">
          <h2 className="min-w-0 truncate font-display text-xl font-semibold leading-tight tracking-tight text-foreground sm:text-2xl">
            {title}
          </h2>
          <Button
            variant="ghost"
            size="icon"
            onClick={onClose}
            aria-label={closeLabel}
            className="-mr-2 shrink-0 text-muted-foreground hover:text-foreground"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        </header>
        <div className="scroll-gutter min-h-0 flex-1 px-5 py-5 sm:px-6">{children}</div>
      </motion.div>
    </motion.div>
  );
}
