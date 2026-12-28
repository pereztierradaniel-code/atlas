// Importacion del Excel de movimientos de BBVA en una cuenta. La usan la API
// (/finance/import-bbva) y scripts/import-bbva.ts.
// - No duplica: cada movimiento lleva una huella (fecha, importe, concepto, repeticion).
// - Une las dos patas de los traspasos entre cuentas propias (transferGroupId).
// - Actualiza el saldo con el «Disponible» mas reciente si el extracto no es mas antiguo.

import { categorizeBbva, parseBbvaRows, type BbvaMovement } from '@shared/logic/bbva';
import { txFingerprint } from '@shared/logic/finance';
import type { TxType } from '@shared/types';
import type { AppContext } from './context';
import { transaction } from './db/db';
import { ApiError } from './http';
import { readXlsxRows } from './xlsx';

export interface BbvaImportResult {
  imported: number;
  valid: number;
  duplicates: number;
  errors: { row: number; message: string }[];
  preview: { date: string; amount: number; description: string; category: string; type: TxType }[];
  transfersLinked: number;
  balance: { amount: number; date: string } | null;
  /** Movimientos del extracto que ya se apuntaron desde el iPhone: no se añaden otra vez. */
  yaApuntados: { clave: string; date: string; amount: number; description: string; iphone: { date: string; description: string } }[];
}

