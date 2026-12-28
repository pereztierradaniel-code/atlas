// Barra de tokens: uso del plan de Claude en la ventana de 5 h y en la de 7 días, con la hora de reinicio.
// Es independiente de la app donde se pone (terminales, oficina…): pide GET /api/terminales/tokens cada minuto
// y sus colores salen de variables con valor por defecto (--bt-ok, --bt-warn, --bt-err, --bt-track), que cada
// app puede redefinir. El texto hereda el color y la letra del sitio donde va.

import { Gauge } from 'lucide-react';
import { useEffect, useState, type CSSProperties } from 'react';
import type { UsoPlan, VentanaPlan } from '@shared/terminales';

const CADA_MS = 60_000;
/** Pasado este tiempo sin medir, el dato se marca como viejo. */
const VIEJO_MS = 30 * 60_000;

/** Color de la barra según lo gastado. */
export function nivelUso(p: number | null): 'ok' | 'warn' | 'err' | 'nada' {
  if (p === null) return 'nada';
  return p >= 90 ? 'err' : p >= 70 ? 'warn' : 'ok';
}

/** «14:30» si es en las próximas 24 h; si no, «mié 14:30». */
export function textoReinicio(iso: string | null, ahora: number = Date.now()): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const hora = d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
  return d.getTime() - ahora < 24 * 3600_000 ? hora : `${d.toLocaleDateString('es-ES', { weekday: 'short' })} ${hora}`;
}

const COLOR = { ok: 'var(--bt-ok, #3fb950)', warn: 'var(--bt-warn, #d29922)', err: 'var(--bt-err, #f85149)', nada: 'transparent' } as const;

const s = {
  barra: { display: 'inline-flex', alignItems: 'center', gap: '0.75rem', fontSize: '0.75rem', lineHeight: 1, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' },
  ventana: { display: 'inline-flex', alignItems: 'center', gap: '0.375rem' },
  etiqueta: { opacity: 0.7 },
  pista: { position: 'relative', width: '3.5rem', height: '0.375rem', borderRadius: '99px', overflow: 'hidden', background: 'var(--bt-track, color-mix(in srgb, currentColor 18%, transparent))' },
  reinicio: { opacity: 0.6 },
} satisfies Record<string, CSSProperties>;

function Ventana({ nombre, largo, v, ahora }: { nombre: string; largo: string; v: VentanaPlan | null; ahora: number }) {
  const p = v?.porcentaje ?? null;
  const reinicio = textoReinicio(v?.reinicio ?? null, ahora);
  const titulo = !v ? `${largo}: sin datos` : p === null ? `${largo}: ya se reinició (uso actual desconocido)` : `${largo}: ${p} % usado${reinicio ? `, se reinicia a las ${reinicio}` : ''}`;
  return (
    <span style={s.ventana} title={titulo}>
      <span style={s.etiqueta}>{nombre}</span>
      <span
        style={s.pista}
        role="meter"
        aria-label={titulo}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={p ?? undefined}
      >
        <i style={{ position: 'absolute', inset: 0, width: `${p ?? 0}%`, borderRadius: 'inherit', background: COLOR[nivelUso(p)] }} />
      </span>
      <strong style={{ fontWeight: 600 }}>{p === null ? '—' : `${p} %`}</strong>
      {reinicio && <span style={s.reinicio}>↻ {reinicio}</span>}
    </span>
  );
}

export function BarraTokens({ className, style }: { className?: string; style?: CSSProperties }) {
  const [uso, setUso] = useState<UsoPlan | null | undefined>(undefined);
  const [ahora, setAhora] = useState(() => Date.now());

  useEffect(() => {
    let vivo = true;
    const leer = () => {
      fetch('/api/terminales/tokens')
        .then((r) => (r.ok ? (r.json() as Promise<UsoPlan | null>) : null))
        .then((u) => {
          if (!vivo) return;
          setUso(u);
          setAhora(Date.now());
        })
        .catch(() => vivo && setUso(null));
    };
    leer();
    const reloj = setInterval(leer, CADA_MS);
    return () => {
      vivo = false;
      clearInterval(reloj);
    };
  }, []);

  if (uso === undefined) return null;
  const medido = uso?.actualizado ? new Date(uso.actualizado).getTime() : null;
  const viejo = medido !== null && ahora - medido > VIEJO_MS;
  return (
    <div
      className={className}
      style={{ ...s.barra, opacity: viejo || !uso ? 0.65 : 1, ...style }}
      role="group"
      aria-label="Uso del plan de Claude"
      title={!uso ? 'Sin datos del plan (el puente de Telegram aún no los ha guardado)' : viejo && medido ? `Medido a las ${textoReinicio(new Date(medido).toISOString(), ahora)}` : undefined}
    >
      <Gauge size={14} aria-hidden style={{ opacity: 0.7 }} />
      <Ventana nombre="5 h" largo="Ventana de 5 horas" v={uso?.cincoHoras ?? null} ahora={ahora} />
      <Ventana nombre="7 d" largo="Ventana de 7 días" v={uso?.sieteDias ?? null} ahora={ahora} />
    </div>
  );
}
