/**
 * Metas e reserva.
 *
 * A pergunta que trouxe você até aqui: quanto guardar por mês. A tela responde
 * em três camadas — o diagnóstico (onde você está), a fila (para onde mandar o
 * dinheiro) e as metas (o que você quer comprar).
 *
 * Um limite que a tela respeita: ela diz **quanto separar**, nunca **onde
 * investir**.
 */
import { useEffect, useMemo, useState } from 'react';
import { Flag, Pencil, Plus, ShieldCheck, Trash2, X } from 'lucide-react';
import { api, BRL, type Goal, type Plan } from '../api.ts';
import { Badge, Button, Card, Empty, ErrorBox, Input, Select, Skeleton, useToast } from '../components/ui.tsx';
import { CategoryIcon, DEFAULT_COLOR, ICON_GROUPS, PALETTE } from '../components/CategoryIcon.tsx';
import { Metric, MetricStrip, pct } from '../components/MetricStrip.tsx';
import { useAppState } from '../AppState.tsx';

/** Faixas da taxa de poupança, com a leitura de cada uma. */
function readSavingsRate(rate: number): { label: string; tone: 'income' | 'warn' | 'expense' } {
  if (rate <= 0) return { label: 'Nada separado', tone: 'expense' };
  if (rate < 0.1) return { label: 'Guardando pouco', tone: 'expense' };
  if (rate < 0.2) return { label: 'Construindo devagar', tone: 'warn' };
  if (rate < 0.3) return { label: 'Na meta do 50/30/20', tone: 'income' };
  return { label: 'Acelerado', tone: 'income' };
}

