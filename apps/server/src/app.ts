import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import { CORE_PERMISSIONS, type PermissionDef } from '@lewnet/shared';
import Fastify, { type FastifyInstance } from 'fastify';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Config } from './config';
import { ModuleRegistry, type AppContext } from './context';
import { registerAdminRoutes } from './core/admin';
import { AuditService } from './core/audit';
import { registerAuthRoutes } from './core/auth/routes';
import { registerAuth } from './core/auth/session';
import { registerCommonRoutes } from './core/common';
import { CustomFieldService } from './core/customFields';
import { EntityRegistry } from './core/entities';
import { FileService } from './core/files';
import { JobScheduler } from './core/jobs';
import { MailService } from './core/mail';
import { NotificationService } from './core/notifications';
import { registerProfileRoutes } from './core/profile';
import { coreSettings, SettingsService } from './core/settings';
import { createUser, ensureSystemRoles } from './core/users';
import { coreMigrations } from './db/coreMigrations';
import { createDb, nowIso, runMigrations } from './db/index';
import { notFound, registerErrorHandler } from './lib/errors';
import { prettyLogStream } from './lib/prettyLog';
import { allModules } from './modules/index';
import type { ServerModule } from './modules/types';
import { APP_VERSION } from './version';

export interface BuildOptions {
  config: Config;
  modules?: ServerModule[];
  logger?: boolean;
}

