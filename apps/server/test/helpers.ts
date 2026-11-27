import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from 'fastify';
import { buildApp } from '../src/app';
import { loadConfig } from '../src/config';
import type { AppContext } from '../src/context';
import type { ServerModule } from '../src/modules/types';

export interface TestApp {
  app: FastifyInstance;
  ctx: AppContext;
  dataDir: string;
  close(): Promise<void>;
}

export async function createTestApp(modules?: ServerModule[], env: Record<string, string> = {}): Promise<TestApp> {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'lewnet-test-'));
  const config = loadConfig({
    NODE_ENV: 'test',
    DATA_DIR: dataDir,
    DATABASE_URL: ':memory:',
    RATE_LIMIT_ENABLED: 'false',
    JOBS_ENABLED: 'false',
    LOG_LEVEL: 'silent',
    ...env,
  });
  config.webDistDir = undefined;
  const { app, ctx } = await buildApp({ config, modules, logger: false });
  await app.ready();
  return {
    app,
    ctx,
    dataDir,
    async close() {
      await app.close();
      rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

/** Minimal HTTP client with cookie jar for app.inject. */
export class Client {
  cookie = '';
  constructor(readonly app: FastifyInstance) {}

  async request(method: InjectOptions['method'], url: string, payload?: unknown, headers: Record<string, string> = {}): Promise<LightMyRequestResponse> {
    const res = await this.app.inject({
      method,
      url,
      payload: payload as InjectOptions['payload'],
      headers: { 'x-requested-with': 'LewNet', ...(this.cookie ? { cookie: this.cookie } : {}), ...headers },
    });
    const set = res.headers['set-cookie'];
    const list = Array.isArray(set) ? set : set ? [set] : [];
    for (const c of list) {
      const [pair] = c.split(';');
      const [name, value] = pair!.split('=');
      if (name === 'lewnet_session') this.cookie = value ? `lewnet_session=${value}` : '';
      if (/Expires=Thu, 01 Jan 1970/i.test(c) || /Max-Age=0/i.test(c)) this.cookie = '';
    }
    return res;
  }

  get(url: string) {
    return this.request('GET', url);
  }
  post(url: string, body?: unknown) {
    return this.request('POST', url, body ?? {});
  }
  patch(url: string, body: unknown) {
    return this.request('PATCH', url, body);
  }
  put(url: string, body: unknown) {
    return this.request('PUT', url, body);
  }
  delete(url: string) {
    return this.request('DELETE', url);
  }

  async login(email: string, password: string) {
    const res = await this.post('/api/auth/login', { email, password });
    if (res.statusCode !== 200) throw new Error(`Login failed: ${res.body}`);
    return res.json();
  }
}

export const ADMIN = { email: 'admin@example.com', password: 'Sehr-sicheres-Passwort-1', name: 'Ada Admin' };

export async function setupAdmin(t: TestApp): Promise<Client> {
  const c = new Client(t.app);
  const res = await c.post('/api/setup', { ...ADMIN, siteName: 'Test GmbH Portal' });
  if (res.statusCode !== 201) throw new Error(`Setup failed: ${res.body}`);
  return c;
}

export async function createUserAs(admin: Client, email: string, roleKey: string, password = 'Passwort-fuer-Tests-1'): Promise<Client> {
  const roles = (await admin.get('/api/roles')).json() as Array<{ id: number; key: string }>;
  const role = roles.find((r) => r.key === roleKey)!;
  const res = await admin.post('/api/users', { email, name: email.split('@')[0], password, roleIds: [role.id] });
  if (res.statusCode !== 201) throw new Error(`Create user failed: ${res.body}`);
  const c = new Client(admin.app);
  await c.login(email, password);
  return c;
}
