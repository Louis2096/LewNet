import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { verifyJwt } from '../src/lib/crypto';
import { addDaysIso } from '../src/modules/licenses/model';
import { todayIso } from '../src/db/index';
import { Client, createTestApp, createUserAs, setupAdmin, type TestApp } from './helpers';

let t: TestApp;
let admin: Client;
let viewer: Client;

beforeAll(async () => {
  t = await createTestApp();
  admin = await setupAdmin(t);
  viewer = await createUserAs(admin, 'viewer@example.com', 'viewer');
});
afterAll(async () => {
  await t.close();
});

describe('contacts', () => {
  let orgId: number;
  it('creates organizations and persons', async () => {
    const res = await admin.post('/api/contacts/organizations', { name: 'Softwarehaus Nord GmbH', kind: 'supplier', city: 'Hamburg', email: 'info@nord.example', tags: ['IT', 'IT'] });
    expect(res.statusCode).toBe(201);
    orgId = res.json().id;
    expect(res.json().tags).toEqual(['IT']);
    const p = await admin.post('/api/contacts/persons', { organizationId: orgId, firstName: 'Max', lastName: 'Mustermann', email: 'max@nord.example' });
    expect(p.statusCode).toBe(201);
    expect(p.json().organizationName).toBe('Softwarehaus Nord GmbH');
    const detail = (await admin.get(`/api/contacts/organizations/${orgId}`)).json();
    expect(detail.contacts).toHaveLength(1);
    const list = (await viewer.get('/api/contacts/organizations?q=nord')).json();
    expect(list.items[0].contactCount).toBe(1);
  });

  it('validates input and enforces permissions', async () => {
    expect((await admin.post('/api/contacts/organizations', { name: '', email: 'kaputt' })).statusCode).toBe(400);
    expect((await viewer.post('/api/contacts/organizations', { name: 'X' })).statusCode).toBe(403);
    expect((await viewer.delete(`/api/contacts/organizations/${orgId}`)).statusCode).toBe(403);
  });

  it('supports custom fields', async () => {
    const def = await admin.post('/api/custom-fields', { entityType: 'organization', key: 'rahmenvertrag', label: 'Rahmenvertrag', type: 'select', options: ['Ja', 'Nein'], required: false });
    expect(def.statusCode).toBe(201);
    expect((await admin.patch(`/api/contacts/organizations/${orgId}`, { customFields: { rahmenvertrag: 'Vielleicht' } })).statusCode).toBe(400);
    const ok = await admin.patch(`/api/contacts/organizations/${orgId}`, { customFields: { rahmenvertrag: 'Ja', unbekannt: 1 } });
    expect(ok.json().customFields).toEqual({ rahmenvertrag: 'Ja' });
  });

  it('exports and imports', async () => {
    const res = await admin.get('/api/contacts/organizations/export?format=csv');
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.body).toContain('Softwarehaus Nord GmbH');
    const imp = await admin.post('/api/contacts/organizations/import', { rows: [{ name: 'Kunde Süd AG', kind: 'Kunde', city: 'München' }, { name: 'Softwarehaus Nord GmbH', phone: '040 123' }, { name: '' }] });
    expect(imp.json()).toMatchObject({ created: 1, updated: 1 });
    expect(imp.json().errors).toHaveLength(1);
  });
});

describe('assets', () => {
  it('manages devices with history and export', async () => {
    const me = (await admin.get('/api/auth/me')).json();
    const res = await admin.post('/api/assets', { name: 'ThinkPad T14', assetTag: 'INV-0001', category: 'laptop', status: 'in_use', assignedUserId: me.user.id, purchasePrice: 1299.9, warrantyUntil: addDaysIso(todayIso(), 10) });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ assignedUserName: me.user.name, purchasePrice: 1299.9 });
    const id = res.json().id;
    expect((await admin.post('/api/assets', { name: 'Doppelt', assetTag: 'INV-0001' })).statusCode).toBe(409);
    await admin.patch(`/api/assets/${id}`, { status: 'repair' });
    const history = (await admin.get(`/api/audit/entity/asset/${id}`)).json();
    expect(history[0].action).toBe('asset.updated');
    expect(history[0].changes.status).toEqual(['in_use', 'repair']);
    const xlsx = await admin.get('/api/assets/export?format=xlsx');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsx.rawPayload as unknown as ArrayBuffer);
    expect(wb.worksheets[0]!.getCell('B2').value).toBe('ThinkPad T14');
    const expiring = (await admin.get('/api/assets?warranty=expiring')).json();
    expect(expiring.total).toBe(1);
    const job = (await admin.post('/api/system/jobs/assets.warranty/run')).json();
    expect(job.status).toBe('ok');
    const notes = (await admin.get('/api/notifications')).json();
    expect(notes.items.some((n: { title: string }) => n.title.includes('ThinkPad'))).toBe(true);
  });
});

