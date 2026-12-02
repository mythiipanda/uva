import { X } from "lucide-react";
import { motion } from "motion/react";
import { useRef, type ReactNode } from "react";
import { SPRING_PANEL } from "@/lib/ease";
import { useFocusTrap } from "@/lib/hooks/use-focus-trap";
import { cn } from "@/lib/utils";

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
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  className?: string;
  panelClassName?: string;
  closeLabel?: string;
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
      transition={{ duration: 0.2 }}
      className={cn(
        "pointer-events-auto absolute inset-0 z-40 flex items-stretch justify-center bg-uva-ink/60 p-3 sm:items-center sm:p-6",
        "safe-pt safe-pb safe-pl safe-pr",
        className,
      )}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <motion.div
        ref={panelRef}
        tabIndex={-1}
        initial={{ opacity: 0, y: 18, scale: 0.985 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 10, scale: 0.99 }}
        transition={SPRING_PANEL}
        className={cn(
          "plaque-solid relative flex max-h-full w-full max-w-xl flex-col overflow-hidden rounded-2xl",
          panelClassName,
        )}
      >
        <header className="flex items-center justify-between gap-4 border-b border-border px-5 py-4 sm:px-6">
          <h2 className="min-w-0 truncate text-xl font-semibold leading-tight text-parchment">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={closeLabel}
            className="press -mr-1 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-parchment-dim transition-colors hover:bg-white/6 hover:text-parchment focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-uva-orange"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </header>
        <div className="scroll-gutter min-h-0 flex-1 px-5 py-5 sm:px-7">{children}</div>
      </motion.div>
    </motion.div>
  );
}
