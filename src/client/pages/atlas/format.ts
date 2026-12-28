// Textos de Atlas: saludo segun la hora, fecha con reloj y estado del motor.

import type { AtlasChatState, AtlasEngineStatus, AtlasSaldo } from '@shared/atlas';
import { nombreModelo } from '@shared/modelos';

export function greeting(hour: number): string {
  if (hour >= 6 && hour < 13) return 'Buenos días';
  if (hour >= 13 && hour < 20) return 'Buenas tardes';
  return 'Buenas noches';
}

const pad = (n: number) => String(n).padStart(2, '0');

/** «Jueves, 12 de noviembre - 00:00:00» */
export function formatAtlasDate(d: Date): string {
  const base = d.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });
  const cap = base.charAt(0).toUpperCase() + base.slice(1);
  return `${cap} - ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

const QUE_HACE: Record<AtlasEngineStatus, string> = { off: 'apagado', idle: 'libre', thinking: 'ocupado', waiting: 'permiso', error: 'error' };

/** Fila «Motor» del panel Núcleo: el modelo en uso (o el predeterminado), sin su tamaño técnico, y qué está haciendo. */
export function textoMotor(chat: Pick<AtlasChatState, 'status' | 'modelo'> | null): string {
  if (!chat) return 'Sin conexión';
  const nombre = chat.modelo ? nombreModelo(chat.modelo.id).replace(/:free$|-a?\d+(?:\.\d+)?b(?=-|:|$)/g, '') : 'Claude';
  return `${nombre} · ${QUE_HACE[chat.status]}`;
}

/** Alto de la gráfica del saldo (0 arriba, 26 abajo). */
const ALTO = 26;

/** Textos y línea del saldo real. null = no hay cuentas; undefined = aún cargando; «error» = no se ha podido leer. */
export function textoSaldo(s: AtlasSaldo | null | undefined | 'error'): { amount: string; delta: string; spent: string; trend: number[] } {
  if (s === 'error') return { amount: '—', delta: 'No disponible', spent: '', trend: [] };
  if (!s) return { amount: '—', delta: s === null ? 'Sin cuentas' : 'Cargando…', spent: '', trend: [] };
  const dinero = (n: number, signo = false) => n.toLocaleString('es-ES', { style: 'currency', currency: s.moneda, useGrouping: 'always', ...(signo ? { signDisplay: 'exceptZero' } : {}) } as Intl.NumberFormatOptions);
  const min = Math.min(...s.tendencia);
  const rango = Math.max(...s.tendencia) - min;
  const dia = s.fecha ? new Date(`${s.fecha}T12:00:00`).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' }) : null;
  return {
    amount: dinero(s.total),
    delta: `${dinero(s.semana, true)} esta semana`,
    spent: `Gastos: ${dinero(s.gastosMes)} este mes${dia ? ` · saldo del ${dia}` : ''}`,
    trend: s.tendencia.map((v) => (rango ? ALTO - 3 - ((v - min) / rango) * (ALTO - 6) : ALTO / 2)),
  };
}
