// Personal tokens for the iOS Shortcut. The Shortcut can't hold a login cookie, so
// it sends `Authorization: Bearer lk_…`. Only a SHA-256 hash is stored; the token
// is shown once when made. A token opens /api/voice and nothing else.
import { createHash, randomBytes } from "node:crypto";
import type { Queryable } from "@/lib/db";

const PREFIX = "lk_";

const hash = (token: string) => createHash("sha256").update(token).digest("hex");

export interface TokenRow {
  id: string;
  label: string;
  createdAt: string;
  lastUsedAt: string | null;
}

export async function createToken(q: Queryable, userId: string, label: string, at: string): Promise<{ id: string; token: string }> {
  const token = PREFIX + randomBytes(32).toString("base64url");
  const rows = await q.query<{ id: string }>(
    `insert into api_tokens (user_id, label, token_hash, created_at) values ($1, $2, $3, $4::timestamptz) returning id`,
    [userId, label.slice(0, 60), hash(token), at],
  );
  return { id: rows[0].id, token };
}

export async function listTokens(q: Queryable, userId: string): Promise<TokenRow[]> {
  const rows = await q.query<{ id: string; label: string; created_at: string; last_used_at: string | null }>(
    `select id, label, created_at, last_used_at from api_tokens where user_id = $1 and revoked_at is null order by created_at desc`,
    [userId],
  );
  return rows.map((r) => ({ id: r.id, label: r.label, createdAt: r.created_at, lastUsedAt: r.last_used_at }));
}

export async function revokeToken(q: Queryable, userId: string, id: string, at: string): Promise<void> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return;
  await q.query(`update api_tokens set revoked_at = $3::timestamptz where user_id = $1 and id = $2::uuid and revoked_at is null`, [userId, id, at]);
}

/** The account a bearer token acts for, or null. Marks the token used. */
export async function tokenUser(q: Queryable, authorization: string | null, at: string): Promise<string | null> {
  const m = /^Bearer\s+(lk_[A-Za-z0-9_-]{20,})$/.exec(authorization ?? "");
  if (!m) return null;
  const rows = await q.query<{ user_id: string }>(
    `update api_tokens set last_used_at = $2::timestamptz where token_hash = $1 and revoked_at is null returning user_id`,
    [hash(m[1]), at],
  );
  return rows[0]?.user_id ?? null;
}
