// Componentes de interfaz compartidos.

import {
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { AlertTriangle, Check as CheckIcon, Inbox, X } from 'lucide-react';

export type Tone = 'blue' | 'violet' | 'cyan' | 'green' | 'orange' | 'red';

const TONE_VAR: Record<Tone, string> = {
  blue: 'var(--blue)',
  violet: 'var(--violet)',
  cyan: 'var(--cyan)',
  green: 'var(--green)',
  orange: 'var(--orange)',
  red: 'var(--red)',
};
export const toneColor = (t: Tone) => TONE_VAR[t];

// ---------- Card ----------

interface CardProps {
  title?: ReactNode;
  subtitle?: ReactNode;
  icon?: ReactNode;
  tone?: Tone;
  actions?: ReactNode;
  accent?: boolean;
  className?: string;
  children?: ReactNode;
  id?: string;
  as?: 'section' | 'article' | 'div';
}

export function Card({ title, subtitle, icon, tone = 'blue', actions, accent, className = '', children, id, as = 'section' }: CardProps) {
  const headingId = useId();
  const Tag = as;
  return (
    <Tag className={`card ${className}`} data-accent={accent ? 'true' : undefined} aria-labelledby={title ? headingId : undefined} id={id}>
      {(title || actions) && (
        <div className="card-head">
          {icon && (
            <span className="card-icon" data-tone={tone} aria-hidden>
              {icon}
            </span>
          )}
          <div className="grow">
            {title && (
              <h2 className="card-title" id={headingId}>
                {title}
              </h2>
            )}
            {subtitle && <p className="card-subtitle">{subtitle}</p>}
          </div>
          {actions && <div className="card-actions">{actions}</div>}
        </div>
      )}
      {children}
    </Tag>
  );
}

// ---------- Button ----------

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'default' | 'primary' | 'ghost' | 'danger';
  size?: 'md' | 'sm';
  icon?: boolean;
  loading?: boolean;
}

export function Button({ variant = 'default', size = 'md', icon, loading, children, disabled, type = 'button', onClick, ...rest }: ButtonProps) {
  const ultimo = useRef(-Infinity);
  return (
    <button
      type={type}
      className="btn"
      data-variant={variant}
      data-size={size}
      data-icon={icon ? 'true' : undefined}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
      onClick={(e) => {
        // Un doble toque en «Guardar» no puede crear dos cosas.
        if (variant === 'primary') {
          if (e.timeStamp - ultimo.current < 500) return e.preventDefault();
          ultimo.current = e.timeStamp;
        }
        onClick?.(e);
      }}
    >
      {children}
    </button>
  );
}

// ---------- Badges ----------

export function Badge({ tone, children, title }: { tone?: Tone | 'demo'; children: ReactNode; title?: string }) {
  return (
    <span className="badge" data-tone={tone} title={title}>
      {children}
    </span>
  );
}

export function DemoBadge({ show = true }: { show?: boolean }) {
  if (!show) return null;
  return (
    <Badge tone="demo" title="Datos de demostración: no son datos reales">
      Demo
    </Badge>
  );
}

const ORIGIN_LABEL: Record<string, { label: string; tone?: Tone }> = {
  manual: { label: 'Manual' },
  import: { label: 'Importado', tone: 'cyan' },
  synced: { label: 'Sincronizado', tone: 'green' },
  device: { label: 'Dispositivo', tone: 'blue' },
  estimate: { label: 'Estimación', tone: 'orange' },
  duracion: { label: 'Al completar', tone: 'blue' },
};

export function OriginBadge({ origin, isDemo }: { origin: string; isDemo?: boolean }) {
  if (isDemo) return <DemoBadge />;
  const o = ORIGIN_LABEL[origin] ?? { label: origin };
  return <Badge tone={o.tone}>{o.label}</Badge>;
}

const PRIORITY: Record<string, { tone: Tone; label: string }> = {
  alta: { tone: 'red', label: 'Alta' },
  media: { tone: 'orange', label: 'Media' },
  baja: { tone: 'blue', label: 'Baja' },
};

export function PriorityBadge({ priority }: { priority: string }) {
  const p = PRIORITY[priority] ?? { tone: 'blue' as Tone, label: priority };
  return (
    <Badge tone={p.tone} title={`Prioridad ${p.label.toLowerCase()}`}>
      <span className="dot" style={{ background: toneColor(p.tone), width: 6, height: 6 }} aria-hidden />
      {p.label}
    </Badge>
  );
}

