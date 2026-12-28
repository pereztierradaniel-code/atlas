import type { CSSProperties } from 'react';

/** Pestañas con indicador que se desliza a la elegida. */
export function Pestanas<T extends string>({ opciones, valor, onCambio, etiqueta }: { opciones: [T, string][]; valor: T; onCambio: (v: T) => void; etiqueta: string }) {
  const i = Math.max(0, opciones.findIndex(([id]) => id === valor));
  return (
    <div className="bos-tabs" role="tablist" aria-label={etiqueta} style={{ '--n': opciones.length, '--t': i } as CSSProperties}>
      <i className="bos-tabs-luz" aria-hidden="true" />
      {opciones.map(([id, txt]) => (
        <button key={id} type="button" role="tab" aria-selected={id === valor} className="bos-tab" onClick={() => onCambio(id)}>
          {txt}
        </button>
      ))}
    </div>
  );
}
