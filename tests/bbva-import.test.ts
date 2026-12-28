import { beforeEach, describe, expect, it } from 'vitest';
import type { Hono } from 'hono';
import { loadConfig } from '../src/server/config';
import { createContext, type AppContext } from '../src/server/context';
import { createApp } from '../src/server/app';
import { readXlsxRows } from '../src/server/xlsx';
import { categorizeBbva, parseBbvaRows } from '../src/shared/logic/bbva';
import { bbvaStatement, makeXlsx, makeXlsxRaw } from './helpers/xlsx';

// Datos inventados: no son movimientos reales.
const GASTOS = bbvaStatement([
  { fecha: '21/10/2026', concepto: 'Mercadona centro       ciudad', movimiento: 'Pago con tarjeta', importe: -9.45, disponible: 92.11 },
  { fecha: '20/10/2026', concepto: 'Traspaso desde cuenta', movimiento: 'Titular de prueba', importe: 100, disponible: 101.56 },
  { valor: '14/10/2026', fecha: '19/10/2026', concepto: 'Abono bonificación pack viajes', movimiento: 'Otros', importe: 0.04, disponible: 1.56 },
  { fecha: '16/10/2026', concepto: 'Bizum', movimiento: 'Enviado: sin concepto', importe: -5, disponible: 1.52 },
  { fecha: '16/10/2026', concepto: 'Bizum', movimiento: 'Enviado: sin concepto', importe: -5, disponible: 6.52 },
]);

const NOMINA = bbvaStatement([
  { fecha: '20/10/2026', concepto: 'Traspaso a cuenta', movimiento: 'Titular de prueba', importe: -100, disponible: 145.63 },
  { fecha: '30/09/2026', concepto: 'Abono de nómina', movimiento: 'Pago nomina septiembre 2026', importe: 1000, disponible: 245.63 },
]);

describe('lector de .xlsx', () => {
  it('lee la primera hoja con textos compartidos, números y columnas vacías', () => {
    const rows = readXlsxRows(makeXlsx([[null, 'a & b'], ['ñandú', 12.5, null, -3]]));
    expect(rows).toEqual([
      ['', '', 'a & b'],
      ['', 'ñandú', '12.5', '', '-3'],
    ]);
  });

  it('rechaza filas o columnas desorbitadas sin colgarse', () => {
    expect(() => readXlsxRows(makeXlsxRaw('<row r="2000000000"><c r="B2000000000"><v>1</v></c></row>'))).toThrow(/grande/);
    expect(() => readXlsxRows(makeXlsxRaw('<row r="1"><c r="ZZZZZZ1"><v>1</v></c></row>'))).toThrow(/grande/);
  });

  it('rechaza un archivo que no es un .xlsx', () => {
    expect(() => readXlsxRows(Buffer.from('esto no es un excel'))).toThrow(/Excel/);
  });
});

describe('extracto de BBVA', () => {
  it('encuentra la cabecera y convierte cada movimiento', () => {
    const { movements, errors } = parseBbvaRows(readXlsxRows(GASTOS));
    expect(errors).toEqual([]);
    expect(movements).toHaveLength(5);
    expect(movements[0]).toEqual({ date: '2026-10-21', description: 'Mercadona centro ciudad', amount: -9.45, balance: 92.11 });
    // Usa la fecha de operación (Fecha), no la fecha valor.
    expect(movements[2]!.date).toBe('2026-10-19');
    expect(movements[3]!.description).toBe('Bizum · Enviado: sin concepto');
  });

  it('avisa si el archivo no es un extracto de movimientos', () => {
    const posicion = makeXlsx([[], ['Producto', 'IBAN / Nº de contrato', 'Importe'], ['CUENTAS PERSONALES', 'ES00', '70,33 €']]);
    expect(() => parseBbvaRows(readXlsxRows(posicion))).toThrow(/movimientos/);
  });

  it('marca las filas que no se pueden leer', () => {
    const roto = makeXlsx([['F.Valor', 'Fecha', 'Concepto', 'Movimiento', 'Importe'], ['x', '99/99/2026', 'Algo', 'Otros', 5]]);
    const { movements, errors } = parseBbvaRows(readXlsxRows(roto));
    expect(movements).toHaveLength(0);
    expect(errors[0]).toMatchObject({ row: 2 });
  });

  it('clasifica los movimientos habituales', () => {
    expect(categorizeBbva('Mercadona centro', -9)).toEqual({ category: 'Supermercado', type: 'gasto' });
    expect(categorizeBbva('Abono de nómina · Pago nomina julio', 1000)).toEqual({ category: 'Nómina', type: 'ingreso' });
    expect(categorizeBbva('Traspaso a cuenta · Titular', -100)).toEqual({ category: 'Traspaso', type: 'transferencia' });
    expect(categorizeBbva('Bizum · Enviado: sin concepto', -5)).toEqual({ category: 'Bizum', type: 'gasto' });
    expect(categorizeBbva('Spotify p47', -11)).toEqual({ category: 'Suscripciones', type: 'gasto' });
    expect(categorizeBbva('Comercio desconocido', -3)).toEqual({ category: 'Sin categoría', type: 'gasto' });
    expect(categorizeBbva('Devolución comercio desconocido', 3)).toEqual({ category: 'Otros ingresos', type: 'ingreso' });
  });
});

