// Saldo real para el panel de Atlas. Va por su propia ruta y NO en buildAtlasSnapshot: esa foto es también
// la herramienta «hoy», que se envía al modelo de IA, y el dinero de Dani no debe salir del PC.

import type { AtlasSaldo } from '@shared/atlas';
import { balanceSummary, isExternal } from '@shared/logic/finance';
import { addDays, monthKey, toDateStr } from '@shared/time';
import type { AppContext } from './context';

/** Puntos de la gráfica: uno por semana, el último es hoy. */
const SEMANAS = 8;
const centimos = (n: number) => Math.round(n * 100) / 100;

export function saldoAtlas(ctx: AppContext): AtlasSaldo | null {
  const moneda = ctx.settings().currency;
  const { total, counted } = balanceSummary(ctx.repos.accounts.list({ where: ['is_demo = 0'] }), moneda);
  if (!counted.length) return null;
  const hoy = toDateStr(ctx.now(), ctx.timeZone());
  const cuentas = new Map(counted.map((a) => [a.id, a.balanceDate?.slice(0, 10) ?? hoy]));
  const movs = ctx.repos.transactions.list({ where: ['is_demo = 0'] }).filter((t) => cuentas.has(t.accountId) && t.status === 'confirmada' && t.date <= hoy);
  // Un movimiento posterior al saldo guardado no está dentro de él (los del iPhone sí: lo ajustan al llegar).
  const incluidos = movs.filter((t) => t.date <= cuentas.get(t.accountId)! || t.externalId?.startsWith('ios:'));
  const suma = (l: typeof movs) => l.reduce((s, t) => s + t.amount, 0);
  const semana = addDays(hoy, -6);
  return {
    total: centimos(total),
    moneda,
    semana: centimos(suma(movs.filter((t) => isExternal(t) && t.date >= semana))),
    gastosMes: centimos(-suma(movs.filter((t) => isExternal(t) && t.type === 'gasto' && monthKey(t.date) === monthKey(hoy)))),
    // Saldo de cada semana = el de hoy menos lo que se movió después.
    tendencia: Array.from({ length: SEMANAS }, (_, i) => {
      const dia = addDays(hoy, -7 * (SEMANAS - 1 - i));
      return centimos(total - suma(incluidos.filter((t) => t.date > dia)));
    }),
    fecha: counted.map((a) => a.balanceDate?.slice(0, 10)).filter(Boolean).sort().at(-1) ?? null,
  };
}
