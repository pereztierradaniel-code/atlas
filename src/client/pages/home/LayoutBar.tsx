// Barra encima del Inicio: selector del diseño activo, menú de diseños (nuevo, duplicar, renombrar,
// borrar, restablecer Clásico) y botón «Personalizar» (solo en el PC).

import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { ChevronDown, Copy, LayoutGrid, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { CLASSIC_ID, copyName, MAX_LAYOUTS, templateItems, type HomeLayout, type WidgetType } from '@shared/logic/layouts';
import { useLayoutMutations, type LayoutsState } from '../../lib/data';
import { Button, Field, Modal, Segmented, SelectField } from '../../components/ui';
import { useToast } from '../../components/Toast';
import { WIDGETS, widgetCatalog } from '../../components/widgets/registry';

type DialogKind = 'new' | 'duplicate' | 'rename' | 'delete' | 'reset';

export function LayoutBar({ state, active, canEdit, onEdit }: { state: LayoutsState; active: HomeLayout; canEdit: boolean; onEdit: () => void }) {
  const m = useLayoutMutations();
  const [dialog, setDialog] = useState<DialogKind | null>(null);
  const selectId = useId();
  const isClassic = active.id === CLASSIC_ID;
  const full = state.layouts.length >= MAX_LAYOUTS;

  return (
    <div className="layout-bar">
      <div className="row" style={{ gap: 'var(--sp-2)' }}>
        <label htmlFor={selectId} className="small muted">
          Diseño
        </label>
        <select id={selectId} className="select layout-select" value={state.activeId} disabled={m.activate.isPending} onChange={(e) => m.activate.mutate(e.target.value)}>
          {state.layouts.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
        <LayoutMenu
          items={[
            { key: 'new', label: 'Nuevo diseño', icon: <Plus size={14} aria-hidden />, disabled: full },
            { key: 'duplicate', label: 'Duplicar', icon: <Copy size={14} aria-hidden />, disabled: full },
            { key: 'rename', label: 'Renombrar', icon: <Pencil size={14} aria-hidden /> },
            { key: 'delete', label: 'Borrar', icon: <Trash2 size={14} aria-hidden />, hidden: isClassic },
            { key: 'reset', label: 'Restablecer Clásico', icon: <RotateCcw size={14} aria-hidden /> },
          ]}
          onPick={setDialog}
        />
      </div>
      {canEdit && (
        <Button size="sm" variant="primary" onClick={onEdit}>
          <LayoutGrid size={14} aria-hidden /> Personalizar
        </Button>
      )}
      <LayoutDialog kind={dialog} active={active} names={state.layouts.map((l) => l.name)} onClose={() => setDialog(null)} />
    </div>
  );
}

interface MenuItem {
  key: DialogKind;
  label: string;
  icon: ReactNode;
  disabled?: boolean;
  hidden?: boolean;
}

/**
 * Menú desplegable sencillo: Escape, clic fuera o Tab fuera del menú lo cierran; flechas recorren las opciones.
 * Al cerrarlo con Escape o al elegir una opción, el foco vuelve al botón «Diseños».
 */
function LayoutMenu({ items, onPick }: { items: MenuItem[]; onPick: (k: DialogKind) => void }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const visible = items.filter((i) => !i.hidden);

  useEffect(() => {
    if (!open) return;
    const first = wrap.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)');
    first?.focus();
    const onDown = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && open) {
      setOpen(false);
      button.current?.focus();
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const nodes = [...(wrap.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? [])];
    const i = nodes.indexOf(document.activeElement as HTMLButtonElement);
    nodes[(i + (e.key === 'ArrowDown' ? 1 : -1) + nodes.length) % nodes.length]?.focus();
  };

  return (
    <div
      className="layout-menu"
      ref={wrap}
      onKeyDown={onKeyDown}
      // Tab (o Mayús+Tab) fuera del menú lo cierra.
      onBlur={(e) => {
        if (open && !wrap.current?.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <button
        ref={button}
        type="button"
        className="btn"
        data-variant="ghost"
        data-size="sm"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((o) => !o)}
      >
        Diseños <ChevronDown size={14} aria-hidden />
      </button>
      {open && (
        <div className="layout-menu-list" role="menu" id={menuId} aria-label="Opciones de diseño">
          {visible.map((i) => (
            <button
              key={i.key}
              type="button"
              role="menuitem"
              className="layout-menu-item"
              disabled={i.disabled}
              data-danger={i.key === 'delete' ? 'true' : undefined}
              onClick={() => {
                setOpen(false);
                // El foco vuelve al botón antes de abrir el diálogo: al cerrarlo, el navegador lo devuelve ahí.
                button.current?.focus();
                onPick(i.key);
              }}
            >
              {i.icon} {i.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const TEMPLATE_OPTIONS = [
  { key: '1', label: '1 ventana' },
  { key: '2', label: '2' },
  { key: '3', label: '3' },
  { key: '4', label: '4' },
] as const;

function LayoutDialog({ kind, active, names, onClose }: { kind: DialogKind | null; active: HomeLayout; names: string[]; onClose: () => void }) {
  const m = useLayoutMutations();
  const toast = useToast();
  const [name, setName] = useState('');
  const [template, setTemplate] = useState<'1' | '2' | '3' | '4'>('4');
  const [type, setType] = useState<WidgetType>('project-progress');
  const form = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (kind === 'new') setName('');
    if (kind === 'duplicate') setName(copyName(active.name, names));
    if (kind === 'rename') setName(active.name);
    // El <dialog> enfoca primero el botón de cerrar; el foco va al nombre para escribir directamente.
    const t = window.setTimeout(() => form.current?.querySelector<HTMLInputElement>('input')?.select(), 0);
    return () => window.clearTimeout(t);
    // Solo al abrir el diálogo (o cambiar de diseño): `names` cambia de identidad en cada render.
  }, [kind, active.name]); // eslint-disable-line react-hooks/exhaustive-deps

  const pending = m.create.isPending || m.duplicate.isPending || m.update.isPending || m.remove.isPending || m.resetClassic.isPending;
  const trimmed = name.trim();
  const nameError = trimmed.length > 60 ? 'Como mucho 60 caracteres' : undefined;

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (!kind) return;
    const done = (msg: string) => {
      toast.show(msg, 'success');
      onClose();
    };
    // Al crear o duplicar, el diálogo se cierra en cuanto existe el diseño; activarlo va aparte (si falla, avisa el toast de error).
    const created = (l: HomeLayout) => {
      done(`Diseño «${l.name}» creado`);
      m.activate.mutate(l.id);
    };
    if (kind === 'new')
      m.create.mutate(
        { name: trimmed, items: templateItems(Number(template) as 1 | 2 | 3 | 4, type) },
        { onSuccess: created },
      );
    if (kind === 'duplicate') m.duplicate.mutate({ id: active.id, name: trimmed || undefined }, { onSuccess: created });
    if (kind === 'rename') m.update.mutate({ id: active.id, data: { name: trimmed } }, { onSuccess: () => done('Diseño renombrado') });
    if (kind === 'delete') m.remove.mutate(active.id, { onSuccess: () => done(`Diseño «${active.name}» borrado`) });
    if (kind === 'reset')
      m.resetClassic.mutate(undefined, {
        onSuccess: () => {
          done('«Clásico» restablecido');
          m.activate.mutate(CLASSIC_ID);
        },
      });
  };

  const needsName = kind === 'new' || kind === 'duplicate' || kind === 'rename';
  const title = { new: 'Nuevo diseño', duplicate: 'Duplicar diseño', rename: 'Renombrar diseño', delete: 'Borrar diseño', reset: 'Restablecer «Clásico»' }[kind ?? 'new'];
  const confirmLabel = { new: 'Crear', duplicate: 'Duplicar', rename: 'Guardar', delete: 'Borrar', reset: 'Restablecer' }[kind ?? 'new'];

  return (
    <Modal
      open={kind !== null}
      onClose={onClose}
      title={title}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            variant={kind === 'delete' || kind === 'reset' ? 'danger' : 'primary'}
            loading={pending}
            disabled={Boolean(nameError) || ((kind === 'new' || kind === 'rename') && !trimmed)}
            onClick={() => submit()}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      {needsName ? (
        <form className="stack" onSubmit={submit} ref={form}>
          <Field label="Nombre" value={name} maxLength={80} required={kind !== 'duplicate'} error={nameError} onChange={(e) => setName(e.target.value)} />
          {kind === 'new' && (
            <>
              <div className="field">
                <span className="small">Plantilla</span>
                <Segmented label="Número de ventanas" options={[...TEMPLATE_OPTIONS]} value={template} onChange={setTemplate} />
                <TemplatePreview n={Number(template) as 1 | 2 | 3 | 4} />
              </div>
              <SelectField label="Vista de las ventanas" hint="Después puedes cambiar cada una con ⚙ en «Personalizar»." value={type} onChange={(e) => setType(e.target.value as WidgetType)}>
                {widgetCatalog().map((g) => (
                  <optgroup key={g.section} label={g.section}>
                    {g.types.map((t) => (
                      <option key={t} value={t}>
                        {WIDGETS[t].label}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </SelectField>
            </>
          )}
          <button type="submit" hidden />
        </form>
      ) : kind === 'delete' ? (
        <p>¿Borrar el diseño «{active.name}»? No se puede deshacer; el Inicio pasará a «Clásico».</p>
      ) : (
        <p>«Clásico» volverá a ser el Inicio de siempre y se perderán los cambios que le hayas hecho. Los demás diseños no cambian.</p>
      )}
    </Modal>
  );
}

/** Miniatura de la plantilla (decorativa: el texto del botón ya dice cuántas ventanas tiene). */
function TemplatePreview({ n }: { n: 1 | 2 | 3 | 4 }) {
  return (
    <div className="template-preview" aria-hidden>
      {templateItems(n).map((it) => (
        <span key={it.id} style={{ gridColumn: `${it.x + 1} / span ${it.w}`, gridRow: `${it.y + 1} / span ${it.h}` }} />
      ))}
    </div>
  );
}