// ---------- Ring ----------

interface RingProps {
  /** 0-100; puede superar 100 (se dibuja completo y se indica con el color). null = sin dato. */
  value: number | null;
  size?: number;
  stroke?: number;
  tone?: Tone;
  label: string;
  center?: ReactNode;
  sub?: ReactNode;
}

export function Ring({ value, size = 132, stroke = 10, tone = 'cyan', label, center, sub }: RingProps) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const clamped = value === null ? 0 : Math.max(0, Math.min(100, value));
  const over = value !== null && value > 100;
  const color = over ? 'var(--orange)' : toneColor(tone);
  const gradId = useId();
  return (
    <div
      className="ring"
      data-size={size < 100 ? 'sm' : 'md'}
      role="img"
      aria-label={value === null ? `${label}: sin datos` : `${label}: ${Math.round(value)} %`}
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden>
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={color} />
            <stop offset="100%" stopColor={color} stopOpacity={0.7} />
          </linearGradient>
        </defs>
        <circle className="ring-track" cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} />
        {value !== null && (
          <circle
            className="ring-value"
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={`url(#${gradId})`}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={c}
            strokeDashoffset={c * (1 - clamped / 100)}
          />
        )}
      </svg>
      <div className="ring-center">
        {center ?? <strong>{value === null ? '—' : `${Math.round(value)}%`}</strong>}
        {sub && <span>{sub}</span>}
      </div>
    </div>
  );
}

export function ProgressBar({ value, tone = 'violet', label }: { value: number | null; tone?: Tone; label: string }) {
  const v = value === null ? 0 : Math.max(0, Math.min(100, value));
  return (
    <div className="progress" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value === null ? undefined : Math.round(v)}>
      <span style={{ width: `${v}%`, background: `linear-gradient(90deg, ${toneColor(tone)}, ${toneColor(tone === 'violet' ? 'blue' : tone)})` }} />
    </div>
  );
}

// ---------- Tabs ----------

