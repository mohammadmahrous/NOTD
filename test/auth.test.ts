import { beforeEach, describe, expect, it } from "vitest";
import { PASSWORD, VIEW, makeClient, rawCall, resetDb } from "./helpers";

beforeEach(resetDb);

const json = (body: unknown): RequestInit => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

describe("auth", () => {
  it("returns 401 for every /api route without credentials", async () => {
    const routes: Array<[string, string]> = [
      ["GET", "/api/items"], ["POST", "/api/items"], ["PATCH", "/api/items/x"], ["POST", "/api/items/x/status"],
      ["POST", "/api/items/x/reorder"], ["POST", `/api/views/${VIEW.all}/resolve-closed`],
      ["GET", "/api/workstreams"], ["POST", "/api/workstreams"], ["PATCH", "/api/workstreams/x"], ["DELETE", "/api/workstreams/x"],
      ["GET", "/api/people"], ["POST", "/api/people"], ["PATCH", "/api/people/x"], ["DELETE", "/api/people/x"],
      ["GET", "/api/tags"], ["POST", "/api/tags"], ["PATCH", "/api/tags/x"], ["DELETE", "/api/tags/x"],
      ["GET", "/api/views"], ["POST", "/api/views"], ["PATCH", "/api/views/x"], ["DELETE", "/api/views/x"],
      ["GET", "/api/reference"], ["GET", "/api/sync"], ["GET", "/api/tokens"], ["POST", "/api/tokens"], ["DELETE", "/api/tokens/x"],
    ];
    for (const [method, path] of routes) {
      const res = await rawCall(path, { method });
      expect(res.status, `${method} ${path}`).toBe(401);
      expect((await res.json()) as object).toMatchObject({ error: { code: "unauthorized" } });
    }
  });

  it("rejects a wrong password and accepts the right one with a secure cookie", async () => {
    expect((await rawCall("/login", json({ password: "nope" }))).status).toBe(401);
    expect((await rawCall("/login", json({}))).status).toBe(401);
    const ok = await rawCall("/login", json({ password: PASSWORD }));
    expect(ok.status).toBe(200);
    const cookie = ok.headers.get("Set-Cookie")!;
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/Secure/);
    const withCookie = await rawCall("/api/items", { headers: { Cookie: cookie.split(";")[0] } });
    expect(withCookie.status).toBe(200);
  });

  it("rejects a tampered session cookie", async () => {
    const ok = await rawCall("/login", json({ password: PASSWORD }));
    const value = ok.headers.get("Set-Cookie")!.split(";")[0];
    const res = await rawCall("/api/items", { headers: { Cookie: value.slice(0, -2) + "00" } });
    expect(res.status).toBe(401);
  });

  it("access tokens work until revoked, and plaintext is not stored", async () => {
    const api = await makeClient();
    const created = await api("POST", "/api/tokens", { name: "phone" });
    expect(created.status).toBe(201);
    const { id, token } = created.body;
    expect(token).toMatch(/^todo_/);
    const use = () => rawCall("/api/items", { headers: { Authorization: `Bearer ${token}` } });
    expect((await use()).status).toBe(200);
    const { env } = await import("cloudflare:workers");
    const rows = await env.DB.prepare("SELECT token_hash FROM tokens WHERE id = ?").bind(id).first<{ token_hash: string }>();
    expect(rows!.token_hash).not.toContain(token);
    const listed = (await api("GET", "/api/tokens")).body.tokens;
    expect(listed.map((t: { id: string }) => t.id)).toContain(id);
    expect(JSON.stringify(listed)).not.toContain(token);
    expect((await api("DELETE", `/api/tokens/${id}`)).status).toBe(204);
    expect((await api("GET", "/api/tokens")).body.tokens.map((t: { id: string }) => t.id)).not.toContain(id);
    expect((await use()).status).toBe(401);
    expect((await api("DELETE", `/api/tokens/${id}`)).status).toBe(404);
  });

  it("rejects an unknown bearer token", async () => {
    expect((await rawCall("/api/items", { headers: { Authorization: "Bearer todo_fake" } })).status).toBe(401);
  });
});
