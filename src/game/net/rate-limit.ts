import type { ClientRealtimeMessage } from "../../types/realtime.js";

export interface RateLimitRule {
  capacity: number;
  refillPerSecond: number;
}

export type RealtimeRateLimitKey = ClientRealtimeMessage["type"] | "message" | "rate-limit-notice";

export const REALTIME_RATE_LIMITS: Record<RealtimeRateLimitKey, RateLimitRule> = {
  message: { capacity: 40, refillPerSecond: 24 },
  "rate-limit-notice": { capacity: 1, refillPerSecond: 0.2 },
  hello: { capacity: 4, refillPerSecond: 0.5 },
  state: { capacity: 14, refillPerSecond: 12 },
  chat: { capacity: 3, refillPerSecond: 0.5 },
  emote: { capacity: 4, refillPerSecond: 1 },
  "beta-paint": { capacity: 2, refillPerSecond: 0.25 },
};

interface TokenBucket {
  tokens: number;
  updatedAt: number;
}

export class MessageRateLimiter {
  private readonly rules: Readonly<Record<string, RateLimitRule>>;
  private readonly buckets = new Map<string, TokenBucket>();

  constructor(rules: Readonly<Record<string, RateLimitRule>> = REALTIME_RATE_LIMITS) {
    this.rules = rules;
  }

  consume(key: string, now = Date.now()): boolean {
    const rule = this.rules[key];
    if (!rule || rule.capacity < 1 || rule.refillPerSecond < 0) return false;

    const existing = this.buckets.get(key);
    const bucket = existing ?? { tokens: rule.capacity, updatedAt: now };
    const elapsedMs = Math.max(0, now - bucket.updatedAt);
    const tokens = Math.min(rule.capacity, bucket.tokens + (elapsedMs / 1000) * rule.refillPerSecond);

    if (tokens < 1) {
      bucket.tokens = tokens;
      bucket.updatedAt = now;
      this.buckets.set(key, bucket);
      return false;
    }

    bucket.tokens = tokens - 1;
    bucket.updatedAt = now;
    this.buckets.set(key, bucket);
    return true;
  }

  reset(): void {
    this.buckets.clear();
  }
}