describe('API de importación de BBVA', () => {
  let ctx: AppContext;
  let app: Hono;
  const H = { 'content-type': 'application/json', 'x-personal-os': '1', host: '127.0.0.1:4310' };
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(path, { method, headers: H, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
  const account = async (name: string) =>
    (await call('POST', '/api/accounts', { name, institution: 'BBVA', type: 'corriente', currency: 'EUR', balance: 0, balanceDate: '2026-01-01T00:00:00.000Z' })).body.id as string;
  const file = (b: Buffer) => b.toString('base64');

  beforeEach(() => {
    ctx = createContext(loadConfig({ databasePath: ':memory:' }));
    app = createApp(ctx, { ai: null });
  });

  it('previsualiza, importa sin duplicar y actualiza el saldo de la cuenta', async () => {
    const id = await account('Gastos');
    const preview = await call('POST', '/api/finance/import-bbva?dryRun=true', { accountId: id, file: file(GASTOS) });
    expect(preview.status).toBe(200);
    expect(preview.body).toMatchObject({ imported: 0, valid: 5, duplicates: 0 });
    expect((await call('GET', '/api/transactions')).body).toHaveLength(0);

    const first = await call('POST', '/api/finance/import-bbva', { accountId: id, file: file(GASTOS) });
    expect(first.body).toMatchObject({ imported: 5, valid: 5, duplicates: 0 });
    const again = await call('POST', '/api/finance/import-bbva', { accountId: id, file: file(GASTOS) });
    expect(again.body).toMatchObject({ imported: 0, valid: 0, duplicates: 5 });

    const txs = (await call('GET', '/api/transactions')).body as { description: string; category: string; type: string; origin: string }[];
    expect(txs).toHaveLength(5);
    expect(txs.every((t) => t.origin === 'import')).toBe(true);
    expect(txs.find((t) => t.description.startsWith('Mercadona'))).toMatchObject({ category: 'Supermercado', type: 'gasto' });

    const acc = (await call('GET', '/api/accounts')).body[0];
    expect(acc).toMatchObject({ balance: 92.11, balanceOrigin: 'manual' });
    expect(acc.balanceDate.slice(0, 10)).toBe('2026-10-21');
  });

  it('une las dos patas de un traspaso entre cuentas propias', async () => {
    const gastos = await account('Gastos');
    const nomina = await account('Nómina');
    await call('POST', '/api/finance/import-bbva', { accountId: gastos, file: file(GASTOS) });
    await call('POST', '/api/finance/import-bbva', { accountId: nomina, file: file(NOMINA) });
    const txs = (await call('GET', '/api/transactions')).body as { accountId: string; amount: number; type: string; transferGroupId: string | null }[];
    const out = txs.find((t) => t.accountId === nomina && t.amount === -100)!;
    const inn = txs.find((t) => t.accountId === gastos && t.amount === 100)!;
    expect(out.type).toBe('transferencia');
    expect(inn.type).toBe('transferencia');
    expect(out.transferGroupId).not.toBeNull();
    expect(out.transferGroupId).toBe(inn.transferGroupId);
  });

  it('no actualiza el saldo con un extracto más antiguo que el que ya tiene', async () => {
    const id = await account('Gastos');
    await call('POST', '/api/finance/import-bbva', { accountId: id, file: file(GASTOS) });
    const viejo = bbvaStatement([{ fecha: '01/09/2026', concepto: 'Librería', movimiento: 'Pago con tarjeta', importe: -7, disponible: 500 }]);
    await call('POST', '/api/finance/import-bbva', { accountId: id, file: file(viejo) });
    expect((await call('GET', '/api/accounts')).body[0].balance).toBe(92.11);
  });

  it('no pisa un saldo manual más reciente que el extracto', async () => {
    const id = (await call('POST', '/api/accounts', { name: 'Gastos', type: 'corriente', currency: 'EUR', balance: 70.33, balanceDate: '2026-10-22T09:00:00.000Z' })).body.id as string;
    const r = await call('POST', '/api/finance/import-bbva', { accountId: id, file: file(GASTOS) });
    expect(r.body).toMatchObject({ imported: 5, balance: null });
    expect((await call('GET', '/api/accounts')).body[0].balance).toBe(70.33);
  });

  it('un extracto del mismo día pero anterior no hace retroceder el saldo', async () => {
    const id = await account('Gastos');
    await call('POST', '/api/finance/import-bbva', { accountId: id, file: file(GASTOS) });
    // Descargado antes: le falta el movimiento de Mercadona del 21/10, pero trae otro de ese día ya importado.
    const manana = bbvaStatement([{ fecha: '20/10/2026', concepto: 'Traspaso desde cuenta', movimiento: 'Titular de prueba', importe: 100, disponible: 101.56 }]);
    await call('POST', '/api/finance/import-bbva', { accountId: id, file: file(manana) });
    expect((await call('GET', '/api/accounts')).body[0].balance).toBe(92.11);
  });

  it('rechaza un archivo que no es Excel o una cuenta de demostración', async () => {
    const id = await account('Gastos');
    const bad = await call('POST', '/api/finance/import-bbva', { accountId: id, file: Buffer.from('hola').toString('base64') });
    expect(bad.status).toBe(400);
    const demo = ctx.repos.accounts.insert({ isDemo: true, name: 'Demo', institution: null, type: 'corriente', currency: 'EUR', balance: 0, balanceDate: '2026-01-01T00:00:00.000Z', balanceOrigin: 'demo', includeInTotal: true, mirrorOfAccountId: null });
    const r = await call('POST', '/api/finance/import-bbva', { accountId: demo.id, file: file(GASTOS) });
    expect(r.status).toBe(400);
  });
});
