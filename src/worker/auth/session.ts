// Stateless signed session cookie. The HMAC key is derived from OWNER_PASSWORD_HASH,
// so changing the password invalidates every session.
import { timingSafeEqual } from "./password";

export const COOKIE_NAME = "session";
const MAX_AGE_SECONDS = 60 * 60 * 24 * 30;

async function hmac(secret: string, data: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data)));
}
const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
const unhex = (s: string) => Uint8Array.from(s.match(/../g) ?? [], (h) => parseInt(h, 16));

export async function createSessionCookie(secret: string): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + MAX_AGE_SECONDS;
  const sig = hex(await hmac(secret, `v1.${exp}`));
  return `${COOKIE_NAME}=v1.${exp}.${sig}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${MAX_AGE_SECONDS}`;
}

export async function hasValidSession(cookieHeader: string | null, secret: string | undefined): Promise<boolean> {
  if (!secret) return false;
  const raw = cookieHeader?.split(/;\s*/).find((c) => c.startsWith(`${COOKIE_NAME}=`))?.slice(COOKIE_NAME.length + 1);
  const m = raw?.match(/^v1\.(\d+)\.([0-9a-f]{64})$/);
  if (!m || Number(m[1]) < Date.now() / 1000) return false;
  return timingSafeEqual(await hmac(secret, `v1.${m[1]}`), unhex(m[2]));
}
