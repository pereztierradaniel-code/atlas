// Diálogo «Nueva red»: nombre y forma. La forma sale de una plantilla (las fijas o las que Dani guardó)
// o de escribir las capas a mano («1-2-6-3»). La red nace con huecos vacíos: no arranca ninguna terminal.

import { X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { MAX_CAPAS, MAX_NODOS_RED, leerCapas, type PlantillaRed, type RedTerminales } from '@shared/redes';

interface Props {
  plantillas: readonly PlantillaRed[];
  onCrear: (datos: { nombre?: string; capas?: number[]; plantillaId?: string }) => Promise<RedTerminales>;
  onBorrarPlantilla: (id: string) => Promise<void>;
  onCerrar: () => void;
}

const A_MANO = 'a-mano';

/** Dibujo pequeño de las capas: una columna de puntos por capa. */
function Miniatura({ capas }: { capas: readonly number[] }) {
  return (
    <span className="tm-mini-red" aria-hidden>
      {capas.map((n, i) => (
        <span key={i}>{Array.from({ length: n }, (_, j) => <i key={j} />)}</span>
      ))}
    </span>
  );
}

export function NuevaRed({ plantillas, onCrear, onBorrarPlantilla, onCerrar }: Props) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const [nombre, setNombre] = useState('');
  const [elegida, setElegida] = useState<string>(plantillas[0]?.id ?? A_MANO);
  const [texto, setTexto] = useState('1-2-3');
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    const d = dialogo.current;
    if (d && !d.open) d.showModal();
  }, []);

  const capasAMano = leerCapas(texto);
  const valido = elegida !== A_MANO || capasAMano !== null;

  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    if (!valido || enviando) return;
    setEnviando(true);
    setError(null);
    try {
      await onCrear({ nombre: nombre.trim() || undefined, ...(elegida === A_MANO ? { capas: capasAMano! } : { plantillaId: elegida }) });
      onCerrar();
    } catch (err) {
      setError((err as Error).message);
      setEnviando(false);
    }
  };

  return (
    <dialog ref={dialogo} className="tm-dialog" aria-labelledby="tm-nueva-red-titulo" onClose={onCerrar}>
      <form onSubmit={enviar}>
        <div className="tm-dialog-head">
          <h2 id="tm-nueva-red-titulo">Nueva red de terminales</h2>
          <button type="button" className="tm-icon" aria-label="Cerrar" onClick={onCerrar}><X size={16} /></button>
        </div>

        <label className="tm-field">
          <span>Nombre</span>
          <input value={nombre} maxLength={40} placeholder="Por ejemplo: Equipo de la web" onChange={(e) => setNombre(e.target.value)} />
        </label>

        <fieldset>
          <legend>Forma de la red</legend>
          <div className="tm-formas">
            {plantillas.map((p) => (
              <div key={p.id} className="tm-forma-fila">
                <label className={`tm-forma${elegida === p.id ? ' is-on' : ''}`}>
                  <input type="radio" name="forma" checked={elegida === p.id} onChange={() => setElegida(p.id)} />
                  <Miniatura capas={p.capas} />
                  <span>
                    <strong>{p.nombre}</strong>
                    <small>
                      {p.capas.reduce((a, b) => a + b, 0)} terminales en {p.capas.length} capas{p.fija ? '' : ' · guardada por ti'}
                    </small>
                  </span>
                </label>
                {!p.fija && (
                  <button
                    type="button"
                    className="tm-icon is-danger"
                    aria-label={`Borrar la plantilla ${p.nombre}`}
                    title="Borrar esta plantilla"
                    onClick={() => {
                      if (elegida === p.id) setElegida(plantillas[0]?.id ?? A_MANO);
                      onBorrarPlantilla(p.id).catch((err: Error) => setError(err.message));
                    }}
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
            ))}
            <div className="tm-forma-fila">
              <label className={`tm-forma${elegida === A_MANO ? ' is-on' : ''}`}>
                <input type="radio" name="forma" checked={elegida === A_MANO} onChange={() => setElegida(A_MANO)} />
                <Miniatura capas={capasAMano ?? [1]} />
                <span>
                  <strong>A mano</strong>
                  <small>Escribe cuántas terminales lleva cada capa</small>
                </span>
              </label>
            </div>
          </div>
          {elegida === A_MANO && (
            <label className="tm-field">
              <span>Capas</span>
              <input value={texto} autoFocus inputMode="numeric" aria-invalid={!capasAMano} aria-describedby="tm-capas-ayuda" onChange={(e) => setTexto(e.target.value)} />
              <small id="tm-capas-ayuda" className={capasAMano ? undefined : 'tm-msg is-err'}>
                {capasAMano ? `${capasAMano.reduce((a, b) => a + b, 0)} terminales en ${capasAMano.length} capas.` : `Números separados por guiones, como 1-2-6-3. Máximo ${MAX_NODOS_RED} terminales y ${MAX_CAPAS} capas.`}
              </small>
            </label>
          )}
        </fieldset>

        <p className="tm-hint">La red se crea con huecos vacíos y cada terminal unida a todas las de la capa siguiente. No arranca nada hasta que rellenes un hueco.</p>
        {error && <p className="tm-msg is-err" role="alert">{error}</p>}

        <div className="tm-dialog-foot">
          <button type="button" className="tm-btn-ghost" onClick={onCerrar}>Cancelar</button>
          <button type="submit" className="tm-btn" disabled={!valido || enviando}>Crear red</button>
        </div>
      </form>
    </dialog>
  );
}