export async function buildApp(opts: BuildOptions): Promise<{ app: FastifyInstance; ctx: AppContext }> {
  const { config } = opts;
  const modules = opts.modules ?? allModules;
  const app = Fastify({
    logger: opts.logger === false ? false : { level: config.logLevel, ...(config.logPretty ? { stream: prettyLogStream() } : {}) },
    trustProxy: config.trustProxy,
    bodyLimit: 25 * 1024 * 1024,
  });

  await app.register(cookie);
  await app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        fontSrc: ["'self'", 'data:'],
        connectSrc: ["'self'", 'ws:', 'wss:'],
        objectSrc: ["'none'"],
        frameAncestors: ["'self'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
      },
    },
    crossOriginEmbedderPolicy: false,
    hsts: config.baseUrl?.startsWith('https://') ? undefined : false,
  });
  await app.register(rateLimit, { global: false });
  await app.register(multipart, { limits: { fileSize: config.maxUploadBytes, files: 1, fields: 20 } });
  await app.register(websocket, { options: { maxPayload: 16 * 1024 * 1024 } });

  // ------------------------------------------------------------ database & services
  const db = createDb(config);
  await runMigrations(db, [...coreMigrations, ...modules.flatMap((m) => m.migrations ?? [])]);

  const settings = new SettingsService(db);
  for (const def of coreSettings) settings.register(def);
  for (const m of modules) for (const def of m.settings ?? []) settings.register(def);
  await settings.load();

  const mail = new MailService(config, settings, app.log);
  const permissions: PermissionDef[] = [...CORE_PERMISSIONS, ...modules.flatMap((m) => m.permissions)];
  const ctx: AppContext = {
    config,
    db,
    log: app.log,
    version: APP_VERSION,
    settings,
    audit: new AuditService(db),
    mail,
    notifications: new NotificationService(db, mail, config),
    files: new FileService(db, config.dataDir, config.maxUploadBytes),
    customFields: new CustomFieldService(db),
    entities: new EntityRegistry(),
    jobs: new JobScheduler(db, app.log),
    modules: new ModuleRegistry(modules, settings, config),
    permissions,
    shutdownHooks: [],
  };
  app.decorate('ctx', ctx);

  registerErrorHandler(app);
  registerAuth(app, ctx);

  await registerAuthRoutes(app, ctx);
  await registerProfileRoutes(app, ctx);
  await registerAdminRoutes(app, ctx);
  await registerCommonRoutes(app, ctx);

  // core housekeeping job
  ctx.jobs.register({
    name: 'core.cleanup',
    description: 'Abgelaufene Sitzungen, Tokens und alte Benachrichtigungen entfernen',
    intervalMinutes: 60,
    async run(c) {
      const now = nowIso();
      const sessions = await c.db('sessions').where('expires_at', '<', now).delete();
      const tokens = await c.db('one_time_tokens').where('expires_at', '<', now).delete();
      const old = new Date(Date.now() - 180 * 86_400_000).toISOString();
      const notes = await c.db('notifications').whereNotNull('read_at').where('created_at', '<', old).delete();
      await c.settings.load();
      return `${sessions} Sitzungen, ${tokens} Tokens, ${notes} Benachrichtigungen entfernt`;
    },
  });

  // ------------------------------------------------------------ modules
  for (const m of modules) {
    await m.init?.(ctx);
    for (const job of m.jobs ?? []) {
      const original = job.run;
      ctx.jobs.register({ ...job, run: async (c) => (c.modules.isEnabled(m.id) ? original(c) : 'Modul deaktiviert') });
    }
  }
  for (const m of modules) {
    await app.register(
      async (instance) => {
        instance.addHook('onRequest', async () => {
          if (!ctx.modules.isEnabled(m.id)) throw notFound(`Das Modul „${m.name}“ ist deaktiviert.`);
        });
        await m.register(instance, ctx);
      },
      { prefix: `/api/${m.id}` },
    );
    if (m.registerPublic) {
      await app.register(
        async (instance) => {
          instance.addHook('onRequest', async () => {
            if (!ctx.modules.isEnabled(m.id)) throw notFound(`Das Modul „${m.name}“ ist deaktiviert.`);
          });
          await m.registerPublic!(instance, ctx);
        },
        { prefix: `/api/public/${m.id}` },
      );
    }
  }

  await ensureSystemRoles(ctx);
  if (config.bootstrapAdmin) {
    const row = (await db('users').count({ count: '*' }).first()) as { count: number | string };
    if (Number(row.count) === 0) {
      await createUser(ctx, { ...config.bootstrapAdmin, roleKeys: ['admin'] });
      app.log.info(`Administrator ${config.bootstrapAdmin.email} wurde angelegt.`);
    }
  }

  // ------------------------------------------------------------ web frontend (SPA)
  const webDist = config.webDistDir;
  const hasWeb = !!webDist && existsSync(path.join(webDist, 'index.html'));
  if (hasWeb) {
    await app.register(fastifyStatic, {
      root: webDist,
      prefix: '/',
      // wildcard mode serves files from disk on demand (new asset hashes after a rebuild work
      // without restart); unknown paths fall through to the SPA fallback below via callNotFound
      index: false,
      setHeaders(reply, filePath) {
        if (filePath.includes(`${path.sep}assets${path.sep}`)) reply.header('Cache-Control', 'public, max-age=31536000, immutable');
      },
    });
    app.get('/', (_req, reply) => reply.header('Cache-Control', 'no-cache').sendFile('index.html', { cacheControl: false }));
  }
  app.setNotFoundHandler((req, reply) => {
    if (hasWeb && req.method === 'GET' && !req.url.startsWith('/api/') && !path.extname(req.url.split('?')[0]!)) {
      return reply.header('Cache-Control', 'no-cache').sendFile('index.html', { cacheControl: false });
    }
    return reply.status(404).send({ error: { code: 'not_found', message: `Route ${req.method} ${req.url.split('?')[0]} nicht gefunden.` } });
  });

  app.addHook('onClose', async () => {
    ctx.jobs.stop();
    for (const hook of ctx.shutdownHooks) {
      try {
        await hook();
      } catch (err) {
        app.log.error({ err }, 'Fehler beim Herunterfahren');
      }
    }
    for (const m of modules) await m.shutdown?.(ctx);
    await db.destroy();
  });

  return { app, ctx };
}

declare module 'fastify' {
  interface FastifyInstance {
    ctx: AppContext;
  }
}
