"use client";

import { forwardRef } from "react";
import { cn } from "@/lib/utils";
import { Button, type ButtonProps } from "./base";

export interface MetallicButtonProps extends Omit<
  ButtonProps,
  "ripple" | "variant"
> {
  /** Quiets the reflective treatment while preserving the rim. */
  paused?: boolean;
}

// The rim and highlight stay quiet: reflection is a material property, not a loop.
export const MetallicButton = forwardRef<
  HTMLButtonElement,
  MetallicButtonProps
>(function MetallicButton(
  { size = "md", paused = false, className, children, ...rest },
  ref,
) {
  return (
    <Button
      ref={ref}
      variant="secondary"
      size={size}
      data-shape={size === "icon" ? "icon" : undefined}
      data-paused={paused || undefined}
      className={cn(
        "metallic-button relative isolate overflow-hidden text-foreground",
        className,
      )}
      {...rest}
    >
      <span aria-hidden="true" className="metallic-button-sheen" />
      <span className="relative z-10 inline-flex items-center justify-center gap-2">
        {children}
      </span>
    </Button>
  );
});
