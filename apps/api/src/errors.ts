import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { ZodError } from 'zod';

export class ApiFailure extends Error {
  constructor(
    readonly status: ContentfulStatusCode,
    readonly code: string,
    message: string,
    readonly hint?: string,
    readonly path?: string,
  ) {
    super(message);
  }
}

export function errorBody(code: string, message: string, hint?: string, path?: string) {
  return { error: { code, message, ...(path ? { path } : {}), ...(hint ? { hint } : {}) } };
}

export function zodToFailure(err: ZodError, where: string): ApiFailure {
  const issue = err.issues[0]!;
  const path = issue.path.join('.');
  return new ApiFailure(
    400,
    'validation_error',
    `${where} invalide : ${issue.message}`,
    'Corrigez le champ indiqué ; la spécification complète est à GET /v1/openapi.json.',
    path || undefined,
  );
}

export function sendFailure(c: Context, e: ApiFailure) {
  return c.json(errorBody(e.code, e.message, e.hint, e.path), e.status);
}
