import type { ToastStatus } from "@/components/motion/animated-toast-stack";
import type { NavigationTeleportResult } from "@/types/game";

export interface NavigationTeleportFeedback {
  title: string;
  description?: string;
  status: ToastStatus;
}

export function navigationTeleportFeedback(
  outcome: NavigationTeleportResult,
  landmarkName?: string,
): NavigationTeleportFeedback {
  const name = outcome.landmarkName ?? landmarkName ?? "that place";
  if (outcome.status === "arrived") {
    return {
      title: outcome.arrival === "outdoor-approach"
        ? `Arrived at the outdoor approach to ${name}`
        : `Arrived at ${name}`,
      status: "success",
    };
  }
  if (outcome.status === "world-not-ready") {
    return {
      title: "The Grounds are still loading",
      description: "Try again in a moment.",
      status: "neutral",
    };
  }
  return {
    title: `${name === "that place" ? "That place" : name} is not safely reachable right now`,
    status: "error",
  };
}
