import { env } from "cloudflare:workers";
import app from "../src/worker/app";
import { hashPassword } from "../src/worker/auth/password";
import { createToken } from "../src/worker/auth/tokens";

export const PASSWORD = "correct horse battery staple";
let passwordHash: string | undefined;

export const WS = { plat: "01WS000000000000000000PLAT", mobile: "01WS000000000000000000MOBL", personal: "01WS000000000000000000PERS" };
export const VIEW = { all: "01VW000000000000000000ALL0", claude: "01VW000000000000000000CLAU", archive: "01VW000000000000000000ARCH" };

/** Wipe all data, then re-run the seed migration. */
export async function resetDb() {
  const db = env.DB;
  for (const t of ["item_people", "item_tags", "items", "people", "tags", "views", "workstreams", "tokens", "deleted_records"]) {
    await db.prepare(`DELETE FROM ${t}`).run();
  }
  const seed = env.TEST_MIGRATIONS.find((m) => m.name.includes("seed"))!;
  for (const q of seed.queries) await db.prepare(q).run();
}

export async function testEnv() {
  passwordHash ??= await hashPassword(PASSWORD);
  return { DB: env.DB, OWNER_PASSWORD_HASH: passwordHash };
}

export async function rawCall(path: string, init: RequestInit = {}) {
  return app.fetch(new Request("http://localhost" + path, init), await testEnv());
}

/** Authenticated JSON call using a fresh bearer token. */
export async function makeClient() {
  const { token } = await createToken(env.DB, "test");
  return async (method: string, path: string, body?: unknown) => {
    const res = await rawCall(path, {
      method,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, res };
  };
}
