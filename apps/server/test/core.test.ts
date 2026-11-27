import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { totp } from '../src/lib/crypto';
import { ADMIN, Client, createTestApp, createUserAs, setupAdmin, type TestApp } from './helpers';

let t: TestApp;
let admin: Client;

beforeAll(async () => {
  t = await createTestApp([]);
});
afterAll(async () => {
  await t.close();
});

describe('setup and authentication', () => {
  it('reports that setup is needed and completes it', async () => {
    const anon = new Client(t.app);
    expect((await anon.get('/api/setup')).json()).toEqual({ needsSetup: true });
    expect((await anon.get('/api/system/info')).json()).toMatchObject({ needsSetup: true, siteName: 'LewNet' });
    admin = await setupAdmin(t);
    const me = (await admin.get('/api/auth/me')).json();
    expect(me.user.email).toBe(ADMIN.email);
    expect(me.permissions).toEqual(['*']);
    expect((await anon.post('/api/setup', { ...ADMIN, email: 'x@example.com' })).statusCode).toBe(409);
    expect((await anon.get('/api/system/info')).json()).toMatchObject({ needsSetup: false, siteName: 'Test GmbH Portal' });
  });

  it('rejects requests without CSRF header', async () => {
    const res = await t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: ADMIN.email, password: ADMIN.password } });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('csrf');
  });

  it('logs in and out', async () => {
    const c = new Client(t.app);
    expect((await c.post('/api/auth/login', { email: ADMIN.email, password: 'falsch' })).statusCode).toBe(401);
    const res = await c.post('/api/auth/login', { email: 'ADMIN@example.com', password: ADMIN.password });
    expect(res.statusCode).toBe(200);
    expect(res.json().user.name).toBe(ADMIN.name);
    expect((await c.get('/api/auth/me')).statusCode).toBe(200);
    expect((await c.get('/api/auth/session')).json().user.name).toBe(ADMIN.name);
    await c.post('/api/auth/logout');
    expect((await c.get('/api/auth/me')).statusCode).toBe(401);
    const anon = await c.get('/api/auth/session');
    expect(anon.statusCode).toBe(200);
    expect(anon.json()).toEqual({ user: null, permissions: [] });
  });

  it('locks accounts after repeated failures', async () => {
    const c = await createUserAs(admin, 'lock@example.com', 'user');
    const anon = new Client(t.app);
    for (let i = 0; i < 10; i++) await anon.post('/api/auth/login', { email: 'lock@example.com', password: 'nope' });
    const res = await anon.post('/api/auth/login', { email: 'lock@example.com', password: 'Passwort-fuer-Tests-1' });
    expect(res.statusCode).toBe(423);
    const users = (await admin.get('/api/users?q=lock')).json();
    const id = users.items[0].id;
    expect(users.items[0].lockedUntil).toBeTruthy();
    await admin.post(`/api/users/${id}/unlock`);
    expect((await anon.post('/api/auth/login', { email: 'lock@example.com', password: 'Passwort-fuer-Tests-1' })).statusCode).toBe(200);
    expect(c.cookie).toBeTruthy();
  });

  it('supports two-factor authentication with recovery codes', async () => {
    const c = await createUserAs(admin, 'mfa@example.com', 'user');
    const setup = (await c.post('/api/profile/2fa/setup')).json();
    expect(setup.qrDataUrl).toMatch(/^data:image\/png;base64,/);
    expect((await c.post('/api/profile/2fa/enable', { code: '000000' })).statusCode).toBe(400);
    const enable = await c.post('/api/profile/2fa/enable', { code: totp(setup.secret) });
    expect(enable.statusCode).toBe(200);
    const { recoveryCodes } = enable.json();
    expect(recoveryCodes).toHaveLength(10);

    const fresh = new Client(t.app);
    const login = (await fresh.post('/api/auth/login', { email: 'mfa@example.com', password: 'Passwort-fuer-Tests-1' })).json();
    expect(login.mfaRequired).toBe(true);
    expect((await fresh.get('/api/auth/me')).statusCode).toBe(401);
    expect((await fresh.post('/api/auth/mfa', { code: '123456' })).statusCode).toBe(400);
    expect((await fresh.post('/api/auth/mfa', { code: totp(setup.secret) })).statusCode).toBe(200);
    expect((await fresh.get('/api/auth/me')).statusCode).toBe(200);

    const other = new Client(t.app);
    await other.post('/api/auth/login', { email: 'mfa@example.com', password: 'Passwort-fuer-Tests-1' });
    expect((await other.post('/api/auth/mfa', { code: recoveryCodes[0].toLowerCase() })).statusCode).toBe(200);
    const again = new Client(t.app);
    await again.post('/api/auth/login', { email: 'mfa@example.com', password: 'Passwort-fuer-Tests-1' });
    expect((await again.post('/api/auth/mfa', { code: recoveryCodes[0] })).statusCode).toBe(400);
  });

  it('resets passwords via e-mail token', async () => {
    await createUserAs(admin, 'forgot@example.com', 'user');
    const anon = new Client(t.app);
    expect((await anon.post('/api/auth/forgot', { email: 'forgot@example.com' })).statusCode).toBe(200);
    const mail = t.ctx.mail.outbox.at(-1)!;
    const token = /token=([^\s&]+)/.exec(mail.text)![1]!;
    expect((await anon.post('/api/auth/reset', { token: decodeURIComponent(token), password: 'kurz' })).statusCode).toBe(400);
    expect((await anon.post('/api/auth/reset', { token: decodeURIComponent(token), password: 'Neues-Passwort-2026' })).statusCode).toBe(200);
    expect((await anon.post('/api/auth/reset', { token: decodeURIComponent(token), password: 'Neues-Passwort-2027' })).statusCode).toBe(400);
    await anon.login('forgot@example.com', 'Neues-Passwort-2026');
  });

  it('invites users', async () => {
    const roles = (await admin.get('/api/roles')).json() as Array<{ id: number; key: string }>;
    const res = await admin.post('/api/users', { email: 'invite@example.com', name: 'Ina', invite: true, roleIds: [roles.find((r) => r.key === 'viewer')!.id] });
    expect(res.statusCode).toBe(201);
    const { inviteUrl } = res.json();
    const token = decodeURIComponent(/token=(.+)$/.exec(inviteUrl)![1]!);
    const anon = new Client(t.app);
    expect((await anon.get(`/api/auth/invite/${encodeURIComponent(token)}`)).json()).toEqual({ email: 'invite@example.com', name: 'Ina' });
    const accept = await anon.post('/api/auth/invite/accept', { token, name: 'Ina Neu', password: 'Einladung-Angenommen-1' });
    expect(accept.statusCode).toBe(200);
    expect(accept.json().user.name).toBe('Ina Neu');
  });

  it('enforces password change when required', async () => {
    const roles = (await admin.get('/api/roles')).json() as Array<{ id: number; key: string }>;
    await admin.post('/api/users', { email: 'change@example.com', name: 'Change', password: 'Start-Passwort-123', mustChangePassword: true, roleIds: [roles.find((r) => r.key === 'user')!.id] });
    const c = new Client(t.app);
    await c.login('change@example.com', 'Start-Passwort-123');
    expect((await c.get('/api/notifications')).statusCode).toBe(403);
    expect((await c.post('/api/profile/password', { currentPassword: 'Start-Passwort-123', newPassword: 'Ganz-Neues-Passwort-1' })).statusCode).toBe(200);
    expect((await c.get('/api/notifications')).statusCode).toBe(200);
  });
});