export default function Goals() {
  const { mode } = useAppState();
  const [data, setData] = useState<Plan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Goal | 'goal' | 'reserve' | null>(null);
  const { push } = useToast();

  const load = () =>
    api
      .plan(mode)
      .then(setData)
      .catch((e) => setError(e.message));

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  if (error) return <ErrorBox message={error} onRetry={load} />;
  if (!data) return <Skeleton className="h-96" />;

  const { indicators: ind, reserve, suggestion, balances } = data;
  const metas = data.goals.filter((g) => g.kind === 'goal');
  const leitura = readSavingsRate(ind.savingsRate.avg3);

  return (
    <div className="space-y-5">
      {/* ---- Diagnóstico: onde você está ---------------------------------- */}
      <MetricStrip>
        <Metric
          label="Taxa de poupança"
          value={pct(ind.savingsRate.avg3)}
          tone={leitura.tone}
          fill={Math.max(ind.savingsRate.avg3, 0) / 0.3}
          reference={{ at: 0.2 / 0.3, label: 'meta de 20%' }}
          sub={
            <>
              <span className="block">
                {leitura.label} · {BRL.format(ind.savedMonthly)}/mês separados, média de 3 meses
              </span>
              {/* A sobra ao lado do aporte: uma mede capacidade, a outra
                  decisão, e a distância entre elas é o que dá para mudar. */}
              <span className="block" title="Renda menos despesa. Dinheiro parado na conta corrente conta aqui.">
                sobra {pct(ind.surplusRate.avg3)}
                {ind.savingsRate.trend !== 0 && (
                  <span className={ind.savingsRate.trend > 0 ? 'text-income' : 'text-expense'}>
                    {' '}· {ind.savingsRate.trend > 0 ? '▲' : '▼'} {pct(Math.abs(ind.savingsRate.trend))} vs. 3 meses antes
                  </span>
                )}
              </span>
            </>
          }
        />
        <Metric
          label="Renda típica"
          value={BRL.format(ind.incomeMedian)}
          tone="income"
          sub={`Mediana de ${ind.monthsUsed} meses · variação ${pct(ind.incomeVolatility)}`}
        />
        <Metric
          label="Custo de vida"
          value={BRL.format(ind.expenseMonthly)}
          tone="expense"
          sub={`${BRL.format(ind.costPerDay)} por dia · essencial ${BRL.format(ind.essentialMonthly)}`}
        />
        <Metric
          emphasis
          label="Autonomia"
          value={reserve.saved > 0 ? `${reserve.autonomyMonths.toFixed(1)} meses` : '—'}
          tone={reserve.autonomyMonths >= 6 ? 'income' : reserve.autonomyMonths >= 3 ? 'warn' : 'expense'}
          fill={reserve.autonomyMonths / 12}
          reference={{ at: 6 / 12, label: '6 meses' }}
          sub={
            reserve.saved > 0
              ? `${BRL.format(reserve.saved)} guardados · referência 3 a 6 meses`
              : 'Informe quanto você já tem guardado'
          }
        />
        {/* Quando a sobra é negativa, o número mostrado é o negativo. Um
            zero maquiado aqui esconderia exatamente o que precisa ser visto. */}
        <Metric
          emphasis
          label={suggestion.available < 0 ? 'Falta todo mês' : 'Dá para separar'}
          value={BRL.format(Math.abs(suggestion.available))}
          tone={
            suggestion.available < 0
              ? 'expense'
              : suggestion.available >= suggestion.target
                ? 'income'
                : 'warn'
          }
          fill={suggestion.target > 0 ? Math.max(suggestion.available, 0) / suggestion.target : 0}
          reference={{ at: 1, label: 'meta de 20%' }}
          sub={
            suggestion.available < 0
              ? `Média de 3 meses. Antes de guardar, o buraco precisa fechar.`
              : `Sobra média de 3 meses · a meta de 20% seria ${BRL.format(suggestion.target)}`
          }
        />
        <Metric
          emphasis
          label="Em conta hoje"
          value={BRL.format(balances.accounts)}
          tone={balances.accounts >= 0 ? 'neutral' : 'expense'}
          sub={`${BRL.format(balances.cards)} em faturas de cartão em aberto`}
        />
      </MetricStrip>

      {ind.incomeUncategorized.share > 0.1 && (
        <p className="rounded-[var(--radius-control)] border border-warn/30 bg-warn-soft px-4 py-2.5 text-sm text-warn">
          <strong className="mono">{BRL.format(ind.incomeUncategorized.amount)}</strong> da sua renda
          dos últimos 12 meses ({pct(ind.incomeUncategorized.share)}) está sem categoria. Se parte
          disso for reembolso e não renda, a taxa de poupança e o 50/30/20 acima estão{' '}
          <strong>otimistas</strong> — a renda é o denominador dos dois.
        </p>
      )}

      {ind.monthsUsed < 6 && (
        <p className="rounded-[var(--radius-control)] border border-warn/30 bg-warn-soft px-4 py-2.5 text-sm text-warn">
          Só {ind.monthsUsed} meses fechados de histórico. Os números acima existem, mas ainda são
          frágeis — a mediana fica confiável com uns 6 meses.
        </p>
      )}

      <div className="grid gap-5 lg:grid-cols-2 [&>*]:min-w-0">
        {/* ---- Reserva ---------------------------------------------------- */}
        <Card
          title={
            <span className="inline-flex items-center gap-2">
              <ShieldCheck className="size-4 text-savings" aria-hidden />
              Reserva de emergência
            </span>
          }
          action={
            reserve.goal ? (
              <Button size="sm" variant="ghost" onClick={() => setEditing(reserve.goal!)}>
                <Pencil className="size-3.5" aria-hidden />
                Ajustar
              </Button>
            ) : (
              <Button size="sm" onClick={() => setEditing('reserve')}>
                <Plus className="size-3.5" aria-hidden />
                Criar
              </Button>
            )
          }
        >
          {!reserve.goal ? (
            <Empty title="Você ainda não disse quanto tem guardado">
              O app sabe quanto você gasta ({BRL.format(reserve.essentialMonthly)}/mês de essencial),
              mas não sabe quanto já existe de reserva — saldo em conta não é reserva. Informe o
              valor e a autonomia passa a ser calculada em todo o painel.
            </Empty>
          ) : (
            <div className="space-y-4">
              <div>
                <div className="flex items-baseline justify-between">
                  <span className="text-2xl font-semibold mono">{BRL.format(reserve.saved)}</span>
                  <span className="text-sm text-ink-3 mono">
                    de {BRL.format(reserve.goal.target)} ({reserve.goal.reserve_months} meses)
                  </span>
                </div>
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-surface-2">
                  <div
                    className="h-full rounded-full bg-savings transition-[width] duration-300"
                    style={{ width: `${Math.min(reserve.goal.progress, 1) * 100}%` }}
                  />
                </div>
              </div>

              {/* Os três degraus da referência consolidada de 3 a 6 meses. */}
              <table className="w-full text-sm">
                <tbody>
                  {reserve.tiers.map((t) => {
                    const atingido = reserve.saved >= t.amount;
                    return (
                      <tr key={t.months} className="border-b border-line/60 last:border-0">
                        <td className="py-1.5 text-ink-2">{t.months} meses</td>
                        <td className="py-1.5 text-right mono">{BRL.format(t.amount)}</td>
                        <td className="py-1.5 pl-3 text-right">
                          {atingido ? (
                            <Badge tone="income">atingido</Badge>
                          ) : (
                            <span className="text-xs text-ink-3 mono">
                              faltam {BRL.format(t.amount - reserve.saved)}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>

              {suggestion.available > 0 && reserve.goal.missing > 0 && (
                <p className="text-xs text-ink-3">
                  No ritmo atual de {BRL.format(suggestion.available)}/mês, você fecha os{' '}
                  {reserve.goal.reserve_months} meses em{' '}
                  <strong className="mono text-ink">
                    {Math.ceil(reserve.goal.missing / suggestion.available)}
                  </strong>{' '}
                  meses.
                </p>
              )}
            </div>
          )}
        </Card>

        {/* ---- A fila ----------------------------------------------------- */}
        <Card title="Para onde mandar o dinheiro">
          {suggestion.queue.length === 0 ? (
            <Empty>Sem metas em aberto. Crie uma reserva ou uma meta para ver a fila.</Empty>
          ) : (
            <>
              <p className="mb-3 text-xs text-ink-3">
                Em ordem. O piso de 3 meses de reserva vem antes de qualquer meta — não por moral,
                mas porque sem ele um imprevisto vira parcela, e a parcela come a meta de qualquer
                jeito.
              </p>
              <ol className="space-y-2.5">
                {suggestion.queue.map((q, i) => (
                  <li key={`${q.goalId}-${i}`} className="flex items-start gap-3 text-sm">
                    <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-surface-2 text-[11px] font-semibold mono text-ink-2">
                      {i + 1}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{q.label}</span>
                      <span className="block text-xs text-ink-3">{q.why}</span>
                    </span>
                    <span className="shrink-0 text-right mono font-medium">{BRL.format(q.amount)}</span>
                  </li>
                ))}
              </ol>
              {suggestion.committed > suggestion.available && (
                <p className="mt-4 rounded-[var(--radius-control)] border border-expense/30 bg-expense-soft px-3 py-2 text-xs text-expense">
                  Os aportes com prazo somam {BRL.format(suggestion.committed)}/mês e sobram{' '}
                  {BRL.format(Math.max(suggestion.available, 0))}. Alguma data vai ter que ceder — ou
                  o gasto.
                </p>
              )}
            </>
          )}
        </Card>
      </div>

      {/* ---- Metas -------------------------------------------------------- */}
      <Card
        title="Metas"
        action={
          <Button size="sm" onClick={() => setEditing('goal')}>
            <Plus className="size-3.5" aria-hidden />
            Nova meta
          </Button>
        }
        bodyClass={metas.length === 0 ? 'p-5' : 'p-0'}
      >
        {metas.length === 0 ? (
          <Empty title="Nenhuma meta ainda">
            Uma viagem, um carro, uma troca de celular. Com valor e data, o app diz o aporte mensal
            e se você está no ritmo.
          </Empty>
        ) : (
          <ul>
            {metas.map((g) => (
              <GoalRow key={g.id} goal={g} onEdit={() => setEditing(g)} />
            ))}
          </ul>
        )}
      </Card>

      {/* ---- Como os números saem ---------------------------------------- */}
      <Card title="Como esses números saem">
        <div className="grid gap-4 text-xs leading-relaxed text-ink-2 sm:grid-cols-2">
          <p>
            <strong className="text-ink">Taxa de poupança</strong> = o que você{' '}
            <em>separou</em> ÷ renda — a soma dos lançamentos do tipo poupança, não a diferença
            entre o que entrou e o que saiu. Dinheiro que sobrou e ficou na conta corrente não
            conta: ele está esperando virar gasto. É o indicador mais previsível de independência
            financeira, porque quem poupa mais guarda mais <em>e</em> precisa de menos — as duas
            pontas se movem juntas. Por isso pesa mais que o tamanho do salário.
          </p>
          <p>
            <strong className="text-ink">Autonomia</strong> = reserva ÷ gasto essencial mensal.
            Quantos meses você viveria se a renda parasse hoje. A referência consolidada é de 3 a 6
            meses; renda variável como a sua pede a ponta de cima.
          </p>
          <p>
            <strong className="text-ink">Essencial × desejo × poupança</strong> hoje está em{' '}
            <span className="mono">{pct(ind.split.essential)}</span> ·{' '}
            <span className="mono">{pct(ind.split.discretionary)}</span> ·{' '}
            <span className="mono">{pct(ind.split.savings)}</span>, contra os 50/30/20 do método. O
            cálculo usa a <em>renda mediana</em> dos últimos {ind.monthsUsed} meses, não a do mês —
            a regra crua não sobrevive a uma renda que varia {pct(ind.incomeVolatility)}.
          </p>
          <p>
            <strong className="text-ink">Mediana, não média</strong>, em tudo que vira alvo: um mês
            com uma compra grande não pode mudar o tamanho da sua reserva. E só entram{' '}
            <strong className="text-ink">meses fechados</strong> — o mês corrente está pela metade.
          </p>
        </div>
        <p className="mt-4 border-t border-line pt-3 text-xs text-ink-3">
          O app calcula <strong>quanto separar</strong>. Ele não diz <strong>onde investir</strong> —
          isso exige habilitação profissional que nem ele nem eu temos.
        </p>
      </Card>

      {editing && (
        <GoalEditor
          goal={typeof editing === 'string' ? null : editing}
          kind={typeof editing === 'string' ? editing : editing.kind}
          essentialMonthly={reserve.essentialMonthly}
          onClose={() => setEditing(null)}
          onSaved={(msg) => {
            setEditing(null);
            load();
            push(msg);
          }}
        />
      )}
    </div>
  );
}

const PACE_TONE = {
  adiantado: 'income',
  'no ritmo': 'savings',
  atrasado: 'expense',
  'sem prazo': 'neutral',
  concluída: 'income',
} as const;

function GoalRow({ goal, onEdit }: { goal: Goal; onEdit: () => void }) {
  const cor = goal.color ?? DEFAULT_COLOR;
  return (
    <li className="group flex items-center gap-3 border-b border-line/60 px-5 py-3 last:border-0 hover:bg-surface-2">
      <span aria-hidden className="h-9 w-[3px] shrink-0 rounded-sm" style={{ background: cor }} />
      <CategoryIcon icon={goal.icon} color={cor} className="size-4" />

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <button onClick={onEdit} className="truncate text-left text-sm font-medium cursor-pointer group-hover:underline">
            {goal.name}
          </button>
          {goal.priority === 1 && (
            <Flag className="size-3 shrink-0 text-warn" aria-label="Prioritária" />
          )}
          <Badge tone={PACE_TONE[goal.pace]}>{goal.pace}</Badge>
        </div>
        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-2">
          <div
            className="h-full rounded-full transition-[width] duration-300"
            style={{ width: `${goal.progress * 100}%`, background: cor }}
          />
        </div>
        <div className="mt-1 flex flex-wrap gap-x-3 text-[11px] text-ink-3">
          <span className="mono">
            {BRL.format(goal.saved_amount)} de {BRL.format(goal.target)}
          </span>
          {goal.target_date && (
            <span className="mono">
              {goal.monthsLeft} {goal.monthsLeft === 1 ? 'mês' : 'meses'} até{' '}
              {goal.target_date.slice(0, 7).split('-').reverse().join('/')}
            </span>
          )}
        </div>
      </div>

      <div className="shrink-0 text-right">
        {goal.monthlyNeeded != null ? (
          <>
            <span className="block mono font-semibold">{BRL.format(goal.monthlyNeeded)}</span>
            <span className="block text-[11px] text-ink-3">por mês</span>
          </>
        ) : (
          <span className="block text-[11px] text-ink-3">sem prazo</span>
        )}
      </div>

      <button
        onClick={onEdit}
        aria-label={`Editar ${goal.name}`}
        className="shrink-0 cursor-pointer rounded p-1 text-ink-3 opacity-0 transition-opacity hover:bg-surface hover:text-ink group-hover:opacity-100"
      >
        <Pencil className="size-3.5" aria-hidden />
      </button>
    </li>
  );
}

/* ------------------------------------------------------------------ *
 * Editor
 * ------------------------------------------------------------------ */

function GoalEditor({
  goal,
  kind,
  essentialMonthly,
  onClose,
  onSaved,
}: {
  goal: Goal | null;
  kind: 'reserve' | 'goal';
  essentialMonthly: number;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [name, setName] = useState(goal?.name ?? (kind === 'reserve' ? 'Reserva de emergência' : ''));
  const [target, setTarget] = useState(goal?.target_amount ? String(goal.target_amount) : '');
  const [months, setMonths] = useState(String(goal?.reserve_months ?? 6));
  const [date, setDate] = useState(goal?.target_date ?? '');
  const [saved, setSaved] = useState(String(goal?.saved_amount ?? 0));
  const [priority, setPriority] = useState(goal?.priority === 1);
  const [color, setColor] = useState(goal?.color ?? (kind === 'reserve' ? '#1971c2' : DEFAULT_COLOR));
  const [icon, setIcon] = useState<string | null>(goal?.icon ?? (kind === 'reserve' ? 'shield' : null));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const alvo = useMemo(
    () => (kind === 'reserve' ? essentialMonthly * Number(months || 0) : Number(target || 0)),
    [kind, essentialMonthly, months, target],
  );

  async function submit() {
    if (!name.trim()) return setErr('Dê um nome.');
    if (kind === 'goal' && !(Number(target) > 0)) return setErr('Informe o valor alvo.');
    setBusy(true);
    setErr(null);

    const body = {
      name: name.trim(),
      kind,
      targetAmount: kind === 'goal' ? Number(target) : null,
      reserveMonths: kind === 'reserve' ? Number(months) : null,
      targetDate: date || null,
      savedAmount: Number(saved) || 0,
      priority,
      color,
      icon,
    };

    try {
      if (goal) {
        await api.updateGoal(goal.id, body);
        onSaved(`${name.trim()} atualizada`);
      } else {
        await api.createGoal(body);
        onSaved(`${name.trim()} criada`);
      }
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }

  async function remove() {
    if (!goal) return;
    setBusy(true);
    try {
      await api.deleteGoal(goal.id);
      onSaved(`${goal.name} removida`);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={goal ? `Editar ${goal.name}` : kind === 'reserve' ? 'Nova reserva' : 'Nova meta'}
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4 py-10"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-[var(--radius-card)] border border-line bg-surface shadow-[var(--shadow-pop)]"
      >
        <header className="flex items-center justify-between border-b border-line px-5 py-3">
          <h2 className="flex items-center gap-2.5 text-sm font-semibold text-ink">
            <CategoryIcon icon={icon} color={color} />
            {name.trim() || (kind === 'reserve' ? 'Reserva de emergência' : 'Nova meta')}
          </h2>
          <button
            onClick={onClose}
            aria-label="Fechar"
            className="cursor-pointer rounded p-1 text-ink-3 hover:bg-surface-2 hover:text-ink"
          >
            <X className="size-4" aria-hidden />
          </button>
        </header>

        <div className="space-y-4 px-5 py-4">
          <label className="block">
            <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-ink-3">
              Nome
            </span>
            <Input value={name} onChange={setName} placeholder="Ex.: Viagem para a Itália" ariaLabel="Nome" />
          </label>

          <div className="flex flex-wrap gap-3">
            {kind === 'reserve' ? (
              <label className="block flex-1">
                <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-ink-3">
                  Quantos meses de gasto essencial
                </span>
                <Select value={months} onChange={setMonths} ariaLabel="Meses de reserva">
                  {[3, 6, 9, 12].map((m) => (
                    <option key={m} value={m}>
                      {m} meses — {BRL.format(essentialMonthly * m)}
                    </option>
                  ))}
                </Select>
                <span className="mt-1 block text-xs text-ink-3">
                  O alvo acompanha o seu gasto essencial. Se ele mudar, o alvo muda junto.
                </span>
              </label>
            ) : (
              <label className="block flex-1">
                <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-ink-3">
                  Valor alvo (R$)
                </span>
                <Input value={target} onChange={setTarget} type="number" placeholder="12000" ariaLabel="Valor alvo" />
              </label>
            )}

            <label className="block flex-1">
              <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-ink-3">
                Já guardado (R$)
              </span>
              <Input value={saved} onChange={setSaved} type="number" ariaLabel="Já guardado" />
            </label>
          </div>

          <label className="block">
            <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-ink-3">
              Data alvo (opcional)
            </span>
            <Input value={date} onChange={setDate} type="date" ariaLabel="Data alvo" />
            <span className="mt-1 block text-xs text-ink-3">
              Sem data, a meta entra na fila mas não gera aporte mensal.
            </span>
          </label>

          {alvo > 0 && (
            <p className="rounded-[var(--radius-control)] bg-surface-2 px-3 py-2 text-sm">
              Alvo <strong className="mono">{BRL.format(alvo)}</strong> · faltam{' '}
              <strong className="mono">{BRL.format(Math.max(alvo - Number(saved || 0), 0))}</strong>
            </p>
          )}

          {kind === 'goal' && (
            <label className="flex cursor-pointer items-center gap-2.5 text-sm">
              <input
                type="checkbox"
                checked={priority}
                onChange={(e) => setPriority(e.target.checked)}
                className="size-4 cursor-pointer accent-[var(--color-warn)]"
              />
              Prioritária — sobe na fila, na frente das outras metas
            </label>
          )}

          <div>
            <span className="mb-2 block text-[11px] font-semibold uppercase tracking-wide text-ink-3">
              Cor
            </span>
            <div className="space-y-1">
              {PALETTE.map((row, ri) => (
                <div key={ri} className="flex gap-1">
                  {row.map((hex) => (
                    <button
                      key={hex}
                      onClick={() => setColor(hex)}
                      aria-label={hex}
                      className={`h-5 flex-1 cursor-pointer rounded-sm transition-transform hover:scale-110 ${
                        color.toLowerCase() === hex
                          ? 'ring-2 ring-ink ring-offset-1 ring-offset-[var(--color-surface)]'
                          : ''
                      }`}
                      style={{ background: hex }}
                    />
                  ))}
                </div>
              ))}
            </div>
          </div>

          <div>
            <span className="mb-2 block text-[11px] font-semibold uppercase tracking-wide text-ink-3">
              Ícone
            </span>
            <div className="max-h-36 space-y-2 overflow-y-auto pr-1">
              {ICON_GROUPS.map(([group, names]) => (
                <div key={group}>
                  <p className="mb-1 text-[10.5px] uppercase tracking-wide text-ink-3">{group}</p>
                  <div className="flex flex-wrap gap-1">
                    {names.map((n) => (
                      <button
                        key={n}
                        onClick={() => setIcon(icon === n ? null : n)}
                        aria-label={n}
                        className={`flex size-7 cursor-pointer items-center justify-center rounded border transition-colors ${
                          icon === n ? 'border-transparent' : 'border-line hover:border-ink-3'
                        }`}
                        style={icon === n ? { background: color } : undefined}
                      >
                        <CategoryIcon
                          icon={n}
                          color={icon === n ? '#ffffff' : 'var(--color-ink-2)'}
                          className="size-3.5"
                        />
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {err && <p className="text-sm text-expense">{err}</p>}
        </div>

        <footer className="flex items-center justify-between gap-3 border-t border-line px-5 py-3">
          {goal ? (
            <Button variant="danger" size="sm" onClick={remove} loading={busy}>
              <Trash2 className="size-3.5" aria-hidden />
              Remover
            </Button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose}>
              Cancelar
            </Button>
            <Button onClick={submit} loading={busy}>
              {goal ? 'Salvar' : 'Criar'}
            </Button>
          </div>
        </footer>
      </div>
    </div>
  );
}
