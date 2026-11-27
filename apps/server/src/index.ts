import { buildApp } from './app';
import { loadConfig, loadDotEnv } from './config';

async function main(): Promise<void> {
  loadDotEnv();
  const config = loadConfig();
  const { app, ctx } = await buildApp({ config });
  if (config.jobsEnabled) ctx.jobs.start(ctx);

  let closing = false;
  const shutdown = async (signal: string) => {
    if (closing) return;
    closing = true;
    app.log.info(`${signal} empfangen, fahre herunter …`);
    const timer = setTimeout(() => process.exit(1), 15_000);
    timer.unref();
    try {
      await app.close();
      process.exit(0);
    } catch (err) {
      app.log.error({ err }, 'Fehler beim Herunterfahren');
      process.exit(1);
    }
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  await app.listen({ host: config.host, port: config.port });
  const url = config.baseUrl ?? `http://${config.host === '0.0.0.0' ? 'localhost' : config.host}:${config.port}`;
  app.log.info(`LewNet ${ctx.version} läuft auf ${url} (Datenbank: ${config.database.client})`);
  if (!config.webDistDir) app.log.warn('Kein Web-Frontend gefunden (apps/web/dist). Nur die API ist verfügbar.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
