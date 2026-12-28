// Terminal real (xterm.js) de una sesión. La salida llega por el SSE compartido del panel (canalSalidas.ts,
// con número de secuencia: al reconectar no se pierden ni se repiten trozos); las teclas se agrupan ~10 ms y van
// por POST en fila;
// el tamaño se ajusta al hueco y se manda al servidor (con espera para no enviar cada píxel).

import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { useEffect, useRef } from 'react';
import { crearAgrupador } from './interfaz';
import type { CanalSalidas } from './canalSalidas';
import type { Tema } from './temas';
import { accionesTerminal } from './useTerminales';

interface Props {
  sesionId: string;
  viva: boolean;
  /** SSE compartido con la salida de todas las terminales del panel. */
  canal: CanalSalidas;
  tema: Tema;
  /** La terminal seleccionada recibe el foco del teclado. */
  enfocada: boolean;
  onFoco: () => void;
  onError: (msg: string) => void;
}

const ESPERA_MEDIDAS_MS = 150;
/** Mínimos que acepta el servidor (POST /medidas). */
const MIN_COLS = 20;
const MIN_FILAS = 3;

export function TerminalVista({ sesionId, viva, canal, tema, enfocada, onFoco, onError }: Props) {
  const caja = useRef<HTMLDivElement>(null);
  const term = useRef<Terminal | null>(null);
  const vivaRef = useRef(viva);
  vivaRef.current = viva;
  const errorRef = useRef(onError);
  errorRef.current = onError;
  const focoRef = useRef(onFoco);
  focoRef.current = onFoco;
  /** Vuelve a mandar el tamaño (al reanudar, el proceso nuevo arranca con el tamaño guardado). */
  const reenviarMedidas = useRef<() => void>(() => undefined);

  useEffect(() => {
    const el = caja.current;
    if (!el) return;
    const t = new Terminal({
      fontFamily: "'JetBrains Mono', 'Cascadia Code', Consolas, monospace",
      fontSize: 13,
      lineHeight: 1.15,
      cursorBlink: true,
      scrollback: 5000,
      allowProposedApi: false,
      theme: tema.xterm,
    });
    const fit = new FitAddon();
    t.loadAddon(fit);
    t.open(el);
    term.current = t;

    // Copiar con Ctrl+C si hay texto marcado (si no, Ctrl+C llega a la CLI); Ctrl+V lo pega el navegador.
    t.attachCustomKeyEventHandler((e) => {
      if (e.type !== 'keydown' || !e.ctrlKey || e.altKey) return true;
      const k = e.key.toLowerCase();
      if (k === 'c' && t.hasSelection()) {
        void navigator.clipboard?.writeText(t.getSelection()).catch(() => undefined);
        t.clearSelection();
        return false;
      }
      if (k === 'v') return false;
      return true;
    });

    // Los envíos van en fila: si salieran a la vez, el servidor podría recibir un trozo antes que el anterior.
    let fila: Promise<unknown> = Promise.resolve();
    const agrupador = crearAgrupador((datos) => {
      fila = fila.then(() => accionesTerminal.entrada(sesionId, datos)).catch((e: Error) => errorRef.current(e.message));
    });
    const offDatos = t.onData((d) => {
      if (vivaRef.current) agrupador.poner(d);
    });
    const offFoco = t.textarea ? (() => {
      const f = () => focoRef.current();
      t.textarea!.addEventListener('focus', f);
      return () => t.textarea?.removeEventListener('focus', f);
    })() : () => undefined;

    // Tamaño: se ajusta al hueco y se avisa al servidor solo si cambia, con una pequeña espera.
    let enviado = '';
    let espera: ReturnType<typeof setTimeout> | undefined;
    const ajustar = () => {
      // Oculta (pestaña de atrás) o sin tamaño: se conserva el tamaño anterior.
      if (el.clientHeight === 0 || el.clientWidth === 0) return;
      try {
        fit.fit();
      } catch {
        return; // aún sin tamaño (panel plegado o recién montado)
      }
      const clave = `${t.cols}x${t.rows}`;
      clearTimeout(espera); // si vuelve al tamaño ya enviado, no se manda el intermedio
      // Al pty se le mandan solo las filas que se ven: si se le dieran más, la caja de escritura de la CLI
      // (que va abajo del todo) quedaría fuera de la vista. Por debajo del mínimo del servidor no se manda.
      if (clave === enviado || !vivaRef.current || t.cols < MIN_COLS || t.rows < MIN_FILAS) return;
      espera = setTimeout(() => {
        enviado = clave;
        accionesTerminal.medidas(sesionId, t.cols, t.rows).catch(() => undefined);
      }, ESPERA_MEDIDAS_MS);
    };
    reenviarMedidas.current = () => {
      enviado = '';
      ajustar();
    };
    let marco = 0;
    const obs = new ResizeObserver(() => {
      cancelAnimationFrame(marco);
      marco = requestAnimationFrame(ajustar);
    });
    obs.observe(el);

    // Salida en vivo por el canal compartido del panel.
    let finEscrito = false;
    const avisarFin = () => {
      if (finEscrito) return;
      finEscrito = true;
      t.write('\r\n\x1b[2m— El proceso ha terminado —\x1b[0m\r\n');
    };
    const offSalida = canal.suscribir(sesionId, {
      salida: (d) => t.write(d),
      reinicio: () => {
        t.reset();
        finEscrito = false;
      },
      listo: (vivaAhora) => {
        if (!vivaAhora) avisarFin();
      },
      fin: avisarFin,
      reanudada: () => {
        finEscrito = false;
        t.write('\r\n\x1b[2m— Reanudada —\x1b[0m\r\n');
      },
    });

    return () => {
      agrupador.vaciar();
      offSalida();
      obs.disconnect();
      cancelAnimationFrame(marco);
      clearTimeout(espera);
      offDatos.dispose();
      offFoco();
      t.dispose();
      term.current = null;
    };
    // El tema se cambia aparte sin rehacer la terminal.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sesionId]);

  useEffect(() => {
    if (term.current) term.current.options.theme = tema.xterm;
  }, [tema]);

  useEffect(() => {
    if (viva) reenviarMedidas.current();
  }, [viva]);

  useEffect(() => {
    // No roba el foco a un campo (p. ej. al renombrar la terminal desde su cabecera).
    const activo = document.activeElement;
    if (enfocada && !(activo instanceof HTMLInputElement || activo instanceof HTMLSelectElement)) term.current?.focus();
  }, [enfocada]);

  return <div ref={caja} className="tm-xterm" onMouseDown={onFoco} />;
}
