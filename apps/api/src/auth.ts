import { hash, verify } from '@node-rs/argon2';
import { createHash, randomBytes } from 'node:crypto';
import { and, eq, gt, isNull } from 'drizzle-orm';
import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { apiTokens, sessions } from '@popoche/db';
import type { TokenScope } from '@popoche/core';
import { newId, type Deps } from './deps';
import { errorBody } from './errors';

export const SESSION_COOKIE = 'popoche_session';
const SESSION_DAYS = 30;

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export function hashPassword(password: string): Promise<string> {
  return hash(password);
}

export type Principal =
  { kind: 'session' } | { kind: 'token'; id: string; name: string; scopes: TokenScope[] };

export type AppEnv = { Variables: { principal: Principal } };

export async function login(deps: Deps, c: Context, password: string): Promise<boolean> {
  if (!(await verify(deps.passwordHash, password))) return false;
  const raw = randomBytes(32).toString('base64url');
  const now = deps.clock.now();
  const expires = new Date(now.getTime() + SESSION_DAYS * 86_400_000);
  deps.handle.db
    .insert(sessions)
    .values({ id: sha256(raw), createdAt: now.toISOString(), expiresAt: expires.toISOString() })
    .run();
  setCookie(c, SESSION_COOKIE, raw, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: deps.secureCookies,
    path: '/',
    expires,
  });
  return true;
}

export function logout(deps: Deps, c: Context): void {
  const raw = getCookie(c, SESSION_COOKIE);
  if (raw)
    deps.handle.db
      .delete(sessions)
      .where(eq(sessions.id, sha256(raw)))
      .run();
  deleteCookie(c, SESSION_COOKIE, { path: '/' });
}

export function sessionValid(deps: Deps, c: Context): boolean {
  const raw = getCookie(c, SESSION_COOKIE);
  if (!raw) return false;
  const row = deps.handle.db
    .select()
    .from(sessions)
    .where(
      and(eq(sessions.id, sha256(raw)), gt(sessions.expiresAt, deps.clock.now().toISOString())),
    )
    .get();
  return !!row;
}

export function createToken(deps: Deps, name: string, scopes: TokenScope[]) {
  const raw = `pop_${randomBytes(24).toString('base64url')}`;
  const row = {
    id: newId(),
    name,
    hash: sha256(raw),
    prefix: raw.slice(0, 8),
    scopes: scopes.join(','),
    createdAt: deps.clock.now().toISOString(),
  };
  deps.handle.db.insert(apiTokens).values(row).run();
  return { ...row, token: raw };
}

/**
 * Authentification : session (UI, tous droits) ou jeton Bearer à scopes (agents).
 * GET/HEAD → scope `read` ; toute autre méthode → scope `write`.
 */
export function authMiddleware(deps: Deps): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const header = c.req.header('authorization');
    if (header?.startsWith('Bearer ')) {
      const raw = header.slice(7).trim();
      const row = deps.handle.db
        .select()
        .from(apiTokens)
        .where(and(eq(apiTokens.hash, sha256(raw)), isNull(apiTokens.revokedAt)))
        .get();
      if (!row) {
        return c.json(
          errorBody(
            'unauthorized',
            'Jeton invalide ou révoqué.',
            'Créez un jeton dans Réglages › Accès API.',
          ),
          401,
        );
      }
      const scopes = row.scopes.split(',') as TokenScope[];
      const needed: TokenScope =
        c.req.method === 'GET' || c.req.method === 'HEAD' ? 'read' : 'write';
      if (!scopes.includes(needed)) {
        return c.json(
          errorBody(
            'forbidden',
            `Ce jeton n'a pas le scope « ${needed} ».`,
            'Créez un jeton avec le scope requis.',
          ),
          403,
        );
      }
      deps.handle.db
        .update(apiTokens)
        .set({ lastUsedAt: deps.clock.now().toISOString() })
        .where(eq(apiTokens.id, row.id))
        .run();
      c.set('principal', { kind: 'token', id: row.id, name: row.name, scopes });
      return next();
    }
    if (sessionValid(deps, c)) {
      c.set('principal', { kind: 'session' });
      return next();
    }
    return c.json(
      errorBody(
        'unauthorized',
        'Authentification requise.',
        'Envoyez « Authorization: Bearer <jeton> » (Réglages › Accès API) ou connectez-vous.',
      ),
      401,
    );
  };
}