describe('licenses', () => {
  let productId: number;
  let ownProductId: number;
  let licenseId: number;

  it('creates products and licenses with masked keys', async () => {
    const p = await admin.post('/api/licenses/products', { name: 'Microsoft 365 Business', manufacturer: 'Microsoft', category: 'Office' });
    expect(p.statusCode).toBe(201);
    productId = p.json().id;
    const res = await admin.post('/api/licenses', {
      productId,
      name: 'Vertrieb',
      licenseKey: 'ABCD-EFGH-IJKL-MNOP',
      seats: 2,
      billingCycle: 'monthly',
      cost: 10.5,
      expiresAt: addDaysIso(todayIso(), 20),
      autoRenew: true,
      noticePeriodDays: 15,
    });
    expect(res.statusCode).toBe(201);
    licenseId = res.json().id;
    expect(res.json()).toMatchObject({ effectiveStatus: 'expiring', annualCost: 126, licenseKey: 'ABCD-EFGH-IJKL-MNOP', noticeDeadline: addDaysIso(todayIso(), 5) });
    const v = (await viewer.get(`/api/licenses/${licenseId}`)).json();
    expect(v.licenseKey).toBe('ABCD-••••-••••-MNOP');
    expect(v.keyMasked).toBe(true);
    expect((await viewer.get('/api/licenses?q=EFGH')).json().total).toBe(0);
    expect((await admin.get('/api/licenses?q=EFGH')).json().total).toBe(1);
  });

  it('assigns seats and prevents over-assignment', async () => {
    const me = (await admin.get('/api/auth/me')).json();
    expect((await admin.post(`/api/licenses/${licenseId}/assignments`, { assigneeType: 'user', userId: me.user.id })).statusCode).toBe(201);
    expect((await admin.post(`/api/licenses/${licenseId}/assignments`, { assigneeType: 'user', userId: me.user.id })).statusCode).toBe(409);
    expect((await admin.post(`/api/licenses/${licenseId}/assignments`, { assigneeType: 'other', label: 'Empfangs-PC' })).statusCode).toBe(201);
    expect((await admin.post(`/api/licenses/${licenseId}/assignments`, { assigneeType: 'other', label: 'Lager' })).statusCode).toBe(409);
    const detail = (await admin.get(`/api/licenses/${licenseId}`)).json();
    expect(detail.assignedCount).toBe(2);
    expect(detail.assignments.map((a: { displayName: string }) => a.displayName)).toContain('Empfangs-PC');
    await admin.delete(`/api/licenses/${licenseId}/assignments/${detail.assignments[0].id}`);
    expect((await admin.get(`/api/licenses/${licenseId}`)).json().assignedCount).toBe(1);
  });

  it('filters by effective status, renews and computes stats', async () => {
    await admin.post('/api/licenses', { productId, name: 'Alt', expiresAt: addDaysIso(todayIso(), -3), billingCycle: 'yearly', cost: 100 });
    expect((await admin.get('/api/licenses?status=expired')).json().total).toBe(1);
    expect((await admin.get('/api/licenses?status=expiring')).json().total).toBe(1);
    const renewed = (await admin.post(`/api/licenses/${licenseId}/renew`, {})).json();
    expect(renewed.effectiveStatus).toBe('active');
    const stats = (await admin.get('/api/licenses/stats')).json();
    expect(stats.annualCost).toBe(126);
    expect(stats.byStatus.expired).toBe(1);
    const dash = (await admin.get('/api/dashboard')).json();
    expect(dash.widgets.map((w: { id: string }) => w.id)).toEqual(expect.arrayContaining(['licenses.stats', 'licenses.upcoming', 'assets.stats']));
  });

  it('issues customer licenses and validates them via the public API', async () => {
    const p = await admin.post('/api/licenses/products', { name: 'LewNet Desktop', kind: 'own', productCode: 'lewnet-desktop', keyTemplate: 'LEW-XXXX-XXXX-XXXX-XXXX' });
    ownProductId = p.json().id;
    const gen = await admin.post('/api/licenses/generate', { productId: ownProductId, count: 3, maxActivations: 1, holderName: 'Kunde Süd AG', features: ['pro'], expiresAt: addDaysIso(todayIso(), 365) });
    expect(gen.statusCode).toBe(201);
    const keys = gen.json().items.map((i: { licenseKey: string }) => i.licenseKey);
    expect(new Set(keys).size).toBe(3);
    expect(keys[0]).toMatch(/^LEW-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);

    const anon = new Client(t.app);
    const req = (url: string, body: unknown) => t.app.inject({ method: 'POST', url, payload: body as object });
    const act = await req('/api/public/licenses/activate', { key: keys[0].toLowerCase(), machineId: 'PC-1', productCode: 'lewnet-desktop', hostname: 'buero-pc' });
    expect(act.statusCode).toBe(200);
    const body = act.json();
    expect(body).toMatchObject({ valid: true, license: { product: 'LewNet Desktop', features: ['pro'], activations: 1 } });
    const pk = (await anon.get('/api/public/licenses/public-key')).json();
    const payload = verifyJwt(body.token, pk.publicKeyPem)!;
    expect(payload).toMatchObject({ lic: keys[0], mid: 'PC-1', prd: 'lewnet-desktop', ftr: ['pro'] });
    const [h, , sig] = body.token.split('.');
    const forged = Buffer.from(JSON.stringify({ ...payload, ftr: ['pro', 'enterprise'] })).toString('base64url');
    expect(verifyJwt(`${h}.${forged}.${sig}`, pk.publicKeyPem)).toBeNull();

    expect((await req('/api/public/licenses/activate', { key: keys[0], machineId: 'PC-2' })).json().status).toBe('activation_limit');
    expect((await req('/api/public/licenses/validate', { key: keys[0], machineId: 'PC-1' })).json().valid).toBe(true);
    expect((await req('/api/public/licenses/validate', { key: keys[0], machineId: 'PC-9' })).json().status).toBe('not_activated');
    expect((await req('/api/public/licenses/validate', { key: keys[0], productCode: 'anderes' })).json().status).toBe('product_mismatch');
    expect((await req('/api/public/licenses/validate', { key: 'GIBT-ES-NICHT' })).statusCode).toBe(404);
    expect((await req('/api/public/licenses/deactivate', { key: keys[0], machineId: 'PC-1' })).statusCode).toBe(200);
    expect((await req('/api/public/licenses/activate', { key: keys[0], machineId: 'PC-2' })).json().valid).toBe(true);

    const lic = gen.json().items[0];
    await admin.patch(`/api/licenses/${lic.id}`, { status: 'revoked' });
    expect((await req('/api/public/licenses/validate', { key: keys[0], machineId: 'PC-2' })).json().status).toBe('revoked');
    const inbound = await req('/api/public/licenses/validate', { key: 'ABCD-EFGH-IJKL-MNOP' });
    expect(inbound.statusCode).toBe(404);
  });

  it('imports licenses from rows', async () => {
    const res = await admin.post('/api/licenses/import', {
      rows: [
        { product: 'Adobe Creative Cloud', manufacturer: 'Adobe', organization: 'Adobe Systems', seats: '5', cost: '59,99', billingCycle: 'Monatlich', expiresAt: '31.12.2027', type: 'Abonnement' },
        { product: '', name: 'kaputt' },
      ],
    });
    expect(res.json()).toMatchObject({ created: 1, updated: 0 });
    expect(res.json().errors[0].row).toBe(2);
    const list = (await admin.get('/api/licenses?q=adobe')).json();
    expect(list.items[0]).toMatchObject({ seats: 5, cost: 59.99, billingCycle: 'monthly', expiresAt: '2027-12-31', organizationName: 'Adobe Systems' });
  });

  it('sends expiry and notice reminders once', async () => {
    const run = async () => (await admin.post('/api/system/jobs/licenses.reminders/run')).json();
    await admin.post('/api/licenses', { productId, name: 'Bald', expiresAt: addDaysIso(todayIso(), 6) });
    await run();
    const first = (await admin.get('/api/notifications?pageSize=100')).json();
    const reminders = first.items.filter((n: { type: string }) => n.type.startsWith('licenses.'));
    expect(reminders.some((n: { title: string }) => n.title.includes('in 6 Tagen'))).toBe(true);
    await run();
    const second = (await admin.get('/api/notifications?pageSize=100')).json();
    expect(second.items.filter((n: { type: string }) => n.type.startsWith('licenses.')).length).toBe(reminders.length);
  });

  it('refuses to delete products in use', async () => {
    expect((await admin.delete(`/api/licenses/products/${productId}`)).statusCode).toBe(409);
  });

  it('searches across modules', async () => {
    const res = (await admin.get('/api/search?q=micro')).json();
    expect(res.results.some((r: { type: string }) => r.type === 'license_product')).toBe(true);
    const disabled = await admin.put('/api/settings/modules', { enabled: ['contacts', 'assets'] });
    expect(disabled.statusCode).toBe(200);
    expect((await admin.get('/api/licenses')).statusCode).toBe(404);
    await admin.put('/api/settings/modules', { enabled: ['contacts', 'assets', 'licenses', 'spreadsheets'] });
    expect((await admin.get('/api/licenses')).statusCode).toBe(200);
  });
});
