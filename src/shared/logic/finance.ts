import type { Account, Transaction } from '../types';
import { addDays, monthKey, type DateStr } from '../time';

export interface BalanceSummary {
  total: number;
  bySource: Record<Account['balanceOrigin'], number>;
  counted: Account[];
  excluded: { account: Account; reason: string }[];
  /** Hay cuentas en otra moneda que no se suman (sin tipo de cambio). */
  otherCurrencies: string[];
}

/**
 * Saldo total sin duplicados: excluye las cuentas marcadas fuera del total,
 * las que reflejan el mismo dinero que otra (mirrorOfAccountId) y las de otra moneda.
 */
export function balanceSummary(accounts: Account[], currency: string): BalanceSummary {
  const bySource = { synced: 0, manual: 0, demo: 0 };
  const counted: Account[] = [];
  const excluded: BalanceSummary['excluded'] = [];
  const other = new Set<string>();
  const ids = new Set(accounts.map((a) => a.id));
  for (const a of accounts) {
    if (!a.includeInTotal) excluded.push({ account: a, reason: 'Excluida del total por el usuario' });
    else if (a.mirrorOfAccountId && ids.has(a.mirrorOfAccountId))
      excluded.push({ account: a, reason: 'Refleja el mismo dinero que otra cuenta' });
    else if (a.currency !== currency) {
      other.add(a.currency);
      excluded.push({ account: a, reason: `Moneda ${a.currency} sin conversion` });
    } else {
      counted.push(a);
      bySource[a.balanceOrigin] += a.balance;
    }
  }
  const total = bySource.synced + bySource.manual + bySource.demo;
  return { total, bySource, counted, excluded, otherCurrencies: [...other] };
}

/** Movimiento que afecta a la economia externa: no es transferencia interna y esta confirmado. */
export const isExternal = (t: Transaction) => t.type !== 'transferencia' && t.status === 'confirmada';

export function sumExpenses(txs: Transaction[], from: DateStr, to: DateStr): number {
  let s = 0;
  for (const t of txs) if (isExternal(t) && t.type === 'gasto' && t.date >= from && t.date <= to) s += -t.amount;
  return s;
}

export function sumIncome(txs: Transaction[], from: DateStr, to: DateStr): number {
  let s = 0;
  for (const t of txs) if (isExternal(t) && t.type === 'ingreso' && t.date >= from && t.date <= to) s += t.amount;
  return s;
}

export interface IncomeExpense {
  income: number;
  expense: number;
  /** Gastos como porcentaje de los ingresos; null si no hubo ingresos. */
  expensePctOfIncome: number | null;
  /** Ahorro como porcentaje de los ingresos. */
  savingsPct: number | null;
}

export function incomeVsExpense(txs: Transaction[], from: DateStr, to: DateStr): IncomeExpense {
  const income = sumIncome(txs, from, to);
  const expense = sumExpenses(txs, from, to);
  return {
    income,
    expense,
    expensePctOfIncome: income > 0 ? (expense / income) * 100 : null,
    savingsPct: income > 0 ? ((income - expense) / income) * 100 : null,
  };
}

export function expensesByCategory(txs: Transaction[], from: DateStr, to: DateStr): { category: string; amount: number }[] {
  const m = new Map<string, number>();
  for (const t of txs)
    if (isExternal(t) && t.type === 'gasto' && t.date >= from && t.date <= to)
      m.set(t.category, (m.get(t.category) ?? 0) - t.amount);
  return [...m].map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount);
}

export interface MonthPoint {
  month: string; // YYYY-MM
  income: number;
  expense: number;
  /** Saldo al final del mes reconstruido desde el saldo actual; null si no se puede. */
  balance: number | null;
}

/**
 * Serie mensual. El saldo al cierre de cada mes se reconstruye restando al
 * saldo actual de las cuentas contadas los movimientos posteriores a ese mes
 * (incluye transferencias con cuentas no contadas, excluye pendientes).
 */
