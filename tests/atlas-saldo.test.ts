import { describe, expect, it } from 'vitest';
import { textoSaldo } from '../src/client/pages/atlas/format';
import { buildAtlasSnapshot } from '../src/server/atlas';
import { saldoAtlas } from '../src/server/atlas-saldo';
import { loadConfig } from '../src/server/config';
import { createContext } from '../src/server/context';

const montar = () => {
  const ctx = createContext(loadConfig({ databasePath: ':memory:' }));
  ctx.now = () => new Date('2026-12-22T12:00:00Z');
  return ctx;
};
const cuenta = (id: string, balance: number, extra = {}) => ({ id, name: id, type: 'corriente', balance, currency: 'EUR', balanceDate: '2026-12-20T22:44:49.759Z', balanceOrigin: 'manual', includeInTotal: true, mirrorOfAccountId: null, ...extra });
const mov = (date: string, amount: number, extra = {}) => ({ accountId: 'a', date, amount, description: 'x', category: 'otros', type: amount < 0 ? 'gasto' : 'ingreso', status: 'confirmada', origin: 'manual', ...extra });

describe('saldo real en el panel de Atlas', () => {
  it('sin cuentas reales no inventa nada', () => {
    const ctx = montar();
    ctx.repos.accounts.insert(cuenta('demo', 1000, { isDemo: true }) as never);
    expect(saldoAtlas(ctx)).toBeNull();
    expect(textoSaldo(null)).toMatchObject({ amount: '—', delta: 'Sin cuentas' });
  });

  it('suma las cuentas que cuentan y resume la semana, el mes y la tendencia', () => {
    const ctx = montar();
    ctx.repos.accounts.insert(cuenta('a', 1200.5) as never);
    ctx.repos.accounts.insert(cuenta('fuera', 999, { includeInTotal: false }) as never);
    for (const m of [mov('2026-12-20', 100), mov('2026-12-18', -30), mov('2026-12-02', -50), mov('2026-11-30', -7), mov('2026-12-21', -500, { type: 'transferencia' }), mov('2026-12-21', -9, { status: 'pendiente' })]) ctx.repos.transactions.insert(m as never);
    const s = saldoAtlas(ctx)!;
    expect(s).toMatchObject({ total: 1200.5, semana: 70, gastosMes: 80, fecha: '2026-12-20' });
    expect(s.tendencia).toHaveLength(8);
    expect(s.tendencia.at(-1)).toBe(1200.5);
    expect(s.tendencia.at(-2)).toBe(1130.5); // 15-12: antes de +100 y -30; la transferencia es posterior al saldo guardado
    const t = textoSaldo(s);
    expect(t.amount.replace(/\s/g, ' ')).toBe('1.200,50 €');
    expect(t.delta.replace(/\s/g, ' ')).toBe('+70,00 € esta semana');
    expect(t.trend.every((v) => v >= 0 && v <= 26)).toBe(true);
  });

  it('un gasto posterior al saldo guardado no inventa un escalón, salvo el del iPhone, que sí lo ajusta', () => {
    const ctx = montar();
    ctx.repos.accounts.insert(cuenta('a', 1000, { balanceDate: '2026-12-01T00:00:00.000Z' }) as never);
    ctx.repos.transactions.insert(mov('2026-12-20', -100) as never);
    expect(new Set(saldoAtlas(ctx)!.tendencia)).toEqual(new Set([1000]));
    ctx.repos.transactions.insert(mov('2026-12-20', -40, { externalId: 'ios:1' }) as never);
    expect(saldoAtlas(ctx)!.tendencia[0]).toBe(1040);
  });

  it('si el servidor falla lo dice en vez de cargar para siempre', () => {
    expect(textoSaldo('error')).toMatchObject({ amount: '—', delta: 'No disponible' });
  });

  it('el saldo no va en la foto «hoy», que se envía al modelo de IA', () => {
    const ctx = montar();
    ctx.repos.accounts.insert(cuenta('a', 4321.09) as never);
    expect(JSON.stringify(buildAtlasSnapshot(ctx))).not.toContain('4321');
  });
});
