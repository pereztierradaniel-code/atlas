import { useMemo, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Bot, Camera, Plus, Scale, Send, Target, Trash2, UtensilsCrossed, Zap } from 'lucide-react';
import { bodyWeightSchema, foodSchema, mealEntrySchema, nutritionGoalSchema } from '@shared/schemas';
import { frequentFoods, macrosFor, quickAddDefaults } from '@shared/logic/nutrition';
import type { Food, MealEntry, MealSlot, MealUnit } from '@shared/types';
import { addDays } from '@shared/time';
import { api, ApiError } from '../../lib/api';
import { useList, useMeta, useResourceMutations } from '../../lib/data';
import { useDayNutrition } from '../../lib/derived';
import { usePrefs } from '../../lib/prefs';
import { Badge, Button, Card, DemoBadge, EmptyState, Field, FormError, Modal, OriginBadge, QueryState, Ring, SelectField } from '../../components/ui';
import { useToast } from '../../components/Toast';

const SLOTS: { key: MealSlot; label: string }[] = [
  { key: 'desayuno', label: 'Desayuno' },
  { key: 'comida', label: 'Comida' },
  { key: 'snack', label: 'Snack' },
  { key: 'cena', label: 'Cena' },
];

const unitLabel = (f: Food, u: MealUnit) => (u === 'unidad' ? f.unitName ?? 'unidad' : u);

function guessSlot(): MealSlot {
  const h = new Date().getHours();
  return h < 11 ? 'desayuno' : h < 16 ? 'comida' : h < 19 ? 'snack' : 'cena';
}

export function NutritionTab() {
  const prefs = usePrefs();
  const date = prefs.selectedDate;
  const { data, queries } = useDayNutrition(date);
  const [goalsOpen, setGoalsOpen] = useState(false);
  const [photoOpen, setPhotoOpen] = useState(false);
  const [weightOpen, setWeightOpen] = useState(false);

  return (
    <div className="grid">
      <Card
        className="col-12"
        title="Nutrición del día"
        subtitle={`${prefs.dateLong(date)} · valores calculados a partir de los alimentos registrados`}
        icon={<Target size={18} />}
        tone="cyan"
        accent
        actions={
          <>
            <DemoBadge show={data?.includesDemo || data?.goal?.isDemo} />
            <Button size="sm" onClick={() => setWeightOpen(true)}>
              <Scale size={14} aria-hidden /> Apuntar peso
            </Button>
            <Button size="sm" onClick={() => setGoalsOpen(true)}>
              Objetivos
            </Button>
            <Button size="sm" variant="primary" onClick={() => setPhotoOpen(true)}>
              <Camera size={14} aria-hidden /> Analizar foto
            </Button>
          </>
        }
      >
        <QueryState queries={queries}>
          {() => {
            const d = data!;
            const macro = (key: 'protein' | 'carbs' | 'fat', label: string, tone: 'blue' | 'violet' | 'cyan') => {
              const s = d[key];
              return (
                <div className="stack" style={{ alignItems: 'center', gap: 6 }}>
                  <Ring
                    value={s.pct}
                    size={92}
                    stroke={8}
                    tone={tone}
                    label={`${label} frente al objetivo`}
                    center={<strong>{prefs.number(s.consumed)}</strong>}
                    sub="g"
                  />
                  <span className="small" style={{ fontWeight: 600 }}>
                    {label}
                  </span>
                  <span className="xsmall muted num">{s.goal ? `de ${prefs.number(s.goal)} g · ${prefs.pct(s.pct)}` : 'sin objetivo'}</span>
                </div>
              );
            };
            return (
              <div className="grid" style={{ alignItems: 'center' }}>
                <div className="col-4 row" style={{ gap: 20, flexWrap: 'wrap' }}>
                  <Ring
                    value={d.kcal.pct}
                    size={150}
                    stroke={12}
                    tone="cyan"
                    label="Calorías frente al objetivo"
                    center={
                      <>
                        <strong>{prefs.number(d.kcal.consumed)}</strong>
                        <span>kcal</span>
                      </>
                    }
                  />
                  <div className="stack" style={{ gap: 8 }}>
                    <div className="stat">
                      <span className="stat-label">Objetivo</span>
                      <span className="stat-value">{d.kcal.goal ? `${prefs.number(d.kcal.goal)} kcal` : 'Sin definir'}</span>
                    </div>
                    <div className="stat">
                      <span className="stat-label">{d.kcal.remaining !== null && d.kcal.remaining < 0 ? 'Exceso' : 'Restante'}</span>
                      <span className="stat-value">{d.kcal.remaining === null ? '—' : `${prefs.number(Math.abs(d.kcal.remaining))} kcal`}</span>
                    </div>
                  </div>
                </div>
                <div className="col-8 macro-rings">
                  {macro('protein', 'Proteínas', 'blue')}
                  {macro('carbs', 'Carbohidratos', 'cyan')}
                  {macro('fat', 'Grasas', 'violet')}
                </div>
              </div>
            );
          }}
        </QueryState>
      </Card>

      <FoodLog className="col-7" date={date} />
      <div className="col-5 stack" style={{ gap: 20 }}>
        <FrequentFoods date={date} />
        <NutritionChat date={date} />
      </div>

      <GoalsDialog open={goalsOpen} onClose={() => setGoalsOpen(false)} />
      <WeightDialog open={weightOpen} onClose={() => setWeightOpen(false)} date={date} />
      <PhotoDialog open={photoOpen} onClose={() => setPhotoOpen(false)} date={date} />
    </div>
  );
}

