// Personal access tokens. Only a SHA-256 hash is stored; plaintext is returned once.
import { ulid } from "ulidx";

async function sha256Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

export async function createToken(db: D1Database, name: string) {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = "todo_" + btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const id = ulid();
  await db
    .prepare("INSERT INTO tokens (id, name, token_hash, created_at) VALUES (?, ?, ?, ?)")
    .bind(id, name, await sha256Hex(token), new Date().toISOString())
    .run();
  return { id, name, token };
}

export async function isValidToken(db: D1Database, token: string): Promise<boolean> {
  const row = await db
    .prepare("SELECT id FROM tokens WHERE token_hash = ? AND revoked_at IS NULL")
    .bind(await sha256Hex(token))
    .first();
  return row !== null;
}

export async function revokeToken(db: D1Database, id: string): Promise<boolean> {
  const r = await db
    .prepare("UPDATE tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL")
    .bind(new Date().toISOString(), id)
    .run();
  return r.meta.changes > 0;
}
