// Modo edición del Inicio (solo PC). Trabaja sobre una COPIA local de las ventanas y solo guarda al
// pulsar «Guardar». Ratón/táctil con Pointer Events: arrastrar la ventana la mueve y el asa de la
// esquina la redimensiona, encajando en la rejilla. Teclado (con la ventana enfocada): flechas
// mueven, Mayús+flechas redimensionan. Un cambio que solaparía otra ventana no se acepta.
// Escape durante un arrastre lo cancela y devuelve la ventana a donde estaba.

import { memo, useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { GripVertical, Plus, Settings2, X } from 'lucide-react';
import { findOverlap, GRID_COLUMNS, MAX_ITEMS, type HomeLayout, type LayoutItem, type WidgetType } from '@shared/logic/layouts';
import { addItem, isArrowKey, moveByKey, moveItem, newItemId, pxToCells, resizeByKey, resizeItem, type Size } from '@shared/logic/layoutEdit';
import { useLayoutMutations } from '../../lib/data';
import { Button } from '../../components/ui';
import { useToast } from '../../components/Toast';
import { WIDGETS, Widget } from '../../components/widgets/registry';
import { cellStyle, editGridVars, ROW_HEIGHT, rowsPx } from './LayoutView';
import { AddDialog, ConfigDialog } from './WidgetDialogs';

interface Drag {
  id: string;
  mode: 'move' | 'resize';
  startX: number;
  startY: number;
  base: LayoutItem[];
  orig: LayoutItem;
  /** Medidas de la rejilla tomadas al empezar (no se recalculan en cada pointermove). */
  colW: number;
  colGap: number;
  rowGap: number;
}

/**
 * Contenido de la ventana (inerte) memorizado: al arrastrar solo cambian x/y/w/h, así que no se vuelve
 * a pintar la vista de cada ventana en cada pointermove; solo si cambian su tipo o su configuración.
 */
const EditPreview = memo(
  function EditPreview({ item }: { item: LayoutItem }) {
    return <Widget item={item} />;
  },
  (a, b) => a.item.type === b.item.type && (a.item.config === b.item.config || JSON.stringify(a.item.config) === JSON.stringify(b.item.config)),
);

const labelOf = (it: LayoutItem) => WIDGETS[it.type]?.label ?? it.type;
const minOf = (it: LayoutItem): Size => WIDGETS[it.type]?.minSize ?? { w: 1, h: 1 };
const describe = (it: LayoutItem) => `${labelOf(it)}: columna ${it.x + 1}, fila ${it.y + 1}, ${it.w} de ancho por ${it.h} de alto`;

export function LayoutEditor({ layout, onDone }: { layout: HomeLayout; onDone: () => void }) {
  const { update } = useLayoutMutations();
  const toast = useToast();
  const [items, setItems] = useState<LayoutItem[]>(() => layout.items.map((it) => ({ ...it, config: { ...it.config } })));
  const [announce, setAnnounce] = useState('');
  const [dragging, setDragging] = useState<string | null>(null);
  const [configId, setConfigId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [focusId, setFocusId] = useState<string | null>(null);
  const grid = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const hintId = useId();

  const dirty = JSON.stringify(items) !== JSON.stringify(layout.items);
  const bottom = items.reduce((m, it) => Math.max(m, it.y + it.h), 0);

  // Lleva el foco a una ventana recién añadida (y la muestra).
  useEffect(() => {
    if (!focusId) return;
    const el = grid.current?.querySelector<HTMLElement>(`[data-item-id="${CSS.escape(focusId)}"]`);
    el?.focus();
    el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    setFocusId(null);
  }, [focusId]);

  const metrics = () => {
    const el = grid.current!;
    const cs = getComputedStyle(el);
    const colGap = parseFloat(cs.columnGap) || 0;
    const rowGap = parseFloat(cs.rowGap) || 0;
    return { colW: (el.clientWidth - colGap * (GRID_COLUMNS - 1)) / GRID_COLUMNS, colGap, rowGap };
  };

  const startDrag = (e: PointerEvent<HTMLElement>, it: LayoutItem, mode: Drag['mode']) => {
    if (e.button !== 0) return;
    if (mode === 'move' && (e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: it.id, mode, startX: e.clientX, startY: e.clientY, base: items, orig: it, ...metrics() };
    setDragging(it.id);
  };

  const onDragMove = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d) return;
    const { colW, colGap, rowGap } = d;
    const dx = pxToCells(e.clientX - d.startX, colW, colGap);
    const dy = pxToCells(e.clientY - d.startY, ROW_HEIGHT, rowGap);
    // Siempre se calcula desde el estado del inicio del arrastre: si la nueva casilla solapa, se queda en la última válida.
    const next = d.mode === 'move' ? moveItem(d.base, d.id, d.orig.x + dx, d.orig.y + dy) : resizeItem(d.base, d.id, d.orig.w + dx, d.orig.h + dy, minOf(d.orig));
    if (next) setItems(next);
  };

  const endDrag = () => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    setDragging(null);
    const it = items.find((x) => x.id === d.id);
    if (it) setAnnounce(describe(it));
  };

  // Escape cancela el arrastre en curso y restaura la posición (y el tamaño) del principio.
  useEffect(() => {
    if (!dragging) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      const d = drag.current;
      if (e.key !== 'Escape' || !d) return;
      e.preventDefault();
      e.stopPropagation();
      drag.current = null;
      setDragging(null);
      setItems(d.base);
      setAnnounce(`Cancelado. ${describe(d.orig)}`);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [dragging]);

  const onKeyDown = (e: KeyboardEvent<HTMLElement>, it: LayoutItem) => {
    if (e.target !== e.currentTarget || !isArrowKey(e.key)) return;
    e.preventDefault();
    const next = e.shiftKey ? resizeByKey(items, it.id, e.key, minOf(it)) : moveByKey(items, it.id, e.key);
    if (!next) {
      setAnnounce(e.shiftKey ? 'No se puede cambiar el tamaño en esa dirección' : 'No se puede mover más en esa dirección');
      return;
    }
    setItems(next);
    const moved = next.find((x) => x.id === it.id);
    if (moved) setAnnounce(describe(moved));
  };

  const remove = (it: LayoutItem) => {
    setItems((cur) => cur.filter((x) => x.id !== it.id));
    setAnnounce(`${labelOf(it)} quitada`);
  };

  const add = (type: WidgetType) => {
    const id = newItemId(items, type);
    const next = addItem(items, type, WIDGETS[type].defaultSize, id);
    if (!next) {
      toast.show(`Como mucho ${MAX_ITEMS} ventanas por diseño`, 'error');
      return;
    }
    setItems(next);
    setAdding(false);
    setFocusId(id);
    const added = next.find((x) => x.id === id);
    if (added) setAnnounce(`Añadida ${describe(added)}`);
  };

  const save = () => {
    if (findOverlap(items)) {
      toast.show('Hay ventanas que se solapan; muévelas antes de guardar', 'error');
      return;
    }
    update.mutate(
      { id: layout.id, data: { items } },
      {
        onSuccess: () => {
          toast.show(`Diseño «${layout.name}» guardado`, 'success');
          onDone();
        },
      },
    );
  };

  const cancel = () => {
    if (dirty && !window.confirm('¿Descartar los cambios sin guardar?')) return;
    onDone();
  };

  const configItem = items.find((x) => x.id === configId) ?? null;

  return (
    <>
      <div className="layout-bar layout-bar-editing" role="toolbar" aria-label={`Editando el diseño ${layout.name}`}>
        <div className="stack" style={{ gap: 2 }}>
          <strong className="small">Editando «{layout.name}»</strong>
          <span id={hintId} className="xsmall muted">
            Arrastra una ventana para moverla y su esquina para cambiar el tamaño. Con el teclado: Tab hasta la ventana, flechas para mover y Mayús + flechas para el tamaño.
          </span>
        </div>
        <div className="row-wrap">
          <span className="xsmall faint num">
            {items.length}/{MAX_ITEMS} ventanas
          </span>
          <Button size="sm" onClick={() => setAdding(true)} disabled={items.length >= MAX_ITEMS}>
            <Plus size={14} aria-hidden /> Añadir
          </Button>
          <Button size="sm" variant="ghost" onClick={cancel} disabled={update.isPending}>
            Cancelar
          </Button>
          <Button size="sm" variant="primary" onClick={save} loading={update.isPending} disabled={!dirty}>
            Guardar
          </Button>
        </div>
      </div>

      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {announce}
      </p>

      {items.length === 0 && <p className="muted small">El diseño está vacío. Pulsa «Añadir» para poner la primera ventana.</p>}

      <div className="layout-grid" data-editing="true" ref={grid} style={{ ...editGridVars, minHeight: rowsPx(bottom + 4) }}>
        {items.map((it) => (
          <div
            key={it.id}
            data-item-id={it.id}
            className="layout-cell layout-edit-cell"
            data-dragging={dragging === it.id ? 'true' : undefined}
            style={cellStyle(it)}
            tabIndex={0}
            role="group"
            aria-roledescription="ventana editable"
            aria-label={describe(it)}
            aria-describedby={hintId}
            onKeyDown={(e) => onKeyDown(e, it)}
          >
            <div className="layout-edit-content" inert>
              <EditPreview item={it} />
            </div>
            <div
              className="layout-edit-overlay"
              onPointerDown={(e) => startDrag(e, it, 'move')}
              onPointerMove={onDragMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              onLostPointerCapture={endDrag}
            >
              <div className="layout-edit-head">
                <span className="layout-edit-title">
                  <GripVertical size={14} aria-hidden /> {labelOf(it)} <span className="num faint">{it.w}×{it.h}</span>
                </span>
                <span className="row" style={{ gap: 4 }}>
                  <Button size="sm" variant="ghost" icon aria-label={`Configurar ${labelOf(it)}`} onClick={() => setConfigId(it.id)}>
                    <Settings2 size={15} aria-hidden />
                  </Button>
                  <Button size="sm" variant="ghost" icon aria-label={`Quitar ${labelOf(it)}`} onClick={() => remove(it)}>
                    <X size={15} aria-hidden />
                  </Button>
                </span>
              </div>
              <span
                className="layout-resize"
                aria-hidden
                title="Arrastra para cambiar el tamaño"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  startDrag(e, it, 'resize');
                }}
                onPointerMove={onDragMove}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
                onLostPointerCapture={endDrag}
              />
            </div>
          </div>
        ))}
      </div>

      {configItem && (
        // key: cada ventana abre el diálogo con su propio borrador (no hereda el de la anterior).
        <ConfigDialog
          key={configItem.id}
          item={configItem}
          onClose={() => {
            setConfigId(null);
            setFocusId(configItem.id);
          }}
          onSave={(type, config) => {
            setItems((cur) => cur.map((x) => (x.id === configItem.id ? { ...x, type, config } : x)));
            setAnnounce(`${WIDGETS[type].label} configurada`);
            setConfigId(null);
            setFocusId(configItem.id);
          }}
        />
      )}
      <AddDialog open={adding} count={items.length} onAdd={add} onClose={() => setAdding(false)} />
    </>
  );
}
