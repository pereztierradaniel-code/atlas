// Oficina de subagentes (fase 6). A la izquierda el edificio (se pulsa un piso para verlo), en el centro la planta
// del piso elegido con la gente andando y trabajando, a la derecha el chat del coordinador del piso y abajo la barra
// de progreso. Al pulsar una personita sale su resumen; al pulsar el centro de control o el archivador, su panel.
// En el móvil, la planta y el chat se alternan con dos pestañas.

import { BarraTokens } from '@client/components/BarraTokens';
import { Archive, ArrowLeft, LayoutDashboard } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import type { OfficeFloorState, OfficeState, RoomId } from '@shared/oficina';
import { BarraProgreso } from './BarraProgreso';
import { Building, type BuildingFloor } from './Building';
import { ChatPiso } from './ChatPiso';
import { ESCENAS, escena, escenaEstudio, type EscenaId } from './escenas';
import { PlanoEstudio } from './estudio/PlanoEstudio';
import { FloorPlan } from './FloorPlan';
import { CHAT_EJEMPLO, ESTADOS, puedeEscribir, SALAS_PANEL } from './interfaz';
import { Archivo, CentroControl } from './Paneles';
import { COLOR_ESTADO, TEXTO_ESTADO } from './Persona';
import { Resumen } from './Resumen';
import { useChatPiso } from './useChatPiso';
import { useOficina } from './useOficina';
import { volverAAtlas } from '../atlas/oficinaLink';
import './oficina.css';
import './oficina-interfaz.css';

type PanelId = 'control' | 'archivo';

/** Piso con su propia planta (id del registro de plantas). */
const ESTUDIO = 'estudio-video';

/** Por qué no se puede escribir en el chat del piso (o null si se puede). */
function bloqueoChat(piso: OfficeFloorState, ejemplo: boolean): string | null {
  if (puedeEscribir(piso, ejemplo)) return null;
  if (piso.enObras) return 'Este piso está en obras';
  if (ejemplo) return 'Vista de ejemplo: sin conexión con la oficina';
  return 'Reproduciendo la demostración';
}

/** Edificio de ejemplo: el piso 1 con una escena, el estudio de vídeo y tres pisos en obras. */
export function estadoDeEjemplo(id: EscenaId, desde?: string): OfficeState {
  const actividad = escena(id, desde);
  const floors: OfficeFloorState[] = [{ id: 'startup', numero: 1, nombre: 'Investigación', enObras: false, mode: actividad.tarea ? 'completo' : 'ligero', chat: null, actividad }];
  for (let n = 2; n <= 5; n++) {
    if (n === 4) floors.push({ id: ESTUDIO, numero: 4, nombre: 'Estudio de vídeo', enObras: false, mode: 'ligero', chat: null, actividad: escenaEstudio(id, desde) });
    else floors.push({ id: `piso-${n}`, numero: n, nombre: `Piso ${n}`, enObras: true, mode: 'ligero', chat: null, actividad: null });
  }
  return { floors };
}

/** `?escenas` en la dirección fuerza las escenas de ejemplo aunque haya servidor (para revisar el dibujo). */
function pideEscenas(): boolean {
  return typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('escenas');
}

/** `?piso=N` abre la oficina en ese piso (lo usa Atlas al pulsar un aviso o a un trabajador). */
export function pisoInicial(search: string): number {
  const n = Number(new URLSearchParams(search).get('piso'));
  return Number.isInteger(n) && n >= 1 && n <= 9 ? n : 1;
}

