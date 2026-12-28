// Chat de Claude del piso (columna derecha). Mismo funcionamiento que el de Atlas: mensajes, líneas de
// herramienta, tarjetas Permitir/Denegar, detener y nueva conversación. Aquí el que responde es el coordinador.
// - Enviar = chat en modo ligero, solo para preguntar (hasta 4000 caracteres).
// - «Encargar al equipo» = el mensaje se convierte en una tarea del bus: el coordinador planifica y lanza
//   subagentes reales (hasta 20 000 caracteres). Si el piso está ocupado, queda en cola.
// - Permisos del piso: Preguntar, Medio o Todo; se cambia en cualquier momento (lo bloqueado sigue bloqueado).

import Markdown from 'react-markdown';
import { Play, RotateCcw, Send, Square, Users } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { AtlasChatState } from '@shared/atlas';
import type { FloorMode, NivelPermiso, OfficeFloorState } from '@shared/oficina';
import { MAX_CHAT, MAX_ENCARGO } from './interfaz';

export interface ChatPisoProps {
  piso: string;
  chat: AtlasChatState | null;
  mode: FloorMode | null;
  /** Si no se puede escribir, por qué (se ve en la caja de texto). */
  bloqueo: string | null;
  error: string | null;
  /** Cuánto pregunta el piso. */
  nivel?: NivelPermiso;
  /** Última tarea a medias, si la hay. */
  reanudable?: OfficeFloorState['reanudable'];
  onSend: (text: string) => Promise<boolean>;
  onEncargar?: (text: string) => Promise<boolean>;
  onNivel?: (nivel: NivelPermiso) => void;
  onReanudar?: (tareaId: string) => void;
  onAnswer: (id: string, allow: boolean) => void;
  onStop: () => void;
  onReset: () => void;
}

const NOMBRE_MODO: Record<FloorMode, string> = { ligero: 'Modo ligero', completo: 'Sesión completa', coordinador: 'Equipo trabajando' };

const AYUDA_NIVEL: Record<NivelPermiso, string> = {
  preguntar: 'Pasan solos leer, buscar en la web y las skills. Lo demás lo pregunta.',
  medio: 'Además crea y edita en la carpeta del piso y en el cerebro, y consulta. Pregunta por otros comandos, fuera de ahí y envíos.',
  todo: 'No pregunta (lo bloqueado sigue bloqueado). El tope de tokens sí se pregunta.',
};

