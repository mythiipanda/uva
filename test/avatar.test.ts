import { describe, expect, it } from "vitest";
import { createAvatar } from "../src/game/player/Avatar";

describe("first-person local avatar visibility", () => {
  it("hides the whole local body in first person and restores it for third person", () => {
    const avatar = createAvatar();
    expect(avatar.group.visible).toBe(true);

    avatar.setFirstPerson(true);
    expect(avatar.group.visible).toBe(false);

    avatar.setFirstPerson(false);
    expect(avatar.group.visible).toBe(true);
    avatar.dispose();
  });

  it("keeps proof hiding independent from first-person visibility", () => {
    const avatar = createAvatar();
    avatar.setProofHidden(true);
    expect(avatar.group.visible).toBe(false);

    avatar.setFirstPerson(false);
    expect(avatar.group.visible).toBe(false);

    avatar.setProofHidden(false);
    expect(avatar.group.visible).toBe(true);

    avatar.setFirstPerson(true);
    avatar.setProofHidden(true);
    avatar.setProofHidden(false);
    expect(avatar.group.visible).toBe(false);
    avatar.dispose();
  });
});
