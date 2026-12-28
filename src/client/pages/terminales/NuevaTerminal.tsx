// Diálogo «Nueva terminal»: carpeta del proyecto (validada en el servidor), botón rápido con el modelo
// ya elegido, perfil de carga y nombre. Si en la carpeta hay archivos que parecen secretos, se enseñan
// y hay que aceptarlos antes de arrancar.

import { AlertTriangle, Lock, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ESFUERZOS, MCP_CLAUDE_AI, proveedorPorId } from '@shared/terminales';
import type { Esfuerzo, InventarioCarga, PerfilCarga, PlantillaPerfilId, ProviderId, QuickButton, RolTerminal, TerminalMode, TerminalResumen } from '@shared/terminales';
import { PerfilPersonalizado, perfilInicial } from './PerfilPersonalizado';
import { SelectorTarea } from './SelectorTarea';
import type { TareaBreve } from './useTareas';
import { accionesTerminal, avisosDeSecretos, type TerminalesMeta } from './useTerminales';

interface Props {
  meta: TerminalesMeta;
  carpetaInicial: string | null;
  /** «equipo» cuando se crea para rellenar un hueco de la red. */
  modo?: TerminalMode;
  onCerrar: () => void;
  onCreada: (s: TerminalResumen) => void;
  /** Tareas del dashboard que se pueden vincular (paso 7). */
  tareas?: readonly TareaBreve[];
}

type Validacion = { ok: boolean; errores: string[]; avisos: string[] } | null;

