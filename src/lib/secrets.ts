import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

/**
 * Encrypts small secrets (the Google refresh token) before they are written to storage, so a peek at the
 * storage dashboard doesn't reveal them. The key is derived from SESSION_SECRET, which already lives only
 * in the server's environment. Changing SESSION_SECRET therefore makes saved secrets unreadable, and the
 * owner simply presses "Connect Google" again.
 *
 * AES-256-GCM: encrypts and detects tampering in one step. Format: v1.<iv>.<ciphertext>.<tag> (base64url).
 */

const VERSION = "v1";

function key(secret: string): Buffer {
  return Buffer.from(hkdfSync("sha256", secret, "desgro-mcp/store", "secret-box", 32));
}

export function sealSecret(plain: string, secret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(secret), iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [VERSION, iv, body, cipher.getAuthTag()].map((p) => (typeof p === "string" ? p : p.toString("base64url"))).join(".");
}

/** Returns the original text, or null if it was sealed with a different secret or has been altered. */
export function openSecret(sealed: string, secret: string): string | null {
  const [version, iv, body, tag, extra] = sealed.split(".");
  if (version !== VERSION || !iv || !body || !tag || extra !== undefined) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key(secret), Buffer.from(iv, "base64url"));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(body, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}
