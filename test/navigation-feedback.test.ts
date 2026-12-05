import { describe, expect, it } from "vitest";
import { navigationTeleportFeedback } from "../src/ui/navigation-feedback";

describe("navigation teleport feedback copy", () => {
  it("describes exact arrivals without approach language", () => {
    expect(navigationTeleportFeedback({
      type: "navigation-teleport-result",
      status: "arrived",
      landmarkId: "the-lawn",
      landmarkName: "The Lawn",
      arrival: "exact",
      arrivalOffset: 0,
      x: 0,
      z: 0,
      groundY: 1,
    })).toEqual({
      title: "Arrived at The Lawn",
      status: "success",
    });
  });

  it("describes composed arrivals as outdoor approaches", () => {
    const feedback = navigationTeleportFeedback({
      type: "navigation-teleport-result",
      status: "arrived",
      landmarkId: "scott-stadium",
      landmarkName: "Scott Stadium",
      arrival: "outdoor-approach",
      arrivalOffset: 154,
      x: 0,
      z: 0,
      groundY: 1,
    });
    expect(feedback).toEqual({
      title: "Arrived at the outdoor approach to Scott Stadium",
      status: "success",
    });
    expect(feedback.title).not.toBe("Arrived at Scott Stadium");
  });

  it("uses honest retry copy when the world is not ready", () => {
    expect(navigationTeleportFeedback({
      type: "navigation-teleport-result",
      status: "world-not-ready",
      landmarkId: "rotunda",
    }, "Rotunda")).toEqual({
      title: "The Grounds are still loading",
      description: "Try again in a moment.",
      status: "neutral",
    });
  });

  it("uses concise failure copy when no safe destination exists", () => {
    expect(navigationTeleportFeedback({
      type: "navigation-teleport-result",
      status: "no-safe-destination",
      landmarkId: "rotunda",
      landmarkName: "Rotunda",
    })).toEqual({
      title: "Rotunda is not safely reachable right now",
      status: "error",
    });
  });
});
