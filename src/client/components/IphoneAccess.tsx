// Ajustes › iPhone: código propio del iPhone, permisos por área, cargador de Scriptable
// (la app del iPhone se actualiza sola desde el PC) y registro de lo que ha enviado el móvil.

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, KeyRound } from 'lucide-react';
import { api } from '../lib/api';
import { origenCargador, scriptCargador } from '../lib/iphoneWidget';
import { Button } from './ui';
import { useToast } from './Toast';

const PERMISOS = [
  ['resumen', 'Resumen y widgets'],
  ['movimientos', 'Apuntar movimientos'],
  ['saldo', 'Ver el saldo (con PIN)'],
  ['daily', 'Marcar daily'],
  ['sueno', 'Sueño'],
  ['comida', 'Comida con foto'],
  ['gimnasio', 'Gimnasio'],
] as const;
type Permiso = (typeof PERMISOS)[number][0];
type Estado = { configured: boolean; createdAt?: string; lastUsed?: string | null; permisos?: Record<Permiso, boolean> };
type Envio = { id: string; tipo: string; creadoEn: string; recibidoEn: string; estado: string; resumen: string | null; error: string | null };

export function IphoneAccess() {
  const qc = useQueryClient();
  const toast = useToast();
  const estado = useQuery({ queryKey: ['iosToken'], queryFn: () => api.get<Estado>('/ios/token') });
  const envios = useQuery({ queryKey: ['iosEnvios'], queryFn: () => api.get<Envio[]>('/ios/envios?limit=20'), enabled: !!estado.data?.configured });
  const [codigo, setCodigo] = useState<string | null>(null);
  const generar = useMutation({
    mutationFn: () => api.post<{ token: string }>('/ios/token'),
    onSuccess: (r) => (setCodigo(r.token), void qc.invalidateQueries({ queryKey: ['iosToken'] })),
    onError: (e: Error) => toast.show(e.message, 'error'),
  });
  const revocar = useMutation({
    mutationFn: () => api.del('/ios/token'),
    onSuccess: () => (setCodigo(null), void qc.invalidateQueries({ queryKey: ['iosToken'] }), toast.show('Código del iPhone revocado', 'success')),
    onError: (e: Error) => toast.show(e.message, 'error'),
  });
  const permisos = useMutation({
    mutationFn: (p: Partial<Record<Permiso, boolean>>) => api.put('/ios/token/permisos', { permisos: p }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['iosToken'] }),
    onError: (e: Error) => toast.show(e.message, 'error'),
  });
  const copiar = (t: string, que: string) => void navigator.clipboard.writeText(t).then(() => toast.show(`${que} copiado`, 'success'));
  const base = window.location.origin;
  const https = origenCargador(base);
  const fecha = (iso?: string | null) => (iso ? new Date(iso).toLocaleString('es-ES', { dateStyle: 'medium', timeStyle: 'short' }) : 'nunca');

  return (
    <div className="stack" style={{ gap: 8, borderTop: '1px solid var(--border)', paddingTop: 16 }}>
      <h3 className="row small" style={{ fontWeight: 600 }}>
        <KeyRound size={16} aria-hidden /> iPhone: widgets, centro de control y sueño
      </h3>
      <p className="small muted">
        Un código solo para el iPhone, aparte de tu contraseña. Desde el móvil solo se apuntan cosas nuevas: no se borra ni se edita nada. Necesita Tailscale. Sin PC, el iPhone guarda lo apuntado y lo envía al
        volver a conectar, sin duplicados.
      </p>
      {estado.data?.configured ? (
        <p className="xsmall faint">
          Código creado el {fecha(estado.data.createdAt)} · último uso: {fecha(estado.data.lastUsed)}
        </p>
      ) : (
        <p className="xsmall faint">Aún no hay código.</p>
      )}
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <Button
          size="sm"
          onClick={() => (!estado.data?.configured || confirm('El código anterior dejará de funcionar (también en el atajo de Salud). ¿Crear uno nuevo?')) && generar.mutate()}
          loading={generar.isPending}
        >
          {estado.data?.configured ? 'Crear un código nuevo' : 'Crear el código'}
        </Button>
        {estado.data?.configured && (
          <Button size="sm" variant="ghost" onClick={() => revocar.mutate()} loading={revocar.isPending}>
            Revocar
          </Button>
        )}
        {https ? (
          <Button size="sm" variant="ghost" onClick={() => copiar(scriptCargador(base), 'Cargador')}>
            <Copy size={14} aria-hidden /> Copiar cargador
          </Button>
        ) : (
          <span className="xsmall faint">Para copiar el cargador, abre esta página en el iPhone (dirección https de Tailscale).</span>
        )}
      </div>
      {codigo && (
        <div className="ios-codigo" role="status">
          <p className="small">Cópialo ahora: no se volverá a mostrar. Después ejecuta PersonalOS en Scriptable y lo cogerá solo del portapapeles.</p>
          <code>{codigo}</code>
          <Button size="sm" onClick={() => copiar(codigo, 'Código')}>
            <Copy size={14} aria-hidden /> Copiar
          </Button>
        </div>
      )}

      {estado.data?.configured && estado.data.permisos && (
        <fieldset className="stack" style={{ gap: 4, border: 0, padding: 0 }}>
          <legend className="small" style={{ fontWeight: 600 }}>
            Qué puede ver y apuntar el iPhone
          </legend>
          {PERMISOS.map(([k, label]) => (
            <label key={k} className="checkbox small">
              <input type="checkbox" checked={estado.data!.permisos![k]} disabled={permisos.isPending} onChange={(e) => permisos.mutate({ [k]: e.target.checked })} /> {label}
            </label>
          ))}
        </fieldset>
      )}

      <details className="small">
        <summary>Instalar en el iPhone (una vez)</summary>
        <ol className="steps">
          <li>App Tailscale › ajustes › activa «VPN a petición» para que esté siempre conectado.</li>
          <li>
            En el iPhone abre esta página › <strong>Copiar cargador</strong>. En Scriptable: <strong>+</strong> › pegar › renombra el script a <code>PersonalOS</code> › Listo.
          </li>
          <li>
            Aquí: <strong>Crear un código nuevo</strong> › Copiar. En Scriptable toca <code>PersonalOS</code>: coge el código solo, te pide un PIN (tapa el saldo) y abre el menú. Elige{' '}
            <strong>Diagnóstico</strong>; si algo sale en «NO» o «error», manda una captura.
          </li>
          <li>
            Atajos › <strong>+</strong> › acción «Ejecutar script» (Scriptable) › script <code>PersonalOS</code>, parámetro <code>movimiento</code>, «Ejecutar en la app» desactivado. Llámalo «Movimiento». Repite con{' '}
            <code>sincronizar</code> («Sincronizar»).
          </li>
          <li>Centro de control › mantén pulsado › Añadir un control › Atajos › Movimiento.</li>
          <li>Opcional: Atajos › Automatización › + › Wi-Fi (la de casa) › Ejecutar inmediatamente › atajo «Sincronizar».</li>
          <li>Cada vez que cambie la app en el PC, el iPhone la descarga sola: no hay que volver a pegar nada.</li>
        </ol>
      </details>
      <details className="small">
        <summary>Sueño desde Salud (Atajos)</summary>
        <p className="xsmall faint">Si creas un código nuevo, cambia también la cabecera de este atajo.</p>
        <ol className="steps">
          <li>En Atajos › Automatización, crea una «personal» con el disparador «Al despertar» (o «Alarma se detiene»).</li>
          <li>
            Acción «Buscar muestras de salud»: tipo <em>Análisis del sueño</em>, fecha de inicio «en las últimas 24 horas».
          </li>
          <li>
            Acción «Repetir con cada» sobre las muestras y, dentro, «Diccionario» con <code>start</code> = Fecha de inicio, <code>end</code> = Fecha de fin y <code>value</code> = Valor (formato ISO 8601).
          </li>
          <li>
            Fuera del bucle, «Diccionario» con <code>samples</code> = Resultados de Repetir, y «Obtener contenido de URL»: <code>{base}/ios/sleep</code>, método POST, cuerpo JSON (ese diccionario) y cabecera{' '}
            <code>Authorization</code> = <code>Bearer TU_CODIGO</code>.
          </li>
          <li>Desactiva «Preguntar antes de ejecutar». Si ese día ya tiene sueño apuntado a mano, no se pisa.</li>
        </ol>
      </details>

      {estado.data?.configured && (
        <details className="small">
          <summary>Últimos envíos del iPhone</summary>
          {!envios.data?.length ? (
            <p className="xsmall faint">Todavía no ha enviado nada.</p>
          ) : (
            <ul className="stack" style={{ gap: 2, paddingLeft: 16 }}>
              {envios.data.map((e) => (
                <li key={e.id} className="xsmall">
                  {fecha(e.creadoEn)} · {e.estado === 'ok' ? (e.resumen ?? e.tipo) : <span className="text-red">{e.tipo}: {e.error}</span>}
                </li>
              ))}
            </ul>
          )}
        </details>
      )}
    </div>
  );
}
