import { Mic, Send, Volume2, VolumeX } from 'lucide-react';
import { useState } from 'react';

export interface IslandProps {
  listening: boolean;
  speaking: boolean;
  muted?: boolean;
  onMic: () => void;
  onMute?: () => void;
  onSubmit: (text: string) => void;
}

/** Isla de órdenes en píldora: micro en anillo (se rellena al escuchar), campo, atajo, silenciar y enviar. */
export function Island({ listening, speaking, muted = false, onMic, onMute, onSubmit }: IslandProps) {
  const [text, setText] = useState('');
  const send = () => {
    const t = text.trim();
    if (!t) return;
    onSubmit(t);
    setText('');
  };
  return (
    <div className="at-island">
      <button
        type="button"
        className={`at-mic${listening ? ' listening' : speaking ? ' speaking' : ''}`}
        aria-label={listening ? 'Terminar de hablar' : 'Hablar con Atlas'}
        aria-pressed={listening}
        title="Hablar (Ctrl+Espacio)"
        onClick={onMic}
      >
        <Mic aria-hidden="true" />
      </button>
      {/* textarea: un prompt pegado conserva sus saltos de línea. Enter envía; Mayús+Enter, nueva línea. */}
      <textarea
        className="at-island-text"
        rows={1}
        maxLength={20000}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            send();
          }
        }}
        placeholder="Habla o escribe a Atlas…"
        aria-label="Mensaje para Atlas"
      />
      <span className="at-kbd" aria-hidden="true">
        CTRL + ESPACIO
      </span>
      {onMute && (
        <button
          type="button"
          className={`at-ib${muted ? ' on' : ''}`}
          aria-label={muted ? 'Activar la voz de Atlas' : 'Silenciar la voz de Atlas'}
          aria-pressed={muted}
          title={muted ? 'Atlas no lee las respuestas' : 'Atlas lee en voz alta si le hablas (Esc lo calla)'}
          onClick={onMute}
        >
          {muted ? <VolumeX aria-hidden="true" /> : <Volume2 aria-hidden="true" />}
        </button>
      )}
      <button type="button" className="at-ib" aria-label="Enviar" title="Enviar" onClick={send}>
        <Send aria-hidden="true" />
      </button>
    </div>
  );
}