export function ChatPiso({ piso, chat, mode, bloqueo, error, nivel = 'preguntar', reanudable, onSend, onEncargar, onNivel, onReanudar, onAnswer, onStop, onReset }: ChatPisoProps) {
  const [texto, setTexto] = useState('');
  const [enviando, setEnviando] = useState(false);
  const caja = useRef<HTMLDivElement>(null);
  const mensajes = chat?.messages ?? [];
  const pendientes = chat?.pending ?? [];
  const ocupado = chat?.status === 'thinking' || chat?.status === 'waiting';
  const ultimo = mensajes.at(-1)?.id;
  const t = texto.trim();
  const largoChat = t.length > MAX_CHAT;

  // Siempre se ve lo último.
  useEffect(() => {
    const el = caja.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [ultimo, pendientes.length, piso]);

  const mandar = async (fn: (text: string) => Promise<boolean>) => {
    setEnviando(true);
    const ok = await fn(t);
    setEnviando(false);
    if (ok) setTexto('');
  };

  const enviar = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!t || bloqueo || ocupado || enviando || largoChat) return;
    await mandar(onSend);
  };

  const encargar = async () => {
    if (!onEncargar || !t || bloqueo || enviando || t.length > MAX_ENCARGO) return;
    await mandar(onEncargar);
  };

  const fallo = error ?? chat?.error ?? null;

  return (
    <section className="of-chat" aria-label={`Chat del ${piso}`}>
      <header className="of-chat-cab">
        <span>
          Chat <b>Coordinador</b>
        </span>
        {mode && <span className={`of-chat-modo ${mode}`}>{NOMBRE_MODO[mode]}</span>}
        <span className="of-chat-botones">
          {onNivel && !bloqueo && (
            <select
              className={`of-chat-nivel ${nivel}`}
              value={nivel}
              onChange={(e) => onNivel(e.target.value as NivelPermiso)}
              aria-label="Permisos de este piso"
              title={AYUDA_NIVEL[nivel]}
            >
              <option value="preguntar">Preguntar</option>
              <option value="medio">Medio</option>
              <option value="todo">Todo</option>
            </select>
          )}
          {ocupado && (
            <button type="button" onClick={onStop} aria-label="Detener al coordinador" title="Detener">
              <Square size="1em" />
            </button>
          )}
          {!ocupado && !bloqueo && mensajes.length > 0 && (
            <button type="button" onClick={onReset} aria-label="Nueva conversación" title="Nueva conversación">
              <RotateCcw size="1em" />
            </button>
          )}
        </span>
      </header>

      <div className="of-chat-msgs" ref={caja} aria-live="polite">
        {mensajes.length === 0 && (
          <p className="of-chat-vacio">{onEncargar ? 'Pregunta lo que quieras al coordinador. Para poner al equipo a trabajar con subagentes, escribe el encargo y pulsa «Encargar al equipo».' : 'Pregunta lo que quieras al coordinador.'}</p>
        )}
        {mensajes.slice(-40).map((m) => (
          <div key={m.id} className={`of-msg ${m.from === 'user' ? 'yo' : m.from === 'tool' ? 'herramienta' : 'claude'}`}>
            {m.from === 'user' || m.from === 'tool' ? m.text : <Markdown>{m.text}</Markdown>}
          </div>
        ))}
        {pendientes.map((p) => (
          <div key={p.id} className="of-permiso" role="alertdialog" aria-label="El coordinador pide permiso">
            <span className="of-permiso-titulo">Pide permiso · {p.tool}</span>
            {/* El resumen lo escribe el servidor (describeTool): qué hará, en lenguaje sencillo. */}
            <span className="of-permiso-resumen">{p.summary}</span>
            <span className="of-permiso-botones">
              <button type="button" className="ok" onClick={() => onAnswer(p.id, true)}>
                Permitir
              </button>
              <button type="button" onClick={() => onAnswer(p.id, false)}>
                Denegar
              </button>
            </span>
          </div>
        ))}
        {chat?.status === 'thinking' && <div className="of-msg pensando">Pensando…</div>}
        {fallo && (
          <div className="of-msg error" role="alert">
            {fallo}
          </div>
        )}
      </div>

      {reanudable && onReanudar && !bloqueo && (
        <div className="of-reanudar">
          <span>Quedó a medias: «{reanudable.instruccion}»</span>
          <button type="button" onClick={() => onReanudar(reanudable.id)} title="Sigue la tarea reutilizando los agentes que ya terminaron">
            <Play size="1em" /> Reanudar
          </button>
        </div>
      )}

      <form className="of-chat-form" onSubmit={enviar}>
        <textarea
          value={texto}
          maxLength={MAX_ENCARGO}
          rows={2}
          disabled={!!bloqueo}
          placeholder={bloqueo ?? (ocupado ? 'El coordinador está trabajando… (puedes encargar otra tarea: queda en cola)' : onEncargar ? 'Pregunta al coordinador o escribe un encargo…' : 'Pregunta al coordinador…')}
          aria-label="Mensaje para el coordinador"
          aria-describedby={largoChat ? 'of-chat-largo' : undefined}
          onChange={(e) => setTexto(e.target.value)}
          onKeyDown={(e) => {
            // Intro envía; Mayús+Intro hace un salto de línea.
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) void enviar(e);
          }}
        />
        <button type="submit" aria-label="Enviar" title="Enviar (solo preguntar)" disabled={!!bloqueo || ocupado || enviando || !t || largoChat}>
          <Send size="1.1em" />
        </button>
        {onEncargar && (
          <button
            type="button"
            className="of-chat-encargar"
            onClick={() => void encargar()}
            disabled={!!bloqueo || enviando || !t}
            title="Convierte el mensaje en una tarea: el coordinador planifica y lanza a su equipo de subagentes"
          >
            <Users size="1em" /> <span>Encargar al equipo</span>
          </button>
        )}
        {(largoChat || t.length > MAX_ENCARGO * 0.9) && (
          <small id={'of-chat-largo'} className="of-chat-largo">
            {t.length.toLocaleString('es-ES')} / {MAX_ENCARGO.toLocaleString('es-ES')} caracteres{largoChat ? ' · demasiado largo para el chat: usa «Encargar al equipo»' : ''}
          </small>
        )}
      </form>
    </section>
  );
}
