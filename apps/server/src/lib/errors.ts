import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';

export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Record<string, string>;
  constructor(status: number, code: string, message: string, details?: Record<string, string>) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (message: string, details?: Record<string, string>) => new HttpError(400, 'bad_request', message, details);
export const unauthorized = (message = 'Bitte melden Sie sich an.') => new HttpError(401, 'unauthorized', message);
export const forbidden = (message = 'Dafür fehlt Ihnen die Berechtigung.') => new HttpError(403, 'forbidden', message);
export const notFound = (message = 'Nicht gefunden.') => new HttpError(404, 'not_found', message);
export const conflict = (message: string, details?: Record<string, string>) => new HttpError(409, 'conflict', message, details);
export const tooMany = (message = 'Zu viele Anfragen. Bitte später erneut versuchen.') => new HttpError(429, 'too_many_requests', message);

export function zodDetails(err: ZodError): Record<string, string> {
  const details: Record<string, string> = {};
  for (const issue of err.issues) {
    const key = issue.path.length ? issue.path.join('.') : '_';
    if (!details[key]) details[key] = issue.message;
  }
  return details;
}

export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((error: FastifyError | Error, request: FastifyRequest, reply: FastifyReply) => {
    if (error instanceof HttpError) {
      return reply.status(error.status).send({ error: { code: error.code, message: error.message, details: error.details } });
    }
    if (error instanceof ZodError) {
      return reply.status(400).send({ error: { code: 'validation', message: 'Bitte prüfen Sie Ihre Eingaben.', details: zodDetails(error) } });
    }
    const fe = error as FastifyError;
    if (fe.statusCode === 429) {
      return reply.status(429).send({ error: { code: 'too_many_requests', message: 'Zu viele Anfragen. Bitte warten Sie einen Moment.' } });
    }
    if (fe.code === 'FST_REQ_FILE_TOO_LARGE' || fe.statusCode === 413) {
      return reply.status(413).send({ error: { code: 'too_large', message: 'Die Datei ist zu groß.' } });
    }
    if (fe.validation || (fe.statusCode && fe.statusCode >= 400 && fe.statusCode < 500)) {
      return reply.status(fe.statusCode ?? 400).send({ error: { code: fe.code ?? 'bad_request', message: fe.message } });
    }
    const msg = String((error as { message?: string }).message ?? '');
    if (/UNIQUE constraint failed|duplicate key value|Duplicate entry/i.test(msg)) {
      return reply.status(409).send({ error: { code: 'conflict', message: 'Ein Eintrag mit diesen Daten existiert bereits.' } });
    }
    if (/FOREIGN KEY constraint failed|violates foreign key constraint|foreign key constraint fails/i.test(msg)) {
      return reply.status(409).send({ error: { code: 'conflict', message: 'Der Eintrag wird noch verwendet oder verweist auf nicht vorhandene Daten.' } });
    }
    request.log.error({ err: error }, 'Unhandled error');
    return reply.status(500).send({ error: { code: 'internal', message: 'Interner Serverfehler.' } });
  });

}
