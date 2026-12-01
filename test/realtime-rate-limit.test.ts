import { describe, expect, it } from "vitest";
import { MessageRateLimiter, REALTIME_RATE_LIMITS } from "../src/game/net/rate-limit";

describe("MessageRateLimiter", () => {
  it("allows the configured burst and then rejects messages", () => {
    const limiter = new MessageRateLimiter({ chat: { capacity: 2, refillPerSecond: 1 } });

    expect(limiter.consume("chat", 1000)).toBe(true);
    expect(limiter.consume("chat", 1000)).toBe(true);
    expect(limiter.consume("chat", 1000)).toBe(false);
  });

  it("refills tokens over time without exceeding capacity", () => {
    const limiter = new MessageRateLimiter({ chat: { capacity: 2, refillPerSecond: 1 } });

    expect(limiter.consume("chat", 1000)).toBe(true);
    expect(limiter.consume("chat", 1000)).toBe(true);
    expect(limiter.consume("chat", 1000)).toBe(false);
    expect(limiter.consume("chat", 2000)).toBe(true);
    expect(limiter.consume("chat", 2000)).toBe(false);
    expect(limiter.consume("chat", 5000)).toBe(true);
    expect(limiter.consume("chat", 5000)).toBe(true);
    expect(limiter.consume("chat", 5000)).toBe(false);
  });

  it("tracks message families independently", () => {
    const limiter = new MessageRateLimiter({
      chat: { capacity: 1, refillPerSecond: 0.1 },
      emote: { capacity: 1, refillPerSecond: 0.1 },
    });

    expect(limiter.consume("chat", 1000)).toBe(true);
    expect(limiter.consume("chat", 1000)).toBe(false);
    expect(limiter.consume("emote", 1000)).toBe(true);
  });

  it("ships limits that permit movement updates while throttling chat", () => {
    expect(REALTIME_RATE_LIMITS.state.refillPerSecond).toBeGreaterThanOrEqual(10);
    expect(REALTIME_RATE_LIMITS.chat.refillPerSecond).toBeLessThan(REALTIME_RATE_LIMITS.state.refillPerSecond);
    expect(REALTIME_RATE_LIMITS.message.capacity).toBeGreaterThan(0);
  });
});
