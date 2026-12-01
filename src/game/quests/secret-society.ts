import { SEVEN_MARKS, SECRET_PHRASE } from "./catalog";
import type { GameplayEvent, SecretStage, SecretTrigger } from "./types";

export function normalizeChat(text: string): string {
  return text.toLowerCase().replace(/[^a-z]/g, "");
}

export function containsSecretPhrase(text: string): boolean {
  return normalizeChat(text).includes(SECRET_PHRASE);
}

export interface SecretSocietyTracker {
  readonly stage: SecretStage;
  readonly foundMarks: ReadonlySet<string>;
  readonly awakenedHow: SecretTrigger | null;
  /** Typed phrase or statue touch wakes the Society once. */
  awaken(how: SecretTrigger): GameplayEvent[];
  /** Collect a mark by id; emits completion when the seventh lands. */
  collectMark(markId: string): GameplayEvent[];
  restore(awakened: boolean, markIds: readonly string[]): void;
}

/**
 * Hidden progression: dormant -> awakened -> sealed. Awakening requires the
 * phrase or the statue ritual; sealing requires all seven marks and grants
 * glide and the foam saber.
 */
export function createSecretSocietyTracker(): SecretSocietyTracker {
  let stage: SecretStage = "dormant";
  let awakenedHow: SecretTrigger | null = null;
  const foundMarks = new Set<string>();
  const markIds = new Set(SEVEN_MARKS.map((mark) => mark.id));

  function sealEvents(): GameplayEvent[] {
    return [
      { type: "seven-complete" },
      { type: "unlock-granted", unlock: "glide" },
      { type: "unlock-granted", unlock: "foam-saber" },
      { type: "toast", text: "The Seven Society recognizes you. Glide and foam saber unlocked.", tone: "secret" },
    ];
  }

  return {
    get stage() {
      return stage;
    },
    get foundMarks() {
      return foundMarks;
    },
    get awakenedHow() {
      return awakenedHow;
    },
    awaken(how) {
      if (stage !== "dormant") {
        return [{ type: "toast", text: "The Society already hears you.", tone: "secret" }];
      }
      stage = "awakened";
      awakenedHow = how;
      return [
        { type: "seven-awakened", how },
        { type: "toast", text: "Seven marks now hide on Grounds. Find them all.", tone: "secret" },
      ];
    },
    collectMark(markId) {
      if (stage === "dormant" || !markIds.has(markId) || foundMarks.has(markId)) return [];
      foundMarks.add(markId);
      const remaining = markIds.size - foundMarks.size;
      const events: GameplayEvent[] = [{ type: "seven-mark-found", markId, remaining }];
      if (remaining === 0) {
        stage = "sealed";
        events.push(...sealEvents());
      }
      return events;
    },
    restore(awakened, markIdsRestored) {
      foundMarks.clear();
      for (const id of markIdsRestored) {
        if (markIds.has(id)) foundMarks.add(id);
      }
      if (foundMarks.size >= markIds.size) stage = "sealed";
      else stage = awakened || foundMarks.size > 0 ? "awakened" : "dormant";
      awakenedHow = stage === "dormant" ? null : awakenedHow;
    },
  };
}
