// Diálogos del modo edición: ⚙ configurar una ventana (según configFields) y «+ Añadir» (catálogo por apartado).

import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { MAX_ITEMS, type LayoutItem, type WidgetType } from '@shared/logic/layouts';
import { api } from '../../lib/api';
import { useList } from '../../lib/data';
import { Button, Field, Modal, SelectField } from '../../components/ui';
import { WIDGETS, widgetCatalog, type WidgetConfigField } from '../../components/widgets/registry';
import { topFolder, type GraphNote } from '../brain/graph';

type Config = Record<string, unknown>;

/** Se monta solo con una ventana y con key={item.id}: el borrador nace de esa ventana y no arrastra el de otra. */
export function ConfigDialog({ item, onSave, onClose }: { item: LayoutItem; onSave: (type: WidgetType, config: Config) => void; onClose: () => void }) {
  const [type, setType] = useState<WidgetType>(() => item.type);
  const [config, setConfig] = useState<Config>(() => ({ ...item.config }));
  const def = WIDGETS[type];
  const fields = def?.configFields ?? [];
  return (
    <Modal
      open
      onClose={onClose}
      title="Configurar ventana"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button variant="primary" onClick={() => onSave(type, config)}>
            Aplicar
          </Button>
        </>
      }
    >
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          onSave(type, config);
        }}
      >
        <SelectField
          label="Vista"
          value={type}
          onChange={(e) => {
            const next = e.target.value as WidgetType;
            setType(next);
            // La configuración de otra vista no sirve para esta.
            setConfig(next === item.type ? { ...item.config } : {});
          }}
        >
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
        {fields.map((f) => (
          <ConfigFieldInput key={f.key} field={f} value={config[f.key]} onChange={(v) => setConfig((c) => ({ ...c, [f.key]: v }))} />
        ))}
        {!fields.length && <p className="small muted">Esta vista no tiene opciones.</p>}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

function ConfigFieldInput({ field, value, onChange }: { field: WidgetConfigField; value: unknown; onChange: (v: unknown) => void }) {
  if (field.kind === 'select')
    return (
      <SelectField label={field.label} value={typeof value === 'string' ? value : field.default} onChange={(e) => onChange(e.target.value)}>
        {field.options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </SelectField>
    );
  if (field.kind === 'number')
    return (
      <Field
        label={field.label}
        type="number"
        min={field.min}
        max={field.max}
        step={1}
        hint={`Entre ${field.min} y ${field.max}`}
        value={typeof value === 'number' || typeof value === 'string' ? value : field.default}
        // Se deja escribir libremente y se ajusta al rango al salir del campo.
        onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))}
        onBlur={(e) => onChange(clampNumber(e.target.value, field))}
      />
    );
  if (field.kind === 'project') return <ProjectInput field={field} value={value} onChange={onChange} />;
  return <FolderInput field={field} value={value} onChange={onChange} />;
}

function clampNumber(raw: string, field: { min: number; max: number; default: number }): number {
  const n = Number(raw);
  return raw === '' || !Number.isFinite(n) ? field.default : Math.min(field.max, Math.max(field.min, Math.round(n)));
}

function ProjectInput({ field, value, onChange }: { field: Extract<WidgetConfigField, { kind: 'project' }>; value: unknown; onChange: (v: unknown) => void }) {
  const projects = useList('projects');
  return (
    <SelectField label={field.label} value={typeof value === 'string' ? value : ''} disabled={projects.isLoading} onChange={(e) => onChange(e.target.value || undefined)}>
      <option value="">{field.emptyLabel}</option>
      {(projects.data ?? []).map((p) => (
        <option key={p.id} value={p.id}>
          {p.name}
        </option>
      ))}
    </SelectField>
  );
}

function FolderInput({ field, value, onChange }: { field: Extract<WidgetConfigField, { kind: 'folder' }>; value: unknown; onChange: (v: unknown) => void }) {
  // Misma consulta (y caché) que useBrainData.
  const graph = useQuery({ queryKey: ['vault', 'graph'], queryFn: () => api.get<{ notes: GraphNote[] }>('/vault/graph') });
  const folders = useMemo(() => [...new Set((graph.data?.notes ?? []).map((n) => topFolder(n.folder)).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [graph.data]);
  const current = typeof value === 'string' ? value : '';
  if (graph.isError || (!graph.isLoading && !folders.length))
    return <Field label={field.label} value={current} placeholder={field.emptyLabel} hint="Ruta de la carpeta dentro del cerebro; vacío = todas." onChange={(e) => onChange(e.target.value.trim() || undefined)} />;
  return (
    <SelectField label={field.label} value={current} disabled={graph.isLoading} onChange={(e) => onChange(e.target.value || undefined)}>
      <option value="">{field.emptyLabel}</option>
      {current && !folders.includes(current) && <option value={current}>{current}</option>}
      {folders.map((f) => (
        <option key={f} value={f}>
          {f}
        </option>
      ))}
    </SelectField>
  );
}

export function AddDialog({ open, count, onAdd, onClose }: { open: boolean; count: number; onAdd: (type: WidgetType) => void; onClose: () => void }) {
  const full = count >= MAX_ITEMS;
  return (
    <Modal open={open} onClose={onClose} title="Añadir ventana" wide>
      <div className="stack">
        {full && <p className="form-error">Este diseño ya tiene {MAX_ITEMS} ventanas, el máximo. Quita alguna para añadir otra.</p>}
        {widgetCatalog().map((g) => (
          <section key={g.section} className="stack" style={{ gap: 'var(--sp-2)' }} aria-label={g.section}>
            <h3 className="small muted">
              {g.section}
            </h3>
            <div className="catalog-grid">
              {g.types.map((t) => (
                <button key={t} type="button" className="catalog-item" disabled={full} onClick={() => onAdd(t)}>
                  <span>{WIDGETS[t].label}</span>
                  <span className="xsmall faint num">
                    {WIDGETS[t].defaultSize.w}×{WIDGETS[t].defaultSize.h}
                  </span>
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>
    </Modal>
  );
}