export function NuevaTerminal({ meta, carpetaInicial, modo = 'independiente', onCerrar, onCreada, tareas = [] }: Props) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const [carpetas, setCarpetas] = useState<{ nombre: string; ruta: string }[]>([]);
  const [carpeta, setCarpeta] = useState(carpetaInicial ?? '');
  const [validacion, setValidacion] = useState<Validacion>(null);
  const [botonId, setBotonId] = useState(meta.botones.find((b) => b.proveedor === 'claude')?.id ?? meta.botones[0]?.id ?? '');
  const [esfuerzo, setEsfuerzo] = useState<Esfuerzo | null>(null);
  const [plantilla, setPlantilla] = useState<PlantillaPerfilId | 'personalizado'>(meta.plantillaPorDefecto);
  const [inventario, setInventario] = useState<InventarioCarga | null>(null);
  const [perfil, setPerfil] = useState<PerfilCarga | null>(null);
  const [nombre, setNombre] = useState('');
  const [roles, setRoles] = useState<RolTerminal[]>([]);
  const [rol, setRol] = useState('');
  const [taskId, setTaskId] = useState<string | null>(null);
  const [secretos, setSecretos] = useState<string[] | null>(null);
  const [aceptar, setAceptar] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    const d = dialogo.current;
    if (d && !d.open) d.showModal();
    accionesTerminal.carpetas().then((r) => setCarpetas(r.carpetas)).catch((e: Error) => setError(e.message));
  }, []);

  // Valida la carpeta en el servidor (y carga lo instalado en ella para el perfil personalizado).
  useEffect(() => {
    setSecretos(null);
    setAceptar(false);
    // Nada de la carpeta anterior mientras llega la validación de la nueva.
    setValidacion(null);
    setInventario(null);
    setRoles([]);
    setRol('');
    if (!carpeta) return;
    let vivo = true;
    accionesTerminal
      .validar(carpeta)
      .then((v) => {
        if (!vivo) return;
        setValidacion(v);
        if (v.ok) setError(null);
        if (v.ok) accionesTerminal.roles(carpeta).then((r) => vivo && setRoles(r.roles)).catch((e: Error) => vivo && setError(`No se han podido leer los roles: ${e.message}`));
        if (v.ok) accionesTerminal.inventario(carpeta).then((i) => vivo && setInventario(i)).catch(() => vivo && setInventario(meta.inventario));
      })
      .catch((e: Error) => vivo && setError(e.message));
    return () => {
      vivo = false;
    };
  }, [carpeta, meta.inventario]);

  // Con otra carpeta cambia lo instalado: el perfil personalizado se queda solo con lo que existe en ella.
  useEffect(() => {
    if (!inventario) return;
    const plugins = new Set(inventario.plugins.map((p) => p.nombre));
    const mcp = new Set([...inventario.mcp.claude, ...inventario.mcp.codex, ...inventario.mcp.opencode, MCP_CLAUDE_AI]);
    const skills = new Set(inventario.skills);
    setPerfil((p) =>
      p && {
        ...p,
        plugins: p.plugins && p.plugins.filter((n) => plugins.has(n)),
        mcp: p.mcp && p.mcp.filter((n) => mcp.has(n)),
        skills: Object.fromEntries(Object.entries(p.skills).filter(([n]) => skills.has(n))),
      },
    );
  }, [inventario]);

  const boton = meta.botones.find((b) => b.id === botonId);
  const proveedor: ProviderId = boton?.proveedor ?? 'claude';
  const admiteEsfuerzo = !!proveedorPorId(proveedor)?.admiteEsfuerzo;
  const disponible = (p: ProviderId) => meta.disponibles.find((d) => d.id === p);
  const grupos = useMemo(() => {
    const m = new Map<ProviderId, QuickButton[]>();
    for (const b of meta.botones) m.set(b.proveedor, [...(m.get(b.proveedor) ?? []), b]);
    return [...m.entries()];
  }, [meta.botones]);

  const elegirPlantilla = (id: PlantillaPerfilId | 'personalizado') => {
    setPlantilla(id);
    if (id === 'personalizado' && !perfil) setPerfil(perfilInicial(inventario ?? meta.inventario));
  };

  const rolElegido = proveedor === 'claude' ? roles.find((r) => r.nombre === rol) : undefined;

  // Al elegir un rol se marca su modelo recomendado; se puede cambiar después.
  const elegirRol = (n: string) => {
    setRol(n);
    const modelo = roles.find((r) => r.nombre === n)?.modelo;
    if (modelo && meta.botones.some((b) => b.id === `claude-${modelo}`)) setBotonId(`claude-${modelo}`);
  };

  const crear = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!boton || !validacion?.ok) return;
    setEnviando(true);
    setError(null);
    try {
      const s = await accionesTerminal.crear({
        botonId: boton.id,
        carpeta,
        esfuerzo: admiteEsfuerzo ? esfuerzo : null,
        nombre: nombre.trim() || undefined,
        aceptarAvisos: aceptar || undefined,
        modo,
        taskId,
        rol: rolElegido?.nombre,
        perfil: proveedor === 'powershell' ? undefined : plantilla === 'personalizado' ? (perfil ?? perfilInicial(inventario)) : plantilla,
        cols: 120,
        rows: 30,
      });
      onCreada(s);
    } catch (err) {
      const lista = avisosDeSecretos(err);
      if (lista) setSecretos(lista);
      else setError((err as Error).message);
    } finally {
      setEnviando(false);
    }
  };

  const bloqueada = !boton || !validacion?.ok || !disponible(proveedor)?.disponible || (secretos !== null && !aceptar) || enviando;

  return (
    <dialog ref={dialogo} className="tm-dialog" aria-labelledby="tm-new-title" onClose={onCerrar}>
      <form onSubmit={crear}>
        <header className="tm-dialog-head">
          <h2 id="tm-new-title">Nueva terminal</h2>
          <button type="button" className="tm-icon" aria-label="Cerrar" onClick={onCerrar}><X size={16} /></button>
        </header>

        <label className="tm-field">
          <span>Carpeta del proyecto</span>
          <select value={carpeta} onChange={(e) => setCarpeta(e.target.value)} required>
            <option value="">Elige una carpeta…</option>
            {carpetas.map((c) => (
              <option key={c.ruta} value={c.ruta}>{c.nombre}</option>
            ))}
            {carpeta && !carpetas.some((c) => c.ruta === carpeta) && <option value={carpeta}>{carpeta}</option>}
          </select>
          <small>Carpetas que cuelgan de {meta.raices.join(' o ')}. Si es nueva, créala antes en el Explorador y reabre este diálogo.</small>
        </label>
        {validacion && !validacion.ok && <p className="tm-msg is-err" role="alert">{validacion.errores[0]}</p>}
        {validacion?.ok && validacion.avisos.length > 0 && !secretos && (
          <p className="tm-msg is-warn"><AlertTriangle size={14} aria-hidden /> Hay {validacion.avisos.length} archivo(s) que parecen secretos: te los enseñaré antes de arrancar.</p>
        )}

        <fieldset className="tm-buttons">
          <legend>CLI y modelo</legend>
          {grupos.map(([prov, botones]) => {
            const d = disponible(prov);
            return (
              <div key={prov} className="tm-btn-group">
                <span className="tm-btn-group-name">{meta.proveedores.find((p) => p.id === prov)?.nombre ?? prov}</span>
                {!d?.disponible && <small className="tm-msg is-warn">{d?.mensaje ?? 'No disponible'}</small>}
                <div className="tm-btn-row">
                  {botones.map((b) => (
                    <button key={b.id} type="button" title={b.uso} disabled={!d?.disponible} aria-pressed={b.id === botonId} className="tm-quick" onClick={() => setBotonId(b.id)}>
                      {b.etiqueta}
                      {!b.aptoPrivado && <Lock size={11} aria-label="No apto para código privado" />}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </fieldset>
        {boton && <p className="tm-hint">{boton.uso}</p>}
        {boton && !boton.aptoPrivado && <p className="tm-msg is-warn"><Lock size={13} aria-hidden /> Este modelo gratis puede guardar lo que le mandes: no lo uses con código privado.</p>}

        {admiteEsfuerzo && (
          <fieldset className="tm-profiles">
            <legend>Esfuerzo del modelo</legend>
            <div className="tm-btn-row">
              <button type="button" aria-pressed={esfuerzo === null} className="tm-quick" onClick={() => setEsfuerzo(null)}>Por defecto</button>
              {ESFUERZOS.map((n) => (
                <button key={n.id} type="button" title={n.uso} aria-pressed={esfuerzo === n.id} className="tm-quick" onClick={() => setEsfuerzo(n.id)}>{n.etiqueta}</button>
              ))}
            </div>
            <p className="tm-hint">{ESFUERZOS.find((n) => n.id === esfuerzo)?.uso ?? 'El que tengas configurado en la CLI.'}</p>
          </fieldset>
        )}

        {proveedor === 'claude' && roles.length > 0 && (
          <label className="tm-field">
            <span>Rol (opcional)</span>
            <select value={rol} onChange={(e) => elegirRol(e.target.value)}>
              <option value="">Sin rol</option>
              {roles.map((r) => (
                <option key={r.nombre} value={r.nombre}>{r.nombre}{r.suplente ? ' (suplente)' : ''}</option>
              ))}
            </select>
            {rolElegido && (
              <small>
                {rolElegido.descripcion} {rolElegido.escribe ? '' : 'No puede editar archivos. '}Trabaja en la misma carpeta que las demás: que solo una escriba a la vez.
              </small>
            )}
          </label>
        )}

        {proveedor !== 'powershell' && (
          <fieldset className="tm-profiles">
            <legend>Qué carga (perfil)</legend>
            <div className="tm-btn-row">
              {meta.plantillas.map((p) => (
                <button key={p.id} type="button" title={p.uso} aria-pressed={plantilla === p.id} className="tm-quick" onClick={() => elegirPlantilla(p.id)}>{p.etiqueta}</button>
              ))}
              <button type="button" aria-pressed={plantilla === 'personalizado'} className="tm-quick" onClick={() => elegirPlantilla('personalizado')}>Personalizado</button>
            </div>
            <p className="tm-hint">{plantilla === 'personalizado' ? 'Marca lo que quieres cargar.' : meta.plantillas.find((p) => p.id === plantilla)?.uso}</p>
            {plantilla === 'personalizado' && perfil && <PerfilPersonalizado proveedor={proveedor} inventario={inventario} perfil={perfil} onCambio={setPerfil} />}
          </fieldset>
        )}

        <label className="tm-field">
          <span>Nombre (opcional)</span>
          <input value={nombre} maxLength={60} placeholder={rolElegido?.nombre ?? 'p. ej. Arreglar el login'} onChange={(e) => setNombre(e.target.value)} />
        </label>

        <SelectorTarea etiqueta="Tarea del dashboard (opcional)" tareas={tareas} valor={taskId} onCambio={setTaskId} />

        {secretos && (
          <div className="tm-secrets" role="alert">
            <p><AlertTriangle size={14} aria-hidden /> En la carpeta hay archivos que parecen secretos. La CLI podría leerlos:</p>
            <ul>{secretos.map((s) => <li key={s}><code>{s}</code></li>)}</ul>
            <label className="tm-check"><input type="checkbox" checked={aceptar} onChange={(e) => setAceptar(e.target.checked)} /> Los he revisado: arrancar igualmente</label>
          </div>
        )}
        {error && <p className="tm-msg is-err" role="alert">{error}</p>}

        <footer className="tm-dialog-foot">
          <button type="button" className="tm-btn-ghost" onClick={onCerrar}>Cancelar</button>
          <button type="submit" className="tm-btn" disabled={bloqueada}>{enviando ? 'Arrancando…' : 'Arrancar'}</button>
        </footer>
      </form>
    </dialog>
  );
}