export function monthlySeries(txs: Transaction[], countedAccounts: Account[], months: string[]): MonthPoint[] {
  const counted = new Set(countedAccounts.map((a) => a.id));
  const current = countedAccounts.reduce((s, a) => s + a.balance, 0);
  const booked = txs.filter((t) => t.status === 'confirmada');
  return months.map((m) => {
    let income = 0;
    let expense = 0;
    let after = 0;
    for (const t of booked) {
      const k = monthKey(t.date);
      if (k === m && t.type === 'ingreso') income += t.amount;
      if (k === m && t.type === 'gasto') expense -= t.amount;
      if (k > m && counted.has(t.accountId)) after += t.amount;
    }
    return { month: m, income, expense, balance: countedAccounts.length ? current - after : null };
  });
}

export function lastNMonths(today: DateStr, n: number): string[] {
  const [y, mo] = today.split('-').map(Number) as [number, number];
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(y, mo - 1 - i, 1));
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return out;
}

export function weekRange(today: DateStr, isoWeekday: number): [DateStr, DateStr] {
  const start = addDays(today, 1 - isoWeekday);
  return [start, addDays(start, 6)];
}

// ---------- Importacion CSV ----------

/** Analizador CSV con comillas, separador autodetectado (; , o tabulador). */
export function parseCsv(input: string): string[][] {
  const textIn = input.replace(/^﻿/, '');
  const firstLine = textIn.split(/\r?\n/, 1)[0] ?? '';
  const delim = [';', '\t', ','].reduce((best, d) =>
    firstLine.split(d).length > firstLine.split(best).length ? d : best,
  );
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < textIn.length; i++) {
    const c = textIn[i]!;
    if (quoted) {
      if (c === '"') {
        if (textIn[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === delim) {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && textIn[i + 1] === '\n') i++;
      row.push(field);
      if (row.some((f) => f.trim() !== '')) rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== '')) rows.push(row);
  return rows.map((r) => r.map((f) => f.trim()));
}

/** Interpreta importes como "1.234,56", "-12.5", "1,234.56 EUR" o "(45,00)". */
export function parseAmount(raw: string): number | null {
  let s = raw.replace(/[^\d,.\-()+]/g, '');
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  if (s.startsWith('-')) {
    negative = !negative;
    s = s.slice(1);
  }
  s = s.replace(/^\+/, '');
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  if (lastComma > lastDot) s = s.replace(/\./g, '').replace(',', '.');
  else s = s.replace(/,/g, '');
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return negative ? -n : n;
}

export function parseDate(raw: string, format: 'YYYY-MM-DD' | 'DD/MM/YYYY' | 'MM/DD/YYYY'): DateStr | null {
  const parts = raw.trim().split(/[-/.]/).map((p) => p.trim());
  if (parts.length < 3) return null;
  let y: string, m: string, d: string;
  if (format === 'YYYY-MM-DD') [y, m, d] = parts as [string, string, string];
  else if (format === 'DD/MM/YYYY') [d, m, y] = parts as [string, string, string];
  else [m, d, y] = parts as [string, string, string];
  if (y.length === 2) y = `20${y}`;
  const out = `${y.padStart(4, '0')}-${m.padStart(2, '0')}-${d.slice(0, 2).padStart(2, '0')}`;
  const t = new Date(`${out}T00:00:00Z`);
  if (Number.isNaN(t.getTime()) || t.toISOString().slice(0, 10) !== out) return null;
  return out;
}

/** Huella estable de un movimiento importado para no duplicarlo en reimportaciones. */
export function txFingerprint(accountId: string, date: DateStr, amount: number, description: string, occurrence: number): string {
  const norm = description.toLowerCase().replace(/\s+/g, ' ').trim();
  return `csv:${accountId}:${date}:${amount.toFixed(2)}:${norm}:${occurrence}`;
}