export function importBbva(ctx: AppContext, accountId: string, file: Buffer, dryRun: boolean, noEmparejar: string[] = []): BbvaImportResult {
  const account = ctx.repos.accounts.get(accountId);
  if (!account) throw new ApiError(400, 'La cuenta no existe');
  if (account.isDemo) throw new ApiError(400, 'Importa los movimientos en una cuenta real, no en una de demostración');
  let parsed: ReturnType<typeof parseBbvaRows>;
  try {
    parsed = parseBbvaRows(readXlsxRows(file));
  } catch (err) {
    throw new ApiError(400, (err as Error).message);
  }
  const lastBefore = (ctx.db.prepare('SELECT max(date) d FROM transactions WHERE account_id = ? AND origin = ?').get(account.id, 'import') as { d: string | null }).d;

  const exists = ctx.db.prepare('SELECT 1 FROM transactions WHERE account_id = ? AND external_id = ?');
  const seen = new Map<string, number>();
  const valid: (BbvaImportResult['preview'][number] & { externalId: string })[] = [];
  let duplicates = 0;
  // BBVA lista primero lo mas reciente; se recorre al reves para numerar las repeticiones
  // (mismo dia, importe y concepto) por orden cronologico y que no cambien al reimportar.
  for (const m of [...parsed.movements].reverse()) {
    const baseKey = `${m.date}|${m.amount}|${m.description}`;
    const occurrence = (seen.get(baseKey) ?? 0) + 1;
    seen.set(baseKey, occurrence);
    const externalId = txFingerprint(account.id, m.date, m.amount, m.description, occurrence);
    if (exists.get(account.id, externalId)) {
      duplicates++;
      continue;
    }
    valid.push({ date: m.date, amount: m.amount, description: m.description, ...categorizeBbva(m.description, m.amount), externalId });
  }

  // Conciliación con lo apuntado desde el iPhone: mismo importe en la misma cuenta, ±3 días,
  // el más cercano. El del iPhone se queda (con su concepto) y recibe la huella del extracto, así
  // que las reimportaciones lo ven como duplicado. Las claves de `noEmparejar` se importan aparte.
  const todosValidos = [...valid];
  const sinEmparejar = new Set(noEmparejar);
  const iphone = ctx.db
    .prepare("SELECT id, date, amount, description FROM transactions WHERE account_id = ? AND origin = 'manual' AND external_id LIKE 'ios:%' AND type <> 'transferencia'")
    .all(account.id) as { id: string; date: string; amount: number; description: string }[];
  const usados = new Set<string>();
  const parejas: { externalId: string; iphoneId: string }[] = [];
  const yaApuntados: BbvaImportResult['yaApuntados'] = [];
  for (const v of [...valid]) {
    if (v.type === 'transferencia' || sinEmparejar.has(v.externalId)) continue;
    const dias = (a: string) => Math.abs(Date.parse(a) - Date.parse(v.date)) / 86_400_000;
    const cand = iphone
      .filter((t) => !usados.has(t.id) && Math.abs(t.amount - v.amount) < 0.005 && dias(t.date) <= 3)
      .sort((a, b) => dias(a.date) - dias(b.date))[0];
    if (!cand) continue;
    usados.add(cand.id);
    parejas.push({ externalId: v.externalId, iphoneId: cand.id });
    yaApuntados.push({ clave: v.externalId, date: v.date, amount: v.amount, description: v.description, iphone: { date: cand.date, description: cand.description } });
    valid.splice(valid.indexOf(v), 1);
  }

  // El saldo solo avanza: no si la cuenta ya tiene uno de fecha posterior (p. ej. puesto a mano
  // hoy) ni si, en la misma fecha que lo ya importado, el extracto no trae nada nuevo de ese dia.
  const newest = parsed.movements.reduce<BbvaMovement | null>((best, m) => (m.balance !== null && (!best || m.date > best.date) ? m : best), null);
  const notOlderThanAccount = !!newest && newest.date >= account.balanceDate.slice(0, 10);
  const advances = !!newest && (!lastBefore || newest.date > lastBefore || (newest.date === lastBefore && todosValidos.some((v) => v.date === newest.date)));
  const balance = newest && notOlderThanAccount && advances ? { amount: newest.balance!, date: newest.date } : null;

  let transfersLinked = 0;
  if (!dryRun) {
    transaction(ctx.db, () => {
      const inserted = valid.map((v) =>
        ctx.repos.transactions.insert({ isDemo: false, accountId: account.id, ...v, status: 'confirmada', transferGroupId: null, origin: 'import' }),
      );
      for (const p of parejas) ctx.repos.transactions.update(p.iphoneId, { externalId: p.externalId });
      // Une cada traspaso con la pata contraria en otra cuenta propia de la misma moneda que no
      // sea espejo de esta ni al reves (mismo importe, +-3 dias, la mas cercana).
      const counterpart = ctx.db.prepare(
        `SELECT t.id FROM transactions t JOIN accounts a ON a.id = t.account_id
         WHERE t.account_id <> ? AND t.is_demo = 0 AND t.type = 'transferencia' AND t.transfer_group_id IS NULL
           AND a.currency = ? AND coalesce(a.mirror_of_account_id, '') <> ? AND t.account_id <> coalesce(?, '')
           AND t.amount = ? AND abs(julianday(t.date) - julianday(?)) <= 3
         ORDER BY abs(julianday(t.date) - julianday(?)), t.date LIMIT 1`,
      );
      for (const t of inserted.filter((x) => x.type === 'transferencia')) {
        const other = counterpart.get(account.id, account.currency, account.id, account.mirrorOfAccountId, -t.amount, t.date, t.date) as { id: string } | undefined;
        if (!other) continue;
        const group = crypto.randomUUID();
        ctx.repos.transactions.update(t.id, { transferGroupId: group });
        ctx.repos.transactions.update(other.id, { transferGroupId: group });
        transfersLinked++;
      }
      if (balance) ctx.repos.accounts.update(account.id, { balance: balance.amount, balanceDate: `${balance.date}T00:00:00.000Z`, balanceOrigin: 'manual' });
    });
  }
  return {
    imported: dryRun ? 0 : valid.length,
    valid: valid.length,
    duplicates,
    errors: parsed.errors.slice(0, 50),
    preview: valid.slice(-10).reverse().map(({ externalId: _, ...p }) => p),
    transfersLinked,
    balance,
    yaApuntados,
  };
}