// ---------- Registro de alimentos ----------

function FoodLog({ className, date }: { className: string; date: string }) {
  const prefs = usePrefs();
  const foods = useList('foods');
  const meals = useList('meals', { from: date, to: date });
  const { create, update, remove } = useResourceMutations('meals');
  const [foodOpen, setFoodOpen] = useState(false);
  const [form, setForm] = useState({ foodId: '', quantity: '100', unit: 'g' as MealUnit, slot: guessSlot() });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const foodMap = useMemo(() => new Map((foods.data ?? []).map((f) => [f.id, f])), [foods.data]);
  const selected = foodMap.get(form.foodId);

  const submit = async () => {
    const payload = { date, slot: form.slot, foodId: form.foodId, quantity: Number(form.quantity), unit: form.unit, origin: 'manual', note: null };
    const r = mealEntrySchema.safeParse(payload);
    if (!r.success) return setErrors(Object.fromEntries(r.error.issues.map((i) => [i.path.join('.'), i.message])));
    try {
      await create.mutateAsync(payload);
      setErrors({});
      setForm((f) => ({ ...f, foodId: '', quantity: '100' }));
    } catch (e) {
      setErrors(e instanceof ApiError ? { ...e.fields, _: e.message } : { _: (e as Error).message });
    }
  };

  return (
    <Card
      className={className}
      title="Registro de alimentos"
      icon={<UtensilsCrossed size={18} />}
      tone="cyan"
      actions={
        <Button size="sm" variant="ghost" onClick={() => setFoodOpen(true)}>
          <Plus size={14} aria-hidden /> Nuevo alimento
        </Button>
      }
    >
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        aria-label="Añadir alimento al registro"
      >
        <FormError message={errors._} />
        <div className="form-grid alta-comida" style={{ gridTemplateColumns: 'minmax(0,2fr) minmax(0,1fr) minmax(0,1fr) minmax(0,1fr)' }}>
          <SelectField
            label="Alimento"
            value={form.foodId}
            error={errors.foodId}
            onChange={(e) => {
              const f = foodMap.get(e.target.value);
              setForm((x) => ({ ...x, foodId: e.target.value, ...(f ? { unit: quickAddDefaults(f).unit, quantity: String(quickAddDefaults(f).quantity) } : {}) }));
            }}
          >
            <option value="">Elige un alimento…</option>
            {foods.data?.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
                {f.isDemo ? ' (ejemplo)' : ''}
              </option>
            ))}
          </SelectField>
          <Field label="Cantidad" type="number" min={0} step="any" inputMode="decimal" value={form.quantity} error={errors.quantity} onChange={(e) => setForm((x) => ({ ...x, quantity: e.target.value }))} />
          <SelectField label="Unidad" value={form.unit} error={errors.unit} onChange={(e) => setForm((x) => ({ ...x, unit: e.target.value as MealUnit }))}>
            <option value={selected?.basis ?? 'g'}>{selected?.basis ?? 'g'}</option>
            {selected?.unitSize && <option value="unidad">{selected.unitName ?? 'unidad'} ({selected.unitSize} {selected.basis})</option>}
          </SelectField>
          <SelectField label="Comida" value={form.slot} onChange={(e) => setForm((x) => ({ ...x, slot: e.target.value as MealSlot }))}>
            {SLOTS.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </SelectField>
        </div>
        <div className="spread">
          <span className="xsmall muted">
            {selected && Number(form.quantity) > 0
              ? (() => {
                  try {
                    const m = macrosFor(selected, Number(form.quantity), form.unit);
                    return `≈ ${prefs.number(m.kcal)} kcal · ${prefs.number(m.protein, 1)} g P · ${prefs.number(m.carbs, 1)} g C · ${prefs.number(m.fat, 1)} g G`;
                  } catch {
                    return 'Unidad no compatible';
                  }
                })()
              : 'Indica alimento y cantidad'}
          </span>
          <Button type="submit" variant="primary" size="sm" loading={create.isPending}>
            Añadir
          </Button>
        </div>
      </form>

      <QueryState queries={[foods, meals]}>
        {() =>
          meals.data!.length ? (
            <div className="stack" style={{ gap: 14 }}>
              {SLOTS.map((slot) => {
                const items = meals.data!.filter((m) => m.slot === slot.key);
                if (!items.length) return null;
                return (
                  <div key={slot.key} className="stack" style={{ gap: 6 }}>
                    <h3 className="xsmall muted" style={{ textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                      {slot.label}
                    </h3>
                    <ul className="list">
                      {items.map((m) => (
                        <MealRow key={m.id} entry={m} food={foodMap.get(m.foodId)} onRemove={() => window.confirm(`¿Eliminar ${foodMap.get(m.foodId)?.name ?? 'este alimento'} de ${slot.label.toLowerCase()}?`) && remove.mutate(m.id)} onQuantity={(q) => update.mutate({ id: m.id, data: { quantity: q } })} />
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          ) : (
            <EmptyState title="Sin registros este día">Añade lo que has comido arriba, con una foto o desde los frecuentes.</EmptyState>
          )
        }
      </QueryState>
      <FoodDialog open={foodOpen} onClose={() => setFoodOpen(false)} />
    </Card>
  );
}

function MealRow({ entry, food, onRemove, onQuantity }: { entry: MealEntry; food: Food | undefined; onRemove: () => void; onQuantity: (q: number) => void }) {
  const prefs = usePrefs();
  const [q, setQ] = useState(String(entry.quantity));
  if (!food) return null;
  const m = macrosFor(food, entry.quantity, entry.unit);
  return (
    <li className="list-item comida">
      <div className="grow" style={{ minWidth: 0 }}>
        <p className="small truncate" style={{ fontWeight: 500 }}>
          {food.name}
        </p>
        <p className="xsmall faint num">
          {prefs.number(m.kcal)} kcal · P {prefs.number(m.protein, 1)} · C {prefs.number(m.carbs, 1)} · G {prefs.number(m.fat, 1)}
        </p>
      </div>
      <label className="sr-only" htmlFor={`q-${entry.id}`}>
        Cantidad de {food.name}
      </label>
      <input
        id={`q-${entry.id}`}
        className="input num"
        style={{ width: 76, minHeight: 32 }}
        type="number"
        min={0}
        step="any"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onBlur={() => {
          const n = Number(q);
          if (n > 0 && n !== entry.quantity) onQuantity(n);
          else setQ(String(entry.quantity));
        }}
      />
      <span className="xsmall muted" style={{ width: 54 }}>
        {unitLabel(food, entry.unit)}
      </span>
      <OriginBadge origin={entry.origin} isDemo={entry.isDemo} />
      <Button size="sm" variant="ghost" icon aria-label={`Eliminar ${food.name}`} onClick={onRemove}>
        <Trash2 size={15} />
      </Button>
    </li>
  );
}

// ---------- Frecuentes ----------

function FrequentFoods({ date }: { date: string }) {
  const foods = useList('foods');
  const recent = useList('meals', { limit: 300 });
  const { create } = useResourceMutations('meals');
  const toast = useToast();
  const list = useMemo(() => (foods.data && recent.data ? frequentFoods(recent.data, foods.data, 8) : []), [foods.data, recent.data]);
  return (
    <Card title="Alimentos frecuentes" subtitle="Añade con un toque; podrás ajustar la cantidad" icon={<Zap size={18} />} tone="cyan">
      <QueryState queries={[foods, recent]}>
        {() =>
          list.length ? (
            <div className="row-wrap">
              {list.map((f) => {
                const d = quickAddDefaults(f);
                return (
                  <Button
                    key={f.id}
                    size="sm"
                    onClick={async () => {
                      try {
                        await create.mutateAsync({ date, slot: guessSlot(), foodId: f.id, quantity: d.quantity, unit: d.unit, origin: 'manual', note: null });
                        toast.show(`${f.name} añadido`, 'success');
                      } catch (e) {
                        toast.show((e as Error).message, 'error');
                      }
                    }}
                    aria-label={`Añadir ${d.quantity} ${unitLabel(f, d.unit)} de ${f.name}`}
                  >
                    <Plus size={13} aria-hidden /> {f.name} <span className="faint">· {d.quantity} {unitLabel(f, d.unit)}</span>
                  </Button>
                );
              })}
            </div>
          ) : (
            <EmptyState title="Aún no hay frecuentes">Aparecerán los alimentos que más registres y los marcados como favoritos.</EmptyState>
          )
        }
      </QueryState>
    </Card>
  );
}

// ---------- Chat ----------

interface ChatReply {
  reply: string;
  proposal: { foodId: string; quantity: number; unit: MealUnit; slot: MealSlot } | null;
  engine: 'local' | 'ai';
}

function NutritionChat({ date }: { date: string }) {
  const meta = useMeta();
  const foods = useList('foods');
  const { create } = useResourceMutations('meals');
  const toast = useToast();
  const [messages, setMessages] = useState<{ role: 'user' | 'assistant'; content: string; proposal?: ChatReply['proposal'] }[]>([]);
  const [input, setInput] = useState('');
  const logRef = useRef<HTMLDivElement>(null);
  const send = useMutation({
    mutationFn: (history: { role: 'user' | 'assistant'; content: string }[]) => api.post<ChatReply>('/ai/nutrition-chat', { date, messages: history }),
    onSuccess: (r) => {
      setMessages((m) => [...m, { role: 'assistant', content: r.reply, proposal: r.proposal }]);
      requestAnimationFrame(() => logRef.current?.scrollTo({ top: logRef.current.scrollHeight }));
    },
    onError: (e: Error) => toast.show(e.message, 'error'),
  });
  const submit = () => {
    const text = input.trim();
    if (!text) return;
    const next = [...messages, { role: 'user' as const, content: text }];
    setMessages(next);
    setInput('');
    send.mutate(next.slice(-12).map(({ role, content }) => ({ role, content })));
  };
  const foodName = (id: string) => foods.data?.find((f) => f.id === id)?.name ?? 'alimento';

  return (
    <Card
      title="Asistente de alimentación"
      subtitle={meta.data?.aiEnabled ? 'Con IA · orientación general, no consejo médico' : 'Modo local sin IA · registra comidas y consulta lo que te queda'}
      icon={<Bot size={18} />}
      tone="cyan"
    >
      <div className="chat-log" ref={logRef} aria-live="polite">
        {messages.length === 0 && <p className="small faint">Prueba: «añade 2 huevos en el desayuno» o «¿cuánto me queda hoy?»</p>}
        {messages.map((m, i) => (
          <div key={i} className="bubble" data-role={m.role}>
            {m.content}
            {m.proposal && (
              <div className="row-wrap" style={{ marginTop: 8 }}>
                <Button
                  size="sm"
                  variant="primary"
                  onClick={async () => {
                    try {
                      await create.mutateAsync({ date, ...m.proposal!, origin: 'manual', note: null });
                      toast.show(`${foodName(m.proposal!.foodId)} registrado`, 'success');
                      setMessages((xs) => xs.map((x, j) => (j === i ? { ...x, proposal: null } : x)));
                    } catch (e) {
                      toast.show((e as Error).message, 'error');
                    }
                  }}
                >
                  Confirmar y guardar
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setMessages((xs) => xs.map((x, j) => (j === i ? { ...x, proposal: null } : x)))}>
                  Descartar
                </Button>
              </div>
            )}
          </div>
        ))}
        {send.isPending && (
          <div className="bubble" data-role="assistant">
            …
          </div>
        )}
      </div>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <label htmlFor="chat-input" className="sr-only">
          Mensaje para el asistente
        </label>
        <input id="chat-input" className="input grow" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Escribe un mensaje…" maxLength={1000} />
        <Button type="submit" variant="primary" icon aria-label="Enviar" loading={send.isPending}>
          <Send size={16} />
        </Button>
      </form>
    </Card>
  );
}

// ---------- Peso corporal ----------

function WeightDialog({ open, onClose, date }: { open: boolean; onClose: () => void; date: string }) {
  const prefs = usePrefs();
  const toast = useToast();
  const recent = useList('bodyWeights', { from: addDays(prefs.today(), -60), to: prefs.today() });
  const { create, update, remove } = useResourceMutations('bodyWeights');
  const [day, setDay] = useState(date);
  const [kg, setKg] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [initFor, setInitFor] = useState<string | null>(null);
  const existing = recent.data?.find((w) => w.date === day);
  const last = recent.data?.[0];
  // Al abrir: la fecha del dia seleccionado y el valor ya apuntado (o el ultimo peso como referencia).
  const key = open ? `${date}|${recent.isLoading}` : null;
  if (key !== initFor) {
    const abriendo = initFor === null;
    setInitFor(key);
    if (open && abriendo) {
      setDay(date);
      setErrors({});
      const ex = recent.data?.find((w) => w.date === date);
      setKg(ex ? String(ex.kg) : '');
    } else if (open && kg === '') {
      // Termino de cargar con el dialogo ya abierto: rellenar solo si Dani aun no ha escrito nada.
      const ex = recent.data?.find((w) => w.date === day);
      if (ex) setKg(String(ex.kg));
    }
  }
  const save = async () => {
    const payload = { date: day, kg: Number(kg.replace(',', '.')), note: null };
    const r = bodyWeightSchema.safeParse(payload);
    if (!r.success) return setErrors(Object.fromEntries(r.error.issues.map((i) => [i.path.join('.'), i.message])));
    try {
      if (existing) await update.mutateAsync({ id: existing.id, data: { kg: payload.kg } });
      else await create.mutateAsync(payload);
      toast.show(`Peso apuntado: ${prefs.number(payload.kg, 1)} kg`, 'success');
      onClose();
    } catch (e) {
      setErrors({ _: (e as Error).message });
    }
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Apuntar peso"
      footer={
        <>
          {existing && (
            <Button
              variant="ghost"
              onClick={async () => {
                try {
                  await remove.mutateAsync(existing.id);
                  onClose();
                } catch (e) {
                  setErrors({ _: (e as Error).message });
                }
              }}
            >
              <Trash2 size={14} aria-hidden /> Borrar
            </Button>
          )}
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" onClick={save} loading={create.isPending || update.isPending}>
            {existing ? 'Actualizar' : 'Guardar'}
          </Button>
        </>
      }
    >
      <p className="small muted">
        Un peso por día; si ya hay uno en esa fecha se actualiza. Lo mejor es pesarte siempre en las mismas condiciones (por ejemplo, al levantarte).
        {last && ` Último peso: ${prefs.number(last.kg, 1)} kg (${prefs.dateShort(last.date)}).`}
      </p>
      <FormError message={errors._} />
      <div className="form-grid">
        <Field label="Fecha" type="date" value={day} min={addDays(prefs.today(), -60)} max={prefs.today()} error={errors.date} onChange={(e) => {
          const d = e.target.value;
          setDay(d);
          const ex = recent.data?.find((w) => w.date === d);
          setKg(ex ? String(ex.kg) : '');
        }} />
        <Field label="Peso (kg)" type="number" min={20} max={400} step="0.1" inputMode="decimal" autoFocus value={kg} error={errors.kg} onChange={(e) => setKg(e.target.value)} />
      </div>
    </Modal>
  );
}

// ---------- Objetivos ----------

function GoalsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const prefs = usePrefs();
  const goals = useList('nutritionGoals');
  const { create } = useResourceMutations('nutritionGoals');
  const current = goals.data?.[0];
  const [f, setF] = useState({ kcal: '', protein: '', carbs: '', fat: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [initFor, setInitFor] = useState<string | null>(null);
  if (open && current && initFor !== current.id) {
    setInitFor(current.id);
    setF({ kcal: String(current.kcal ?? ''), protein: String(current.protein ?? ''), carbs: String(current.carbs ?? ''), fat: String(current.fat ?? '') });
  }
  const num = (s: string) => (s.trim() === '' ? null : Number(s));
  const save = async () => {
    const payload = { validFrom: prefs.today(), kcal: num(f.kcal), protein: num(f.protein), carbs: num(f.carbs), fat: num(f.fat) };
    const r = nutritionGoalSchema.safeParse(payload);
    if (!r.success) return setErrors(Object.fromEntries(r.error.issues.map((i) => [i.path.join('.'), i.message])));
    try {
      await create.mutateAsync(payload);
      onClose();
    } catch (e) {
      setErrors({ _: (e as Error).message });
    }
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Objetivos nutricionales"
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" onClick={save} loading={create.isPending}>
            Guardar desde hoy
          </Button>
        </>
      }
    >
      <p className="small muted">
        Define tus propios objetivos; la app no impone valores. Se aplican desde hoy y el historial conserva los anteriores. Deja vacío lo que no quieras seguir.
      </p>
      {current?.isDemo && <Badge tone="demo">Los objetivos actuales son de demostración</Badge>}
      <FormError message={errors._} />
      <div className="form-grid">
        <Field label="Calorías (kcal)" type="number" min={0} value={f.kcal} error={errors.kcal} onChange={(e) => setF({ ...f, kcal: e.target.value })} />
        <Field label="Proteínas (g)" type="number" min={0} value={f.protein} error={errors.protein} onChange={(e) => setF({ ...f, protein: e.target.value })} />
        <Field label="Carbohidratos (g)" type="number" min={0} value={f.carbs} error={errors.carbs} onChange={(e) => setF({ ...f, carbs: e.target.value })} />
        <Field label="Grasas (g)" type="number" min={0} value={f.fat} error={errors.fat} onChange={(e) => setF({ ...f, fat: e.target.value })} />
      </div>
    </Modal>
  );
}

// ---------- Nuevo alimento ----------

function FoodDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { create } = useResourceMutations('foods');
  const blank = { name: '', basis: 'g', kcalPer100: '', proteinPer100: '', carbsPer100: '', fatPer100: '', unitSize: '', unitName: '', favorite: false };
  const [f, setF] = useState(blank);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = async () => {
    const payload = {
      name: f.name,
      basis: f.basis,
      kcalPer100: Number(f.kcalPer100),
      proteinPer100: Number(f.proteinPer100),
      carbsPer100: Number(f.carbsPer100),
      fatPer100: Number(f.fatPer100),
      unitSize: f.unitSize ? Number(f.unitSize) : null,
      unitName: f.unitName || null,
      favorite: f.favorite,
      source: 'manual',
    };
    const r = foodSchema.safeParse(payload);
    if (!r.success) return setErrors(Object.fromEntries(r.error.issues.map((i) => [i.path.join('.'), i.message])));
    try {
      await create.mutateAsync(payload);
      setF(blank);
      onClose();
    } catch (e) {
      setErrors({ _: (e as Error).message });
    }
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Nuevo alimento"
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" onClick={save} loading={create.isPending}>
            Guardar
          </Button>
        </>
      }
    >
      <FormError message={errors._} />
      <div className="form-grid">
        <Field className="full" label="Nombre" value={f.name} error={errors.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <SelectField label="Valores por" value={f.basis} onChange={(e) => setF({ ...f, basis: e.target.value })}>
          <option value="g">100 g</option>
          <option value="ml">100 ml</option>
        </SelectField>
        <Field label="Calorías (kcal/100)" type="number" min={0} step="any" value={f.kcalPer100} error={errors.kcalPer100} onChange={(e) => setF({ ...f, kcalPer100: e.target.value })} />
        <Field label="Proteínas (g/100)" type="number" min={0} step="any" value={f.proteinPer100} error={errors.proteinPer100} onChange={(e) => setF({ ...f, proteinPer100: e.target.value })} />
        <Field label="Carbohidratos (g/100)" type="number" min={0} step="any" value={f.carbsPer100} error={errors.carbsPer100} onChange={(e) => setF({ ...f, carbsPer100: e.target.value })} />
        <Field label="Grasas (g/100)" type="number" min={0} step="any" value={f.fatPer100} error={errors.fatPer100} onChange={(e) => setF({ ...f, fatPer100: e.target.value })} />
        <Field label={`Tamaño de una unidad (${f.basis})`} type="number" min={0} step="any" value={f.unitSize} error={errors.unitSize} hint="Opcional, p. ej. 1 huevo = 60" onChange={(e) => setF({ ...f, unitSize: e.target.value })} />
        <Field label="Nombre de la unidad" value={f.unitName} hint="Opcional, p. ej. huevo, rebanada" onChange={(e) => setF({ ...f, unitName: e.target.value })} />
        <label className="checkbox full">
          <input type="checkbox" checked={f.favorite} onChange={(e) => setF({ ...f, favorite: e.target.checked })} /> Marcar como frecuente
        </label>
      </div>
    </Modal>
  );
}

// ---------- Foto ----------

interface EstimateItem {
  name: string;
  grams: number;
  kcalPer100: number;
  proteinPer100: number;
  carbsPer100: number;
  fatPer100: number;
}

async function toDataUrl(file: File, maxSide = 1280): Promise<string> {
  const img = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.85);
}

function PhotoDialog({ open, onClose, date }: { open: boolean; onClose: () => void; date: string }) {
  const meta = useMeta();
  const toast = useToast();
  const foodsM = useResourceMutations('foods');
  const mealsM = useResourceMutations('meals');
  const [preview, setPreview] = useState<string | null>(null);
  const [items, setItems] = useState<EstimateItem[] | null>(null);
  const [slot, setSlot] = useState<MealSlot>(guessSlot());
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const analyze = useMutation({
    mutationFn: (image: string) => api.post<{ items: EstimateItem[] }>('/ai/meal-photo', { image }),
    onSuccess: (r) => setItems(r.items),
    onError: (e: Error) => setError(e.message),
  });
  const reset = () => {
    setPreview(null);
    setItems(null);
    setError(null);
  };
  const close = () => {
    reset();
    onClose();
  };
  const confirm = async () => {
    if (!items?.length) return;
    setSaving(true);
    try {
      for (const it of items) {
        if (!(it.grams > 0) || !it.name.trim()) continue;
        const food = await foodsM.create.mutateAsync({
          name: `${it.name.trim()} (estimado)`.slice(0, 80),
          basis: 'g',
          kcalPer100: it.kcalPer100,
          proteinPer100: it.proteinPer100,
          carbsPer100: it.carbsPer100,
          fatPer100: it.fatPer100,
          unitSize: null,
          unitName: null,
          favorite: false,
          source: 'estimate',
        });
        await mealsM.create.mutateAsync({ date, slot, foodId: food.id, quantity: it.grams, unit: 'g', origin: 'estimate', note: 'Estimación a partir de foto' });
      }
      toast.show('Comida registrada como estimación', 'success');
      close();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  const setItem = (i: number, k: keyof EstimateItem, v: string) =>
    setItems((xs) => xs!.map((x, j) => (j === i ? { ...x, [k]: k === 'name' ? v : Number(v) } : x)));

  return (
    <Modal
      open={open}
      onClose={close}
      wide
      title="Analizar foto de una comida"
      footer={
        items && (
          <>
            <Button onClick={reset}>Otra foto</Button>
            <Button variant="primary" onClick={confirm} loading={saving} disabled={!items.length}>
              Confirmar y guardar
            </Button>
          </>
        )
      }
    >
      {!meta.data?.aiEnabled && (
        <div className="form-error" style={{ background: 'var(--orange-soft)', borderColor: 'rgb(255 184 107 / .4)', color: 'var(--text)' }}>
          El análisis de fotos necesita la IA activada en el servidor (no debe estar AI_PROVIDER=none). Mientras tanto, registra la comida a mano en el
          registro de alimentos.
        </div>
      )}
      <p className="small muted">
        El resultado es una <strong>estimación orientativa</strong>, no una medición. Podrás corregir alimentos y cantidades antes de guardar. La imagen se envía solo al
        proveedor de IA configurado y no se almacena.
      </p>
      {!items && (
        <div className="stack">
          <label className="btn" style={{ alignSelf: 'flex-start' }}>
            <Camera size={16} aria-hidden /> Elegir o hacer foto
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              capture="environment"
              className="sr-only"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                setError(null);
                try {
                  setPreview(await toDataUrl(file));
                } catch {
                  setError('No se pudo leer la imagen');
                }
              }}
            />
          </label>
          {preview && <img src={preview} alt="Vista previa de la comida" style={{ maxHeight: 260, objectFit: 'contain', borderRadius: 12, alignSelf: 'flex-start' }} />}
          <FormError message={error} />
          <Button variant="primary" disabled={!preview || !meta.data?.aiEnabled} loading={analyze.isPending} onClick={() => preview && analyze.mutate(preview)} style={{ alignSelf: 'flex-start' }}>
            Analizar
          </Button>
        </div>
      )}
      {items && (
        <div className="stack">
          <FormError message={error} />
          {items.length === 0 && <EmptyState title="No se han detectado alimentos" />}
          {items.map((it, i) => (
            <div key={i} className="form-grid foto-fila" style={{ gridTemplateColumns: 'minmax(0,2fr) repeat(5, minmax(0,1fr)) auto', alignItems: 'end' }}>
              <Field label="Alimento" value={it.name} onChange={(e) => setItem(i, 'name', e.target.value)} />
              <Field label="Gramos" type="number" min={0} value={it.grams} onChange={(e) => setItem(i, 'grams', e.target.value)} />
              <Field label="kcal/100" type="number" min={0} value={it.kcalPer100} onChange={(e) => setItem(i, 'kcalPer100', e.target.value)} />
              <Field label="P/100" type="number" min={0} value={it.proteinPer100} onChange={(e) => setItem(i, 'proteinPer100', e.target.value)} />
              <Field label="C/100" type="number" min={0} value={it.carbsPer100} onChange={(e) => setItem(i, 'carbsPer100', e.target.value)} />
              <Field label="G/100" type="number" min={0} value={it.fatPer100} onChange={(e) => setItem(i, 'fatPer100', e.target.value)} />
              <Button variant="ghost" icon aria-label={`Quitar ${it.name}`} onClick={() => setItems((xs) => xs!.filter((_, j) => j !== i))}>
                <Trash2 size={15} />
              </Button>
            </div>
          ))}
          <SelectField label="Guardar en" value={slot} onChange={(e) => setSlot(e.target.value as MealSlot)} className="" style={{ maxWidth: 220 }}>
            {SLOTS.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </SelectField>
        </div>
      )}
    </Modal>
  );
}
