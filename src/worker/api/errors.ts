import type { Context } from "hono";

export class ApiError extends Error {
  constructor(public status: 400 | 401 | 403 | 404 | 409, public code: string, message: string) {
    super(message);
  }
}
export const badRequest = (m: string) => new ApiError(400, "bad_request", m);
export const notFound = (m: string) => new ApiError(404, "not_found", m);
export const conflict = (m: string) => new ApiError(409, "conflict", m);
export const forbidden = (m: string) => new ApiError(403, "forbidden", m);

export function errorBody(code: string, message: string) {
  return { error: { code, message } };
}

export async function readJson(c: Context): Promise<Record<string, unknown>> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    throw badRequest("Body must be valid JSON.");
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) throw badRequest("Body must be a JSON object.");
  return body as Record<string, unknown>;
}

export function isUniqueViolation(e: unknown): boolean {
  return String((e as Error)?.message ?? e).includes("UNIQUE");
}

// Field validators. `undefined` means "not provided".
export function optString(b: Record<string, unknown>, key: string, max = 10_000): string | null | undefined {
  const v = b[key];
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v !== "string") throw badRequest(`${key} must be a string.`);
  if (v.length > max) throw badRequest(`${key} is too long.`);
  return v;
}
export function reqString(b: Record<string, unknown>, key: string, min = 1, max = 200): string {
  const v = b[key];
  if (typeof v !== "string") throw badRequest(`${key} is required.`);
  const t = v.trim();
  if (t.length < min || t.length > max) throw badRequest(`${key} must be ${min} to ${max} characters.`);
  return t;
}
export function optStringArray(b: Record<string, unknown>, key: string): string[] | undefined {
  const v = b[key];
  if (v === undefined) return undefined;
  if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) throw badRequest(`${key} must be an array of strings.`);
  return v as string[];
}
export function optBool(b: Record<string, unknown>, key: string): boolean | undefined {
  const v = b[key];
  if (v === undefined) return undefined;
  if (typeof v !== "boolean") throw badRequest(`${key} must be true or false.`);
  return v;
}
export function optInt(b: Record<string, unknown>, key: string): number | undefined {
  const v = b[key];
  if (v === undefined) return undefined;
  if (typeof v !== "number" || !Number.isInteger(v)) throw badRequest(`${key} must be an integer.`);
  return v;
}
export function hexColor(v: unknown, key = "color"): string {
  if (typeof v !== "string" || !/^#[0-9a-fA-F]{6}$/.test(v)) throw badRequest(`${key} must be a hex color like #2563eb.`);
  return v;
}