describe('administration', () => {
  it('protects admin routes', async () => {
    const viewer = await createUserAs(admin, 'viewer@example.com', 'viewer');
    expect((await viewer.get('/api/users')).statusCode).toBe(403);
    expect((await viewer.get('/api/settings')).statusCode).toBe(403);
    expect((await viewer.get('/api/users/lookup?q=ada')).statusCode).toBe(200);
  });

  it('manages roles and keeps at least one admin', async () => {
    const res = await admin.post('/api/roles', { name: 'Prüfer', permissions: ['admin.audit', 'unknown.perm'] });
    expect(res.statusCode).toBe(201);
    const roles = (await admin.get('/api/roles')).json() as Array<{ id: number; key: string; permissions: string[] }>;
    const pruefer = roles.find((r) => r.id === res.json().id)!;
    expect(pruefer.permissions).toEqual(['admin.audit']);
    const adminRole = roles.find((r) => r.key === 'admin')!;
    expect((await admin.patch(`/api/roles/${adminRole.id}`, { permissions: [] })).statusCode).toBe(400);
    expect((await admin.delete(`/api/roles/${adminRole.id}`)).statusCode).toBe(400);
    const me = (await admin.get('/api/auth/me')).json();
    expect((await admin.patch(`/api/users/${me.user.id}`, { roleIds: [pruefer.id] })).statusCode).toBe(400);
    expect((await admin.delete(`/api/users/${me.user.id}`)).statusCode).toBe(400);
  });

  it('stores settings with validation', async () => {
    expect((await admin.put('/api/settings', { 'security.passwordMinLength': 2 })).statusCode).toBe(400);
    const res = await admin.put('/api/settings', { 'general.companyName': 'Muster AG', 'mail.password': 'geheim' });
    expect(res.statusCode).toBe(200);
    expect(res.json().values['mail.password']).toBe('********');
    expect(t.ctx.settings.get('mail.password')).toBe('geheim');
  });

  it('creates scoped API tokens', async () => {
    const res = await admin.post('/api/profile/tokens', { name: 'CI', permissions: ['admin.audit'] });
    expect(res.statusCode).toBe(201);
    const { token } = res.json();
    const api = new Client(t.app);
    const audit = await api.request('GET', '/api/audit', undefined, { authorization: `Bearer ${token}` });
    expect(audit.statusCode).toBe(200);
    expect(audit.json().items.length).toBeGreaterThan(0);
    const users = await api.request('GET', '/api/users', undefined, { authorization: `Bearer ${token}` });
    expect(users.statusCode).toBe(403);
    const bad = await api.request('GET', '/api/auth/me', undefined, { authorization: 'Bearer lnt_invalid' });
    expect(bad.statusCode).toBe(401);
  });

  it('lists audit entries and notifications', async () => {
    const audit = (await admin.get('/api/audit?action=user.')).json();
    expect(audit.items.some((e: { action: string }) => e.action === 'user.created')).toBe(true);
    const me = (await admin.get('/api/auth/me')).json();
    await t.ctx.notifications.create([me.user.id], { type: 'test', title: 'Hallo', dedupeKey: 'k1' });
    await t.ctx.notifications.create([me.user.id], { type: 'test', title: 'Hallo', dedupeKey: 'k1' });
    const list = (await admin.get('/api/notifications')).json();
    expect(list.unreadCount).toBe(1);
    await admin.post('/api/notifications/read-all');
    expect((await admin.get('/api/notifications/unread-count')).json().unreadCount).toBe(0);
  });

  it('runs jobs', async () => {
    const jobs = (await admin.get('/api/system/jobs')).json();
    expect(jobs.map((j: { name: string }) => j.name)).toContain('core.cleanup');
    const run = (await admin.post('/api/system/jobs/core.cleanup/run')).json();
    expect(run.status).toBe('ok');
  });
});
