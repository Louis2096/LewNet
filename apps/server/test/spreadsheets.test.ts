import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type WebSocket from 'ws';
import { Client, createTestApp, createUserAs, setupAdmin, type TestApp } from './helpers';

let t: TestApp;
let admin: Client;
let user: Client;
let viewer: Client;

beforeAll(async () => {
  t = await createTestApp();
  admin = await setupAdmin(t);
  user = await createUserAs(admin, 'user@example.com', 'user');
  viewer = await createUserAs(admin, 'viewer2@example.com', 'viewer');
});
afterAll(async () => {
  await t.close();
});

function multipart(filename: string, content: Buffer, contentType: string) {
  const boundary = '----lewnet' + Math.random().toString(16).slice(2);
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n`),
    content,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return { body, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

async function waitFor<T>(messages: T[], pred: (m: T) => boolean, ms = 2000): Promise<T> {
  const start = Date.now();
  while (Date.now() - start < ms) {
    const found = messages.find(pred);
    if (found) return found;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('Nachricht nicht empfangen');
}

describe('workbooks', () => {
  let id: number;
  let sheetId: string;

  it('creates a workbook from a template and computes values', async () => {
    const res = await user.post('/api/spreadsheets', { title: 'Angebot Kunde Süd', template: 'quote' });
    expect(res.statusCode).toBe(201);
    id = res.json().id;
    const wb = (await user.get(`/api/spreadsheets/${id}`)).json();
    expect(wb.access).toBe('owner');
    sheetId = wb.data.sheets[0].id;
    const values = (await user.get(`/api/spreadsheets/${id}/values?range=G7:G10`)).json();
    // 1*1500 + 25*96*0.9 + 8*110 + 12*149*0.95
    expect(values.values.flat()).toEqual([1500, 2160, 880, 1698.6]);
    const gross = (await user.get(`/api/spreadsheets/${id}/values?range=G15&format=text`)).json();
    expect(gross.values[0][0]).toBe('7.423,93 €');
  });

  it('applies operations via REST and keeps formulas consistent', async () => {
    const res = await user.post(`/api/spreadsheets/${id}/ops`, {
      ops: [
        { t: 'set', sheet: sheetId, cells: [{ r: 6, c: 2, v: '2' }] },
        { t: 'insertRows', sheet: sheetId, at: 7, count: 1 },
        { t: 'set', sheet: sheetId, cells: [{ r: 7, c: 1, v: 'Zusatzleistung' }, { r: 7, c: 2, v: '1' }, { r: 7, c: 4, v: '100' }, { r: 7, c: 6, v: '=C8*E8*(1-F8)' }] },
      ],
    });
    expect(res.json().results.every((r: { ok: boolean }) => r.ok)).toBe(true);
    const net = (await user.get(`/api/spreadsheets/${id}/values?range=G13`)).json();
    // previous net 6238.6, first position doubled (+1500) and the new row (+100)
    expect(net.values[0][0]).toBe(7838.6);
    const bad = await user.post(`/api/spreadsheets/${id}/ops`, { ops: [{ t: 'set', sheet: 'gibtsnicht', cells: [{ r: 0, c: 0, v: 'x' }] }] });
    expect(bad.json().results[0].ok).toBe(false);
  });

  it('controls access via shares and internal visibility', async () => {
    expect((await viewer.get(`/api/spreadsheets/${id}`)).statusCode).toBe(404);
    const vid = (await viewer.get('/api/auth/me')).json().user.id;
    await user.put(`/api/spreadsheets/${id}/shares`, { shares: [{ userId: vid, permission: 'view' }] });
    expect((await viewer.get(`/api/spreadsheets/${id}`)).json().access).toBe('view');
    expect((await viewer.post(`/api/spreadsheets/${id}/ops`, { ops: [{ t: 'set', sheet: sheetId, cells: [{ r: 0, c: 0, v: 'x' }] }] })).statusCode).toBe(403);
    expect((await viewer.post('/api/spreadsheets', { title: 'Nope' })).statusCode).toBe(403);
    expect((await viewer.get('/api/spreadsheets?filter=shared')).json().total).toBe(1);
    await user.patch(`/api/spreadsheets/${id}`, { visibility: 'internal', internalAccess: 'edit' });
    expect((await viewer.get(`/api/spreadsheets/${id}`)).json().access).toBe('edit');
    expect((await viewer.delete(`/api/spreadsheets/${id}`)).statusCode).toBe(403);
    expect((await admin.get(`/api/spreadsheets/${id}`)).json().access).toBe('owner');
  });

  it('exports to xlsx and imports it again', async () => {
    const res = await user.get(`/api/spreadsheets/${id}/export?format=xlsx`);
    expect(res.statusCode).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.rawPayload as unknown as ArrayBuffer);
    const ws = wb.worksheets[0]!;
    expect(ws.getCell('G8').value).toMatchObject({ formula: 'C8*E8*(1-F8)', result: 100 });
    expect(ws.getCell('A6').font?.bold).toBe(true);
    expect(ws.getCell('B3').numFmt).toBe('dd.mm.yyyy');

    const up = multipart('Angebot.xlsx', res.rawPayload, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    const imp = await user.request('POST', '/api/spreadsheets/import', up.body, up.headers);
    expect(imp.statusCode).toBe(201);
    const copy = (await user.get(`/api/spreadsheets/${imp.json().id}`)).json();
    expect(copy.title).toBe('Angebot');
    const cell = copy.data.sheets[0].cells['7:6'];
    expect(cell.v).toBe('=C8*E8*(1-F8)');
    const net = (await user.get(`/api/spreadsheets/${imp.json().id}/values?range=G13`)).json();
    expect(net.values[0][0]).toBe(7838.6);
  });

  it('imports German CSV files', async () => {
    const csv = Buffer.from('Produkt;Preis;Datum\r\nWidget;1.234,50;24.12.2026\r\n"Gadget; groß";9,99;01.01.2027\r\n=SUMME(B2:B3);;\r\n', 'latin1');
    const up = multipart('preise.csv', csv, 'text/csv');
    const imp = await user.request('POST', '/api/spreadsheets/import', up.body, up.headers);
    expect(imp.statusCode).toBe(201);
    const wb = (await user.get(`/api/spreadsheets/${imp.json().id}`)).json();
    const cells = wb.data.sheets[0].cells;
    expect(cells['1:1'].v).toBe('1234.5');
    expect(cells['2:0'].v).toBe('Gadget; groß');
    expect(cells['1:2'].s.nf).toBe('dd.mm.yyyy');
    expect(cells['3:0'].v).toBe("'=SUMME(B2:B3)");
    const csvOut = await user.get(`/api/spreadsheets/${imp.json().id}/export?format=csv`);
    expect(csvOut.body).toContain('Widget;1234,5;24.12.2026');
  });

  it('creates and restores snapshots', async () => {
    const snap = await user.post(`/api/spreadsheets/${id}/snapshots`, { name: 'Stand 1' });
    expect(snap.statusCode).toBe(201);
    await user.post(`/api/spreadsheets/${id}/ops`, { ops: [{ t: 'set', sheet: sheetId, cells: [{ r: 1, c: 1, v: 'Geändert' }] }] });
    expect((await user.get(`/api/spreadsheets/${id}/values?range=B2`)).json().values[0][0]).toBe('Geändert');
    await user.post(`/api/spreadsheets/${id}/snapshots/${snap.json().id}/restore`);
    expect((await user.get(`/api/spreadsheets/${id}/values?range=B2`)).json().values[0][0]).toBe('Musterkunde GmbH');
    const list = (await user.get(`/api/spreadsheets/${id}/snapshots`)).json();
    expect(list).toHaveLength(2);
  });

  it('builds the live license overview template', async () => {
    const p = (await admin.post('/api/licenses/products', { name: 'Datenbank Pro', category: 'Datenbanken' })).json();
    await admin.post('/api/licenses', { productId: p.id, billingCycle: 'monthly', cost: 100, seats: 4 });
    await admin.post('/api/licenses', { productId: p.id, billingCycle: 'yearly', cost: 500 });
    const res = await admin.post('/api/spreadsheets', { title: 'Lizenzen 2026', template: 'licenses' });
    const wid = res.json().id;
    const sum = (await admin.get(`/api/spreadsheets/${wid}/values?sheet=Auswertung&range=B2:B3`)).json();
    expect(sum.values).toEqual([[2], [1700]]);
    expect((await viewer.post('/api/spreadsheets', { title: 'x', template: 'licenses' })).statusCode).toBe(403);
  });
});

describe('real-time collaboration', () => {
  it('broadcasts operations, rebases stale ones and shares presence', async () => {
    const created = (await user.post('/api/spreadsheets', { title: 'Live', template: 'blank' })).json();
    const vid = (await viewer.get('/api/auth/me')).json().user.id;
    await user.put(`/api/spreadsheets/${created.id}/shares`, { shares: [{ userId: vid, permission: 'edit' }] });

    const connect = async (c: Client) => {
      const messages: Array<Record<string, unknown>> = [];
      const ws = (await t.app.injectWS(
        `/api/spreadsheets/${created.id}/live`,
        { headers: { cookie: c.cookie } },
        { onInit: (w) => w.on('message', (d: Buffer) => messages.push(JSON.parse(d.toString()))) },
      )) as unknown as WebSocket;
      return { ws, messages };
    };
    const a = await connect(user);
    const b = await connect(viewer);
    const initA = (await waitFor(a.messages, (m) => m.type === 'init')) as { version: number; data: { sheets: Array<{ id: string }> } };
    await waitFor(b.messages, (m) => m.type === 'init');
    const sheet = initA.data.sheets[0]!.id;

    a.ws.send(JSON.stringify({ type: 'op', id: 'a1', base: initA.version, op: { t: 'set', sheet, cells: [{ r: 4, c: 0, v: '=A1*2' }] } }));
    const echo = (await waitFor(b.messages, (m) => m.type === 'op' && m.opId === 'a1')) as { version: number };
    expect(echo.version).toBe(initA.version + 1);
    // B inserts two rows on top; A's next op is based on the old version and must be rebased
    b.ws.send(JSON.stringify({ type: 'op', id: 'b1', base: echo.version, op: { t: 'insertRows', sheet, at: 0, count: 2 } }));
    await waitFor(a.messages, (m) => m.type === 'op' && m.opId === 'b1');
    a.ws.send(JSON.stringify({ type: 'op', id: 'a2', base: echo.version, op: { t: 'set', sheet, cells: [{ r: 0, c: 0, v: '21' }] } }));
    const a2 = (await waitFor(b.messages, (m) => m.type === 'op' && m.opId === 'a2')) as { op: { cells: Array<{ r: number }> } };
    expect(a2.op.cells[0]!.r).toBe(2);

    b.ws.send(JSON.stringify({ type: 'presence', sheet, sel: { r1: 1, c1: 1, r2: 1, c2: 1 } }));
    const pres = (await waitFor(a.messages, (m) => m.type === 'presence' && m.sel !== null && typeof m.sel === 'object')) as { name: string; color: string };
    expect(pres.name).toBe('viewer2');

    a.ws.send(JSON.stringify({ type: 'op', id: 'bad', base: 999, op: { t: 'set', sheet, cells: [{ r: 0, c: 0, v: 'x' }] } }));
    const rej = (await waitFor(a.messages, (m) => m.type === 'reject')) as { resync: boolean };
    expect(rej.resync).toBe(true);

    a.ws.terminate();
    b.ws.terminate();
    await new Promise((r) => setTimeout(r, 50));
    const values = (await user.get(`/api/spreadsheets/${created.id}/values?range=A3:A7`)).json();
    expect(values.values.flat()).toEqual([21, null, null, null, 42]);
  });
});