export function OficinaPage() {
  const vivo = useOficina();
  const [forzar] = useState(pideEscenas);
  const [escenaId, setEscenaId] = useState<EscenaId>('cadena');
  /** Cuándo se eligió la escena de ejemplo: desde ahí cuenta el «lleva…» del resumen. */
  const [desde, setDesde] = useState(() => new Date().toISOString());
  const [numero, setNumero] = useState(() => (typeof window === 'undefined' ? 1 : pisoInicial(window.location.search)));
  const [elegida, setElegida] = useState<string | null>(null);
  // Pulsar otra vez a la misma personita cierra su resumen.
  const elegir = useCallback((id: string) => setElegida((actual) => (actual === id ? null : id)), []);
  const cerrar = useCallback(() => setElegida(null), []);
  const [panel, setPanel] = useState<PanelId | null>(null);
  const abrirSala = useCallback((id: RoomId) => {
    const p = SALAS_PANEL[id];
    if (p) setPanel((actual) => (actual === p ? null : p));
  }, []);
  const cerrarPanel = useCallback(() => setPanel(null), []);
  /** En el móvil: qué se ve, la planta o el chat. */
  const [vista, setVista] = useState<'planta' | 'chat'>('planta');

  const ejemplo = forzar || !vivo;
  const state = useMemo(() => (ejemplo ? estadoDeEjemplo(escenaId, desde) : vivo!), [ejemplo, escenaId, desde, vivo]);
  const piso = state.floors.find((f) => f.numero === numero) ?? state.floors[0];
  const acciones = useChatPiso(piso?.id ?? '');
  const edificio: BuildingFloor[] = state.floors.map((f) => ({ id: f.id, numero: f.numero, nombre: f.nombre, enObras: f.enObras, mode: f.enObras ? null : f.mode, ocupado: !!f.actividad?.tarea || (f.id === ESTUDIO && !!f.actividad?.workers.some((w) => w.estado === 'trabajando')) }));

  if (!piso) return null;
  const actividad = piso.actividad;
  const persona = actividad?.workers.find((w) => w.id === elegida) ?? null;
  const chat = ejemplo && !piso.enObras ? CHAT_EJEMPLO : piso.chat;
  const permisos = chat?.pending.length ?? 0;

  return (
    <div className={`oficina vista-${vista}`}>
      <div className="of-fondo" aria-hidden="true" />
      <header className="of-cabecera">
        <button type="button" className="of-volver" onClick={volverAAtlas} title="Volver a Atlas">
          <ArrowLeft size="1em" /> <span>Volver a Atlas</span>
        </button>
        <span className="of-marca">OFICINA</span>
        <span className="of-donde">
          Piso {piso.numero} · {piso.enObras ? 'en obras' : piso.nombre}
        </span>
        {ejemplo && <span className="of-ejemplo">Escenas de ejemplo</span>}
        <BarraTokens className="of-tokens" />
        <span className="of-cab-botones">
          <button type="button" aria-pressed={panel === 'control'} onClick={() => setPanel((p) => (p === 'control' ? null : 'control'))}>
            <LayoutDashboard size="1em" /> <span>Centro de control</span>
          </button>
          {!piso.enObras && (
            <button type="button" aria-pressed={panel === 'archivo'} onClick={() => setPanel((p) => (p === 'archivo' ? null : 'archivo'))}>
              <Archive size="1em" /> <span>Archivador</span>
            </button>
          )}
        </span>
        <span className="of-pestanas" role="tablist" aria-label="Vista">
          <button type="button" role="tab" aria-selected={vista === 'planta'} onClick={() => setVista('planta')}>
            Planta
          </button>
          <button type="button" role="tab" aria-selected={vista === 'chat'} onClick={() => setVista('chat')}>
            Chat{permisos > 0 && <b className="of-pestana-aviso" aria-label={`${permisos} permisos pendientes`}>!</b>}
          </button>
        </span>
      </header>

      <aside className="of-lateral" aria-label="Edificio">
        <Building
          floors={edificio}
          seleccionado={piso.numero}
          onSelect={(n) => {
            setNumero(n);
            cerrar();
            setPanel((p) => (p === 'archivo' ? null : p));
          }}
        />
      </aside>

      <main className="of-centro">
        {/* La clave reinicia el movimiento al cambiar de piso o de origen de datos: nadie cruza andando de un piso a otro. */}
        {piso.id === ESTUDIO ? (
          <PlanoEstudio numero={piso.numero} nombre={piso.nombre} actividad={actividad} elegida={persona?.id ?? null} onElegir={elegir} />
        ) : (
          <FloorPlan key={`${piso.id}-${ejemplo}`} numero={piso.numero} nombre={piso.nombre} enObras={piso.enObras} actividad={actividad} elegida={persona?.id ?? null} onElegir={elegir} onSala={abrirSala} />
        )}
        <ul className="of-leyenda" aria-label="Estados">
          {ESTADOS.map((e) => (
            <li key={e}>
              <i style={{ background: COLOR_ESTADO[e] }} />
              {TEXTO_ESTADO[e]}
            </li>
          ))}
        </ul>
        {ejemplo && !piso.enObras && (
          <div className="of-escenas" role="group" aria-label="Escenas de ejemplo">
            {ESCENAS.map((e) => (
              <button
                key={e.id}
                type="button"
                aria-pressed={e.id === escenaId}
                onClick={() => {
                  setEscenaId(e.id);
                  setDesde(new Date().toISOString());
                }}
              >
                {e.nombre}
              </button>
            ))}
          </div>
        )}
        {panel === 'control' && (
          <CentroControl
            state={state}
            onCerrar={cerrarPanel}
            onElegir={(n, id) => {
              setNumero(n);
              setElegida(id);
              setPanel(null);
              setVista('planta');
            }}
          />
        )}
        {panel === 'archivo' && !piso.enObras && <Archivo floorId={piso.id} ejemplo={ejemplo} onCerrar={cerrarPanel} />}
        {persona && <Resumen worker={persona} ayuda={piso.id === ESTUDIO ? 'Te espera en la sección Vídeos del dashboard.' : undefined} onCerrar={cerrar} />}
      </main>

      <aside className="of-derecha" aria-label="Chat del piso">
        <ChatPiso
          piso={`piso ${piso.numero}`}
          chat={chat}
          mode={piso.enObras ? null : piso.mode}
          bloqueo={bloqueoChat(piso, ejemplo)}
          error={acciones.error}
          nivel={piso.nivel}
          reanudable={ejemplo ? null : piso.reanudable}
          onSend={acciones.send}
          onEncargar={ejemplo || piso.id === ESTUDIO ? undefined : acciones.encargar}
          onNivel={ejemplo || piso.enObras ? undefined : (v) => void acciones.setNivel(v)}
          onReanudar={(id) => void acciones.reanudar(id)}
          onAnswer={(id, allow) => void acciones.answer(id, allow)}
          onStop={() => void acciones.stop()}
          onReset={() => void acciones.reset()}
        />
      </aside>

      <BarraProgreso piso={piso} />
    </div>
  );
}
