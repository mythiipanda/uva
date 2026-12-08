import type { WorldInputFingerprint } from "./protocol";

export async function fingerprintWorldPackBytes(bytes: ArrayBuffer): Promise<WorldInputFingerprint> {
  const digest = await crypto.subtle.digest("SHA-256", bytes.slice(0));
  return {
    byteLength: bytes.byteLength,
    sha256: [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join(""),
  };
}
