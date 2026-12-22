import { Hono } from "hono";
import type { Env } from "../env";
import { createToken, revokeToken } from "../auth/tokens";
import { notFound, readJson, reqString } from "./errors";

export const tokens = new Hono<{ Bindings: Env }>();
// Settings needs to show which tokens exist so they can be revoked. Hashes are never returned.
tokens.get("/", async (c) => {
  const r = await c.env.DB.prepare("SELECT id, name, created_at FROM tokens WHERE revoked_at IS NULL ORDER BY created_at DESC").all();
  return c.json({ tokens: r.results });
});
tokens.post("/", async (c) => {
  const b = await readJson(c);
  return c.json(await createToken(c.env.DB, reqString(b, "name", 1, 100)), 201);
});
tokens.delete("/:id", async (c) => {
  if (!(await revokeToken(c.env.DB, c.req.param("id")))) throw notFound("Token not found or already revoked.");
  return c.body(null, 204);
});