export function Tabs<K extends string>({
  tabs,
  value,
  onChange,
  label,
}: {
  tabs: { key: K; label: string; icon?: ReactNode }[];
  value: K;
  onChange: (k: K) => void;
  label: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (e: React.KeyboardEvent, i: number) => {
    const dir = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!dir) return;
    e.preventDefault();
    const next = (i + dir + tabs.length) % tabs.length;
    onChange(tabs[next]!.key);
    refs.current[next]?.focus();
  };
  return (
    <div className="tabs" role="tablist" aria-label={label}>
      {tabs.map((t, i) => (
        <button
          key={t.key}
          ref={(el) => {
            refs.current[i] = el;
          }}
          role="tab"
          id={`tab-${t.key}`}
          aria-selected={value === t.key}
          aria-controls={`panel-${t.key}`}
          tabIndex={value === t.key ? 0 : -1}
          className="tab"
          onClick={() => onChange(t.key)}
          onKeyDown={(e) => onKey(e, i)}
        >
          {t.icon}
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function Segmented<K extends string>({ options, value, onChange, label }: { options: { key: K; label: string }[]; value: K; onChange: (k: K) => void; label: string }) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.key} type="button" aria-pressed={value === o.key} onClick={() => onChange(o.key)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ---------- Modal ----------

export function Modal({
  open,
  onClose,
  title,
  children,
  footer,
  wide,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  const titleId = useId();
  // El botón «atrás» del móvil cierra la ventana en vez de cambiar de página.
  const cerrar = useRef(onClose);
  cerrar.current = onClose;
  useEffect(() => {
    if (!open) {
      if (window.history.state?.modal === titleId) window.history.back();
      return;
    }
    if (window.history.state?.modal !== titleId) window.history.pushState({ ...window.history.state, modal: titleId }, '');
    const alVolver = () => {
      if (window.history.state?.modal !== titleId) cerrar.current();
    };
    window.addEventListener('popstate', alVolver);
    return () => window.removeEventListener('popstate', alVolver);
  }, [open, titleId]);
  return (
    <dialog
      ref={ref}
      className="modal"
      data-wide={wide ? 'true' : undefined}
      aria-labelledby={titleId}
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      {open && (
        <div className="modal-inner">
          <div className="modal-head">
            <h2 id={titleId}>{title}</h2>
            <Button variant="ghost" icon size="sm" onClick={onClose} aria-label="Cerrar">
              <X size={18} />
            </Button>
          </div>
          <div className="modal-body">{children}</div>
          {footer && <div className="modal-foot">{footer}</div>}
        </div>
      )}
    </dialog>
  );
}

// ---------- Fields ----------

interface FieldWrap {
  label: string;
  error?: string;
  hint?: string;
  className?: string;
}

export function Field({ label, error, hint, className = '', ...input }: FieldWrap & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div className={`field ${className}`}>
      <label htmlFor={id}>{label}</label>
      <input id={id} className="input" aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-e` : hint ? `${id}-h` : undefined} {...input} />
      {error ? (
        <span id={`${id}-e`} className="field-error">
          {error}
        </span>
      ) : (
        hint && (
          <span id={`${id}-h`} className="field-hint">
            {hint}
          </span>
        )
      )}
    </div>
  );
}

export function SelectField({ label, error, hint, className = '', children, ...select }: FieldWrap & SelectHTMLAttributes<HTMLSelectElement> & { children: ReactNode }) {
  const id = useId();
  return (
    <div className={`field ${className}`}>
      <label htmlFor={id}>{label}</label>
      <select id={id} className="select" aria-invalid={error ? true : undefined} {...select}>
        {children}
      </select>
      {error ? <span className="field-error">{error}</span> : hint && <span className="field-hint">{hint}</span>}
    </div>
  );
}

export function TextareaField({ label, error, hint, className = '', ...ta }: FieldWrap & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const id = useId();
  return (
    <div className={`field ${className}`}>
      <label htmlFor={id}>{label}</label>
      <textarea id={id} className="textarea" aria-invalid={error ? true : undefined} {...ta} />
      {error ? <span className="field-error">{error}</span> : hint && <span className="field-hint">{hint}</span>}
    </div>
  );
}

export function FormError({ message }: { message?: string | null }) {
  if (!message) return null;
  return (
    <div className="form-error" role="alert">
      {message}
    </div>
  );
}

// ---------- Check ----------

export function Check({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" role="checkbox" aria-checked={checked} aria-label={label} className="check" onClick={() => onChange(!checked)}>
      {checked && <CheckIcon size={14} strokeWidth={3} aria-hidden />}
    </button>
  );
}

// ---------- States ----------

export function EmptyState({ title, children, icon, action }: { title: string; children?: ReactNode; icon?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      {icon ?? <Inbox size={22} aria-hidden />}
      <strong>{title}</strong>
      {children && <div>{children}</div>}
      {action}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <div className="error-box" role="alert">
      <AlertTriangle size={18} color="var(--red)" aria-hidden style={{ flex: 'none', marginTop: 2 }} />
      <div className="grow">
        <strong>No se pudieron cargar los datos.</strong>
        <div className="muted">{error instanceof Error ? error.message : 'Error desconocido'}</div>
      </div>
      {onRetry && (
        <Button size="sm" onClick={onRetry}>
          Reintentar
        </Button>
      )}
    </div>
  );
}

export function Skeleton({ height = 16, width = '100%' }: { height?: number; width?: number | string }) {
  return <div className="skeleton" style={{ height, width }} aria-hidden />;
}

export function LoadingBlock({ lines = 3 }: { lines?: number }) {
  return (
    <div className="stack" aria-busy="true" aria-label="Cargando">
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton key={i} height={14} width={`${90 - i * 15}%`} />
      ))}
    </div>
  );
}

/** Resuelve estados de carga/error de una o varias consultas antes de pintar el contenido. */
export function QueryState({ queries, children, lines }: { queries: { isLoading: boolean; error: unknown; refetch: () => unknown }[]; children: () => ReactNode; lines?: number }) {
  const failed = queries.find((q) => q.error);
  if (failed) return <ErrorState error={failed.error} onRetry={() => queries.forEach((q) => q.refetch())} />;
  if (queries.some((q) => q.isLoading)) return <LoadingBlock lines={lines} />;
  return <>{children()}</>;
}

// ---------- Origen sincronizado ----------

/** Etiqueta para elementos que vienen de un servicio externo sincronizado. */
export function SourceBadge({ source }: { source: string }) {
  if (source === 'gmail') return <Badge tone="red">Gmail</Badge>;
  if (source === 'google-calendar') return <Badge tone="blue">Google Calendar</Badge>;
  return null;
}
