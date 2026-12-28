// Extractos de movimientos de BBVA («Últimos movimientos», exportados a Excel).
// Cabecera: F.Valor | Fecha | Concepto | Movimiento | Importe | Divisa | Disponible | Divisa | Observaciones.
// Se usa la fecha de operacion (Fecha), no la fecha valor.

import type { TxType } from '../types';
import type { DateStr } from '../time';
import { parseAmount, parseDate } from './finance';

export interface BbvaMovement {
  date: DateStr;
  description: string;
  amount: number;
  /** Saldo disponible tras el movimiento; null si el extracto no lo trae. */
  balance: number | null;
}

/** Textos de la columna Movimiento que no aportan nada a la descripcion. */
const GENERIC_DETAIL = new Set(['', 'pago con tarjeta', 'otros']);

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const clean = (s: string) => s.replace(/\s+/g, ' ').trim();

function number(raw: string | undefined): number | null {
  if (raw === undefined || raw.trim() === '') return null;
  const n = /^-?\d+(\.\d+)?(e-?\d+)?$/i.test(raw.trim()) ? Number(raw) : parseAmount(raw);
  return n === null || !Number.isFinite(n) ? null : Math.round(n * 100) / 100;
}

export function parseBbvaRows(rows: string[][]): { movements: BbvaMovement[]; errors: { row: number; message: string }[] } {
  const headerAt = rows.findIndex((r) => {
    const cells = r.map(norm);
    return cells.includes('fecha') && cells.includes('concepto') && cells.includes('importe');
  });
  if (headerAt < 0) throw new Error('El archivo no parece un extracto de movimientos de BBVA (no tiene las columnas Fecha, Concepto e Importe).');
  const header = rows[headerAt]!.map(norm);
  const col = { date: header.indexOf('fecha'), concept: header.indexOf('concepto'), detail: header.indexOf('movimiento'), amount: header.indexOf('importe'), balance: header.indexOf('disponible') };

  const movements: BbvaMovement[] = [];
  const errors: { row: number; message: string }[] = [];
  rows.slice(headerAt + 1).forEach((r, i) => {
    if (r.every((c) => c.trim() === '')) return;
    const row = headerAt + i + 2;
    const date = parseDate(r[col.date] ?? '', 'DD/MM/YYYY');
    const amount = number(r[col.amount]);
    const concept = clean(r[col.concept] ?? '');
    const detail = col.detail >= 0 ? clean(r[col.detail] ?? '') : '';
    if (!date) return void errors.push({ row, message: 'Fecha no válida' });
    if (amount === null || amount === 0) return void errors.push({ row, message: 'Importe no válido' });
    if (!concept) return void errors.push({ row, message: 'Concepto vacío' });
    const description = (GENERIC_DETAIL.has(norm(detail)) ? concept : `${concept} · ${detail}`).slice(0, 200);
    movements.push({ date, description, amount, balance: col.balance >= 0 ? number(r[col.balance]) : null });
  });
  return { movements, errors };
}

/** Reglas por orden: la primera que encaja decide la categoria. Se comparan sin tildes ni mayusculas. */
const RULES: [RegExp, string][] = [
  [/\bnomina\b/, 'Nómina'],
  [/\bbizum\b/, 'Bizum'],
  [/mercadona|carrefour|\blidl\b|\bdia\b|\baldi\b|alcampo|eroski|gadis|froiz|consum|supermercado|hipercor/, 'Supermercado'],
  [/estanco|tabacaria|tabaco/, 'Tabaco'],
  [/cafeteria|\bcafe\b|\bbar\b|\bpub\b|cerveceria|restaurante|burger|mcdonald|\bkfc\b|telepizza|pizzeria|glovo|just eat/, 'Restauración'],
  [/renfe|\bflix|autna|\balsa\b|monbus|blablacar|cabify|\buber\b|\btaxi\b|gasolinera|repsol|cepsa|\bgalp\b|parking/, 'Transporte'],
  [/spotify|netflix|\bhbo\b|disney|apple\.com|icloud|serato|youtube|anthropic|openai|chatgpt/, 'Suscripciones'],
  [/\bcines?\b|steam|playstation|ticketmaster/, 'Ocio'],
  [/libreria|joyer|fotografia|amazon|decathlon|corte ingles/, 'Compras'],
  [/farmacia|clinica|dentista|optica/, 'Salud'],
  [/revolut/, 'Revolut'],
  [/comision/, 'Comisiones'],
  [/cajero|reintegro|retirada/, 'Efectivo'],
];

export function categorizeBbva(description: string, amount: number): { category: string; type: TxType } {
  const d = norm(description);
  if (/\btraspaso\b/.test(d)) return { category: 'Traspaso', type: 'transferencia' };
  const type: TxType = amount > 0 ? 'ingreso' : 'gasto';
  const hit = RULES.find(([re]) => re.test(d));
  if (hit) return { category: hit[1], type };
  return { category: type === 'ingreso' ? 'Otros ingresos' : 'Sin categoría', type };
}
