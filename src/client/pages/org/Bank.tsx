import { useMemo, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, CalendarClock, FileUp, Landmark, Pencil, Plug, Plus, Receipt, Trash2, Wallet } from 'lucide-react';
import { accountSchema, scheduledOperationSchema, transactionSchema } from '@shared/schemas';
import { expensesByCategory, incomeVsExpense, parseCsv, sumExpenses } from '@shared/logic/finance';
import { addDays, isoWeekday, startOfMonth } from '@shared/time';
import type { Account, Transaction } from '@shared/types';
import { api, ApiError } from '../../lib/api';
import { useInvalidate, useList, useResourceMutations } from '../../lib/data';
import { useBalance } from '../../lib/derived';
import { usePrefs } from '../../lib/prefs';
import { Badge, Button, Card, DemoBadge, EmptyState, Field, FormError, Modal, OriginBadge, QueryState, SelectField } from '../../components/ui';
import { useToast } from '../../components/Toast';

const TYPE_LABEL: Record<Transaction['type'], string> = { ingreso: 'Ingreso', gasto: 'Gasto', transferencia: 'Transferencia interna' };

export function BankTab() {
  const prefs = usePrefs();
  const today = prefs.today();
  const { data: balance, accounts, queries } = useBalance();
  const txs = useList('transactions', { from: addDays(today, -365) });
  const scheduled = useList('scheduled', { from: today });
  const [accountDialog, setAccountDialog] = useState<{ account: Account | null } | null>(null);
  const [txDialog, setTxDialog] = useState(false);
  const [csvOpen, setCsvOpen] = useState(false);
  const [forecastOpen, setForecastOpen] = useState(false);

  return (
    <div className="grid">
      <Card className="col-4" title="Saldo total" icon={<Wallet size={18} />} tone="green" accent>
        <QueryState queries={queries}>
          {() => (
            <div className="stack">
              <p className="hero-number">{prefs.money(balance!.total)}</p>
              <ul className="list small">
                <li className="spread">
                  <span className="muted">Sincronizado</span>
                  <span className="num">{prefs.money(balance!.bySource.synced)}</span>
                </li>
                <li className="spread">
                  <span className="muted">Manual</span>
                  <span className="num">{prefs.money(balance!.bySource.manual)}</span>
                </li>
                <li className="spread">
                  <span className="row" style={{ gap: 6 }}>
                    <span className="muted">Demostración</span> <DemoBadge />
                  </span>
                  <span className="num">{prefs.money(balance!.bySource.demo)}</span>
                </li>
              </ul>
              {balance!.excluded.map((x) => (
                <p key={x.account.id} className="xsmall faint">
                  No sumada: {x.account.name} — {x.reason}.
                </p>
              ))}
            </div>
          )}
        </QueryState>
      </Card>

      <Card
        className="col-8"
        title="Cuentas"
        icon={<Landmark size={18} />}
        tone="green"
        actions={
          <Button size="sm" onClick={() => setAccountDialog({ account: null })}>
            <Plus size={14} aria-hidden /> Cuenta manual
          </Button>
        }
      >
        <QueryState queries={queries}>
          {() =>
            accounts!.length ? (
              <ul className="list">
                {accounts!.map((a) => (
                  <li key={a.id} className="list-item">
                    <div className="grow">
                      <p className="small" style={{ fontWeight: 600 }}>
                        {a.name}
                      </p>
                      <p className="xsmall faint">
                        {a.institution ?? 'Sin entidad'} · {a.type} · saldo a {prefs.dateShort(prefs.dateOf(a.balanceDate))}
                        {a.mirrorOfAccountId && ' · refleja otra cuenta'}
                        {!a.includeInTotal && ' · fuera del total'}
                      </p>
                    </div>
                    <span className="num" style={{ fontWeight: 600 }}>
                      {prefs.money(a.balance)}
                    </span>
                    {a.isDemo ? <DemoBadge /> : <Badge tone={a.balanceOrigin === 'synced' ? 'green' : undefined}>{a.balanceOrigin === 'synced' ? 'Sincronizado' : 'Manual'}</Badge>}
                    <Button size="sm" variant="ghost" icon aria-label={`Editar ${a.name}`} onClick={() => setAccountDialog({ account: a })}>
                      <Pencil size={14} />
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState title="Sin cuentas" action={<Button size="sm" onClick={() => setAccountDialog({ account: null })}>Añadir cuenta</Button>} />
            )
          }
        </QueryState>
      </Card>

      <SpendingCard className="col-5" txs={txs.data ?? []} loading={txs.isLoading} />
      <UpcomingCard className="col-7" scheduled={scheduled.data ?? []} accounts={accounts ?? []} onAdd={() => setForecastOpen(true)} />

      <TransactionsCard className="col-12" txs={txs.data ?? []} accounts={accounts ?? []} loading={txs.isLoading} onAdd={() => setTxDialog(true)} onImport={() => setCsvOpen(true)} />

      <Card className="col-12" title="Conexión bancaria" subtitle="Acceso de solo lectura mediante un proveedor regulado (PSD2)" icon={<Plug size={18} />} tone="orange">
        <p className="small muted">
          No hay ninguna cuenta bancaria conectada y la app nunca te pedirá credenciales del banco. La conexión real requiere elegir un proveedor de agregación autorizado
          (AISP), registrarte en él y dar tu consentimiento en la web de tu banco. Las opciones, costes y pasos están en <code>docs/INTEGRACIONES.md</code>. Mientras tanto,
          usa cuentas manuales y la importación CSV.
        </p>
      </Card>

      <AccountDialog open={accountDialog !== null} account={accountDialog?.account ?? null} accounts={accounts ?? []} onClose={() => setAccountDialog(null)} />
      <TransactionDialog open={txDialog} accounts={accounts ?? []} onClose={() => setTxDialog(false)} />
      <CsvDialog open={csvOpen} accounts={(accounts ?? []).filter((a) => !a.isDemo)} onClose={() => setCsvOpen(false)} />
      <ForecastDialog open={forecastOpen} accounts={accounts ?? []} onClose={() => setForecastOpen(false)} />
    </div>
  );
}

function SpendingCard({ className, txs, loading }: { className: string; txs: Transaction[]; loading: boolean }) {
  const prefs = usePrefs();
  const today = prefs.today();
  const weekStart = addDays(today, 1 - isoWeekday(today));
  const monthStart = startOfMonth(today);
  const month = incomeVsExpense(txs, monthStart, today);
  const cats = expensesByCategory(txs, monthStart, today).slice(0, 5);
  const includesDemo = txs.some((t) => t.isDemo && t.date >= monthStart);
  return (
    <Card className={className} title="Gastos e ingresos" subtitle="Sin transferencias internas ni operaciones pendientes" icon={<Receipt size={18} />} tone="red" actions={<DemoBadge show={includesDemo} />}>
      {loading ? null : (
        <div className="stack" style={{ gap: 16 }}>
          <div className="mini-stats">
            <div className="stat">
              <span className="stat-label">Hoy</span>
              <span className="stat-value">{prefs.money(sumExpenses(txs, today, today))}</span>
            </div>
            <div className="stat">
              <span className="stat-label">Esta semana</span>
              <span className="stat-value">{prefs.money(sumExpenses(txs, weekStart, today))}</span>
            </div>
            <div className="stat">
              <span className="stat-label">Este mes</span>
              <span className="stat-value">{prefs.money(sumExpenses(txs, monthStart, today))}</span>
            </div>
          </div>
          <div className="stack" style={{ gap: 6 }}>
            <div className="spread small">
              <span className="muted">Gastos sobre ingresos del mes</span>
              <strong className="num">{prefs.pct(month.expensePctOfIncome)}</strong>
            </div>
            <div className="split-bar" role="img" aria-label={`Ingresos ${prefs.money(month.income)}, gastos ${prefs.money(month.expense)}`}>
              <span style={{ width: `${Math.min(100, month.expensePctOfIncome ?? 0)}%`, background: 'var(--series-4)' }} />
              {month.expensePctOfIncome !== null && month.expensePctOfIncome < 100 && <span style={{ flex: 1, background: 'var(--series-1)' }} />}
            </div>
            <div className="legend">
              <span className="legend-item">
                <span className="legend-swatch" data-shape="bar" style={{ background: 'var(--series-4)' }} /> Gastos {prefs.money(month.expense)}
              </span>
              <span className="legend-item">
                <span className="legend-swatch" data-shape="bar" style={{ background: 'var(--series-1)' }} /> Margen sobre ingresos {prefs.money(month.income)}
              </span>
            </div>
            <p className="xsmall faint">
              {month.savingsPct === null ? 'Sin ingresos registrados este mes.' : `Ahorro del mes: ${prefs.pct(month.savingsPct)} de los ingresos.`}
              {month.expensePctOfIncome !== null && month.expensePctOfIncome > 90 && <span className="text-orange"> Atención: los gastos superan el 90 % de los ingresos.</span>}
            </p>
          </div>
          {cats.length > 0 && (
            <div className="stack" style={{ gap: 4 }}>
              <h3 className="xsmall muted">Principales categorías del mes</h3>
              {cats.map((c) => (
                <div key={c.category} className="spread small">
                  <span>{c.category}</span>
                  <span className="num">{prefs.money(c.amount)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

function UpcomingCard({ className, scheduled, accounts, onAdd }: { className: string; scheduled: import('@shared/types').ScheduledOperation[]; accounts: Account[]; onAdd: () => void }) {
  const prefs = usePrefs();
  const { remove } = useResourceMutations('scheduled');
  return (
    <Card
      className={className}
      title="Próximas operaciones conocidas"
      subtitle="Solo previsiones explícitas o datos de una fuente real"
      icon={<CalendarClock size={18} />}
      tone="orange"
      actions={
        <Button size="sm" onClick={onAdd}>
          <Plus size={14} aria-hidden /> Previsión
        </Button>
      }
    >
      {scheduled.length ? (
        <ul className="list">
          {scheduled.map((s) => (
            <li key={s.id} className="list-item">
              <span className="xsmall muted num" style={{ width: 56 }}>
                {prefs.dateShort(s.date)}
              </span>
              <div className="grow">
                <p className="small truncate">{s.description}</p>
                <p className="xsmall faint">
                  {s.category} · {accounts.find((a) => a.id === s.accountId)?.name ?? 'Sin cuenta'} · {s.source === 'forecast' ? 'Previsión manual' : s.source}
                </p>
              </div>
              <span className={`num small ${s.amount < 0 ? '' : 'text-green'}`}>{prefs.money(s.amount, { sign: true })}</span>
              <DemoBadge show={s.isDemo} />
              <Button size="sm" variant="ghost" icon aria-label={`Eliminar ${s.description}`} onClick={() => remove.mutate(s.id)}>
                <Trash2 size={14} />
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title="Sin operaciones previstas">Añade previsiones (recibos, nóminas) si quieres verlas aquí.</EmptyState>
      )}
    </Card>
  );
}

function TransactionsCard({ className, txs, accounts, loading, onAdd, onImport }: { className: string; txs: Transaction[]; accounts: Account[]; loading: boolean; onAdd: () => void; onImport: () => void }) {
  const prefs = usePrefs();
  const { remove } = useResourceMutations('transactions');
  const [f, setF] = useState({ accountId: '', type: '', category: '', from: '', to: '' });
  const categories = useMemo(() => [...new Set(txs.map((t) => t.category))].sort(), [txs]);
  const filtered = useMemo(
    () =>
      txs
        .filter(
          (t) =>
            (!f.accountId || t.accountId === f.accountId) &&
            (!f.type || (f.type === 'pendiente' ? t.status === 'pendiente' : t.type === f.type)) &&
            (!f.category || t.category === f.category) &&
            (!f.from || t.date >= f.from) &&
            (!f.to || t.date <= f.to),
        )
        .slice(0, 100),
    [txs, f],
  );
  const accName = (id: string) => accounts.find((a) => a.id === id)?.name ?? '—';
  const icon = (t: Transaction) =>
    t.type === 'transferencia' ? <ArrowLeftRight size={14} aria-label="Transferencia interna" /> : t.amount > 0 ? <ArrowDownLeft size={14} color="var(--green)" aria-label="Entrada" /> : <ArrowUpRight size={14} aria-label="Salida" />;

  return (
    <Card
      className={className}
      title="Transacciones recientes"
      icon={<Receipt size={18} />}
      actions={
        <>
          <Button size="sm" onClick={onImport}>
            <FileUp size={14} aria-hidden /> Importar
          </Button>
          <Button size="sm" variant="primary" onClick={onAdd}>
            <Plus size={14} aria-hidden /> Movimiento
          </Button>
        </>
      }
    >
      <div className="form-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }} role="search" aria-label="Filtrar transacciones">
        <SelectField label="Cuenta" value={f.accountId} onChange={(e) => setF({ ...f, accountId: e.target.value })}>
          <option value="">Todas</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </SelectField>
        <SelectField label="Tipo" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
          <option value="">Todos</option>
          <option value="ingreso">Ingresos</option>
          <option value="gasto">Gastos</option>
          <option value="transferencia">Transferencias internas</option>
          <option value="pendiente">Pendientes</option>
        </SelectField>
        <SelectField label="Categoría" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>
          <option value="">Todas</option>
          {categories.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </SelectField>
        <Field label="Desde" type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} />
        <Field label="Hasta" type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} />
      </div>
      {loading ? null : filtered.length ? (
        <div className="table-wrap tarjetas">
          <table className="table movimientos">
            <thead>
              <tr>
                <th>Fecha</th>
                <th>Descripción</th>
                <th>Categoría</th>
                <th>Cuenta</th>
                <th>Tipo</th>
                <th className="num">Importe</th>
                <th>
                  <span className="sr-only">Acciones</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((t) => (
                <tr key={t.id}>
                  <td className="num mov-fecha">{prefs.dateShort(t.date)}</td>
                  <td className="mov-desc">
                    <span className="row" style={{ gap: 6 }}>
                      {icon(t)} {t.description}
                    </span>
                  </td>
                  <td className="mov-cat">{t.category}</td>
                  <td className="muted mov-cuenta">{accName(t.accountId)}</td>
                  <td className="mov-tipo">
                    <span className="row-wrap" style={{ gap: 4 }}>
                      <span className="small">{TYPE_LABEL[t.type]}</span>
                      {t.status === 'pendiente' && <Badge tone="orange">Pendiente</Badge>}
                      <OriginBadge origin={t.origin} isDemo={t.isDemo} />
                    </span>
                  </td>
                  <td className={`num mov-importe ${t.amount > 0 && t.type !== 'transferencia' ? 'text-green' : ''}`}>{prefs.money(t.amount, { sign: true })}</td>
                  <td className="mov-borrar">
                    <Button size="sm" variant="ghost" icon aria-label={`Eliminar ${t.description}`} onClick={() => window.confirm('¿Eliminar este movimiento?') && remove.mutate(t.id)}>
                      <Trash2 size={14} />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState title="No hay movimientos con estos filtros" />
      )}
    </Card>
  );
}

function AccountDialog({ open, account, accounts, onClose }: { open: boolean; account: Account | null; accounts: Account[]; onClose: () => void }) {
  const prefs = usePrefs();
  const { create, update, remove } = useResourceMutations('accounts');
  const [f, setF] = useState({ name: '', institution: '', type: 'corriente', balance: '', includeInTotal: true, mirrorOfAccountId: '' });
  const [error, setError] = useState<string | null>(null);
  const [init, setInit] = useState<string | null | undefined>(undefined);
  const key = open ? (account?.id ?? null) : undefined;
  if (key !== init) {
    setInit(key);
    setError(null);
    setF(
      account
        ? { name: account.name, institution: account.institution ?? '', type: account.type, balance: String(account.balance), includeInTotal: account.includeInTotal, mirrorOfAccountId: account.mirrorOfAccountId ?? '' }
        : { name: '', institution: '', type: 'corriente', balance: '', includeInTotal: true, mirrorOfAccountId: '' },
    );
  }
  const save = async () => {
    const payload = {
      name: f.name,
      institution: f.institution || null,
      type: f.type,
      currency: account?.currency ?? prefs.settings.currency,
      balance: Number(f.balance.replace(',', '.')),
      balanceDate: new Date().toISOString(),
      includeInTotal: f.includeInTotal,
      mirrorOfAccountId: f.mirrorOfAccountId || null,
    };
    const r = accountSchema.safeParse(payload);
    if (!r.success || f.balance.trim() === '') return setError(r.success ? 'Indica el saldo' : (r.error.issues[0]?.message ?? 'Datos no válidos'));
    try {
      if (account) await update.mutateAsync({ id: account.id, data: payload });
      else await create.mutateAsync(payload);
      onClose();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        <span className="row">
          {account ? 'Editar cuenta' : 'Nueva cuenta manual'} <DemoBadge show={account?.isDemo} />
        </span>
      }
      footer={
        <>
          {account && (
            <Button
              variant="danger"
              style={{ marginRight: 'auto' }}
              onClick={async () => {
                if (!window.confirm('¿Eliminar la cuenta y sus movimientos?')) return;
                await remove.mutateAsync(account.id);
                onClose();
              }}
            >
              Eliminar
            </Button>
          )}
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" onClick={save}>
            Guardar
          </Button>
        </>
      }
    >
      <FormError message={error} />
      <p className="small muted">Saldo introducido manualmente. No se solicitan ni guardan credenciales bancarias.</p>
      <div className="form-grid">
        <Field className="full" label="Nombre" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <Field label="Entidad (opcional)" value={f.institution} onChange={(e) => setF({ ...f, institution: e.target.value })} />
        <SelectField label="Tipo" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
          <option value="corriente">Corriente</option>
          <option value="ahorro">Ahorro</option>
          <option value="tarjeta">Tarjeta</option>
          <option value="inversion">Inversión</option>
          <option value="efectivo">Efectivo</option>
        </SelectField>
        <Field label={`Saldo actual (${account?.currency ?? prefs.settings.currency})`} inputMode="decimal" value={f.balance} onChange={(e) => setF({ ...f, balance: e.target.value })} />
        <SelectField label="Refleja el dinero de" value={f.mirrorOfAccountId} onChange={(e) => setF({ ...f, mirrorOfAccountId: e.target.value })} hint="Para no sumar dos veces una tarjeta ligada a una cuenta">
          <option value="">Ninguna (dinero propio)</option>
          {accounts
            .filter((a) => a.id !== account?.id)
            .map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
        </SelectField>
        <label className="checkbox full">
          <input type="checkbox" checked={f.includeInTotal} onChange={(e) => setF({ ...f, includeInTotal: e.target.checked })} /> Incluir en el saldo total
        </label>
      </div>
    </Modal>
  );
}

function TransactionDialog({ open, accounts, onClose }: { open: boolean; accounts: Account[]; onClose: () => void }) {
  const prefs = usePrefs();
  const { create } = useResourceMutations('transactions');
  const [f, setF] = useState({ accountId: '', date: prefs.today(), amount: '', description: '', category: '', type: 'gasto', status: 'confirmada' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = async () => {
    const raw = Math.abs(Number(f.amount.replace(',', '.')));
    const amount = f.type === 'gasto' ? -raw : raw;
    const payload = { accountId: f.accountId, date: f.date, amount, description: f.description, category: f.category || (f.type === 'transferencia' ? 'Transferencia' : ''), type: f.type, status: f.status, transferGroupId: null };
    const r = transactionSchema.safeParse(payload);
    if (!r.success) return setErrors(Object.fromEntries(r.error.issues.map((i) => [i.path.join('.'), i.message])));
    try {
      await create.mutateAsync(payload);
      setErrors({});
      onClose();
    } catch (e) {
      setErrors(e instanceof ApiError ? { ...e.fields, _: e.message } : { _: (e as Error).message });
    }
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Nuevo movimiento"
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" onClick={save}>
            Guardar
          </Button>
        </>
      }
    >
      <FormError message={errors._} />
      <div className="form-grid">
        <SelectField label="Cuenta" value={f.accountId} error={errors.accountId} onChange={(e) => setF({ ...f, accountId: e.target.value })}>
          <option value="">Elige…</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
              {a.isDemo ? ' (demo)' : ''}
            </option>
          ))}
        </SelectField>
        <SelectField label="Tipo" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
          <option value="gasto">Gasto</option>
          <option value="ingreso">Ingreso</option>
          <option value="transferencia">Transferencia interna</option>
        </SelectField>
        <Field label="Fecha" type="date" value={f.date} error={errors.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
        <Field label="Importe" inputMode="decimal" value={f.amount} error={errors.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} hint={f.type === 'transferencia' ? 'Positivo = entra en esta cuenta' : 'Sin signo'} />
        <Field className="full" label="Descripción" value={f.description} error={errors.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
        <Field label="Categoría" value={f.category} error={errors.category} onChange={(e) => setF({ ...f, category: e.target.value })} />
        <SelectField label="Estado" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
          <option value="confirmada">Confirmada</option>
          <option value="pendiente">Pendiente</option>
        </SelectField>
      </div>
      {f.type === 'transferencia' && <p className="xsmall faint">Las transferencias entre cuentas propias no cuentan como ingreso ni gasto.</p>}
    </Modal>
  );
}

function ForecastDialog({ open, accounts, onClose }: { open: boolean; accounts: Account[]; onClose: () => void }) {
  const prefs = usePrefs();
  const { create } = useResourceMutations('scheduled');
  const [f, setF] = useState({ accountId: '', date: addDays(prefs.today(), 7), amount: '', description: '', category: '' });
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    const payload = { accountId: f.accountId || null, date: f.date, amount: Number(f.amount.replace(',', '.')), description: f.description, category: f.category || 'Otros', source: 'forecast' };
    const r = scheduledOperationSchema.safeParse(payload);
    if (!r.success || !f.amount) return setError(r.success ? 'Indica el importe' : (r.error.issues[0]?.message ?? 'Datos no válidos'));
    try {
      await create.mutateAsync(payload);
      onClose();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Nueva previsión"
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" onClick={save}>
            Guardar
          </Button>
        </>
      }
    >
      <FormError message={error} />
      <div className="form-grid">
        <Field label="Fecha prevista" type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
        <Field label="Importe (negativo = pago)" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} />
        <Field className="full" label="Descripción" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
        <Field label="Categoría" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} />
        <SelectField label="Cuenta" value={f.accountId} onChange={(e) => setF({ ...f, accountId: e.target.value })}>
          <option value="">Sin cuenta</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </SelectField>
      </div>
    </Modal>
  );
}

interface ImportResult {
  imported: number;
  valid: number;
  duplicates: number;
  errors: { row: number; message: string }[];
  preview: { date: string; amount: number; description: string; category: string }[];
  /** Solo en el Excel de BBVA. */
  transfersLinked?: number;
  balance?: { amount: number; date: string } | null;
  /** Solo en el Excel de BBVA: movimientos que ya se apuntaron desde el iPhone. */
  yaApuntados?: { clave: string; date: string; amount: number; description: string; iphone: { date: string; description: string } }[];
}

async function toBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function CsvDialog({ open, accounts, onClose }: { open: boolean; accounts: Account[]; onClose: () => void }) {
  const prefs = usePrefs();
  const invalidate = useInvalidate();
  const toast = useToast();
  const [csv, setCsv] = useState('');
  /** Excel de BBVA en base64 (se usa en lugar del CSV y no necesita elegir columnas). */
  const [xlsx, setXlsx] = useState<string | null>(null);
  const [accountId, setAccountId] = useState('');
  const [hasHeader, setHasHeader] = useState(true);
  const [dateFormat, setDateFormat] = useState<'YYYY-MM-DD' | 'DD/MM/YYYY' | 'MM/DD/YYYY'>('DD/MM/YYYY');
  const [mapping, setMapping] = useState({ date: 0, description: 1, amount: 2, category: null as number | null });
  const [result, setResult] = useState<ImportResult | null>(null);
  const [mode, setMode] = useState<'preview' | 'done'>('preview');
  /** Coincidencias con el iPhone que el usuario dice que NO son el mismo movimiento. */
  const [noEmparejar, setNoEmparejar] = useState<string[]>([]);
  const rows = useMemo(() => (csv ? parseCsv(csv).slice(0, 4) : []), [csv]);
  const header = rows[0] ?? [];
  const cols = header.map((h, i) => ({ i, label: hasHeader ? h || `Columna ${i + 1}` : `Columna ${i + 1}` }));
  const run = useMutation({
    mutationFn: (dryRun: boolean) =>
      xlsx
        ? api.post<ImportResult>(`/finance/import-bbva${dryRun ? '?dryRun=true' : ''}`, { accountId, file: xlsx, noEmparejar: dryRun ? [] : noEmparejar })
        : api.post<ImportResult>(`/finance/import-csv${dryRun ? '?dryRun=true' : ''}`, { accountId, csv, mapping, hasHeader, dateFormat }),
    onSuccess: (r, dryRun) => {
      setResult(r);
      if (dryRun) setNoEmparejar([]);
      if (!dryRun) {
        setMode('done');
        invalidate('transactions', 'accounts');
        toast.show(`${r.imported} movimientos importados (${r.duplicates} duplicados omitidos)`, 'success');
      }
    },
    onError: (e: Error) => toast.show(e.message, 'error'),
  });
  const close = () => {
    setCsv('');
    setXlsx(null);
    setResult(null);
    setNoEmparejar([]);
    setMode('preview');
    onClose();
  };
  return (
    <Modal
      open={open}
      onClose={close}
      wide
      title="Importar movimientos"
      footer={
        mode === 'done' ? (
          <Button variant="primary" onClick={close}>
            Cerrar
          </Button>
        ) : (
          <>
            <Button onClick={close}>Cancelar</Button>
            <Button disabled={(!csv && !xlsx) || !accountId} onClick={() => run.mutate(true)} loading={run.isPending && run.variables === true}>
              Previsualizar
            </Button>
            <Button variant="primary" disabled={!result || !(result.valid + noEmparejar.length)} onClick={() => run.mutate(false)} loading={run.isPending && run.variables === false}>
              Importar {result ? result.valid + noEmparejar.length : ''}
            </Button>
          </>
        )
      }
    >
      {accounts.length === 0 ? (
        <EmptyState title="Primero crea una cuenta real">La importación no se mezcla con las cuentas de demostración.</EmptyState>
      ) : (
        <>
          <p className="small muted">
            Sube el Excel de «Últimos movimientos» de BBVA (se reconoce solo) o un CSV de cualquier banco. El archivo se procesa en tu servidor local. Las reimportaciones no duplican movimientos ya importados.
          </p>
          <div className="form-grid">
            <SelectField
              label="Cuenta de destino"
              value={accountId}
              onChange={(e) => {
                setAccountId(e.target.value);
                setResult(null);
              }}
            >
              <option value="">Elige…</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </SelectField>
            <div className="field">
              <label htmlFor="csv-file">Archivo (Excel de BBVA o CSV)</label>
              <input
                id="csv-file"
                type="file"
                accept=".csv,text/csv,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                className="input"
                style={{ paddingTop: 8 }}
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  if (file.size > 2_000_000) return toast.show('El archivo supera 2 MB', 'error');
                  if (/\.xlsx$/i.test(file.name)) {
                    setXlsx(await toBase64(file));
                    setCsv('');
                  } else {
                    setCsv(await file.text());
                    setXlsx(null);
                  }
                  setResult(null);
                }}
              />
            </div>
          </div>
          {rows.length > 0 && (
            <>
              <div className="form-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
                {(['date', 'description', 'amount'] as const).map((k) => (
                  <SelectField key={k} label={{ date: 'Columna fecha', description: 'Columna descripción', amount: 'Columna importe' }[k]} value={mapping[k]} onChange={(e) => setMapping({ ...mapping, [k]: Number(e.target.value) })}>
                    {cols.map((c) => (
                      <option key={c.i} value={c.i}>
                        {c.label}
                      </option>
                    ))}
                  </SelectField>
                ))}
                <SelectField label="Columna categoría" value={mapping.category ?? ''} onChange={(e) => setMapping({ ...mapping, category: e.target.value === '' ? null : Number(e.target.value) })}>
                  <option value="">Ninguna</option>
                  {cols.map((c) => (
                    <option key={c.i} value={c.i}>
                      {c.label}
                    </option>
                  ))}
                </SelectField>
                <SelectField label="Formato de fecha" value={dateFormat} onChange={(e) => setDateFormat(e.target.value as typeof dateFormat)}>
                  <option value="DD/MM/YYYY">DD/MM/AAAA</option>
                  <option value="YYYY-MM-DD">AAAA-MM-DD</option>
                  <option value="MM/DD/YYYY">MM/DD/AAAA</option>
                </SelectField>
              </div>
              <label className="checkbox">
                <input type="checkbox" checked={hasHeader} onChange={(e) => setHasHeader(e.target.checked)} /> La primera fila es la cabecera
              </label>
            </>
          )}
          {result && (
            <div className="stack">
              <div className="row-wrap small">
                <Badge tone="green">{result.valid} válidos</Badge>
                <Badge>{result.duplicates} duplicados</Badge>
                <Badge tone={result.errors.length ? 'red' : undefined}>{result.errors.length} con errores</Badge>
                {mode === 'done' && <Badge tone="green">{result.imported} importados</Badge>}
                {mode === 'done' && !!result.transfersLinked && <Badge>{result.transfersLinked} traspasos entre tus cuentas enlazados</Badge>}
                {mode === 'done' && result.balance && (
                  <Badge>
                    Saldo actualizado: {prefs.money(result.balance.amount)} ({prefs.dateShort(result.balance.date)})
                  </Badge>
                )}
              </div>
              {result.preview.length > 0 && (
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Fecha</th>
                        <th>Descripción</th>
                        <th>Categoría</th>
                        <th className="num">Importe</th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.preview.map((p, i) => (
                        <tr key={i}>
                          <td>{prefs.dateShort(p.date)}</td>
                          <td>{p.description}</td>
                          <td>{p.category}</td>
                          <td className="num">{prefs.money(p.amount, { sign: true })}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {mode === 'preview' && !!result.yaApuntados?.length && (
                <div className="stack">
                  <p className="small">
                    <strong>Ya apuntados desde el iPhone</strong> · no se añaden otra vez. Desmarca los que sean otro movimiento distinto.
                  </p>
                  {result.yaApuntados.map((y) => (
                    <label key={y.clave} className="checkbox small">
                      <input
                        type="checkbox"
                        checked={!noEmparejar.includes(y.clave)}
                        onChange={(e) => setNoEmparejar(e.target.checked ? noEmparejar.filter((k) => k !== y.clave) : [...noEmparejar, y.clave])}
                      />{' '}
                      {prefs.dateShort(y.date)} · {y.description} · {prefs.money(y.amount, { sign: true })} = iPhone: {y.iphone.description} ({prefs.dateShort(y.iphone.date)})
                    </label>
                  ))}
                </div>
              )}
              {mode === 'done' && !!result.yaApuntados?.length && <Badge>{result.yaApuntados.length} ya apuntados desde el iPhone (no duplicados)</Badge>}
              {result.errors.slice(0, 5).map((e) => (
                <p key={e.row} className="xsmall text-red">
                  Fila {e.row}: {e.message}
                </p>
              ))}
            </div>
          )}
        </>
      )}
    </Modal>
  );
}

