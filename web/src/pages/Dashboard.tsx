/**
 * O Painel.
 *
 * Duas colunas: à esquerda o que muda com o período (fluxo, categorias, onde o
 * dinheiro foi); à direita, numa faixa fixa de 372px, o que é estrutural —
 * saúde financeira, metas, e a renda que ainda vai cair. É a divisão do mock, e
 * ela não é estética: parcela, meta e 13º não mudam porque você trocou de mês,
 * então não deviam ficar no mesmo lugar que o extrato do mês.
 *
 * Nada aqui tem cartão, canto ou sombra. Cada bloco é um cabeçalho de 11px em
 * caixa alta e uma linha de 1px. O espaço que a moldura gastava virou linha a
 * mais de dado: cabem quinze categorias onde cabiam seis.
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Check, Plus, Repeat, Store, Target, TriangleAlert } from 'lucide-react';
import {
  api, BRL, BRL_CENTS, MONTHS, MONTHS_SHORT,
  type Alert, type AlertFeed,
  type BreakdownRow, type Dashboard as DashboardData, type Installment,
  type LaborEvent, type Plan, type Portfolio, type Recurring, type Checklist,
} from '../api.ts';
import { Empty, ErrorBox, Skeleton } from '../components/ui.tsx';
import AlertList from '../components/Alerts.tsx';
import { CategoryIcon } from '../components/CategoryIcon.tsx';
import { Metric, MetricStrip, pct } from '../components/MetricStrip.tsx';
import MonthBars from '../components/MonthBars.tsx';
import Ticker from '../components/Ticker.tsx';
import { periodLabel, shiftPeriod } from '../components/PeriodPicker.tsx';
import { MODE_HELP, useAppState, type TabId } from '../AppState.tsx';
import { describePayDays } from '../profile.ts';
import { useShortcuts } from '../hooks/useShortcuts.ts';

/*
 * Três coisas diferentes caem em cinza e precisam ser distinguíveis:
 * a categoria "Outros" (escolha sua), a cauda agrupada, e o que ainda não foi
 * classificado. Mesma família, luminosidades separadas.
 */
const GREY_CATEGORY = '#868e96';
const GREY_UNCATEGORIZED = 'var(--color-untracked)';

function colorOf(row: { color: string | null; categoryId: number | null }): string {
  if (row.color) return row.color;
  if (row.categoryId === null) return GREY_UNCATEGORIZED;
  return GREY_CATEGORY;
}

/**
 * O mês ainda não aconteceu.
 *
 * Desde que cada parcela virou uma linha com data própria, meses futuros têm
 * valor: é o que já está contratado. Continua sendo diferente de gasto.
 */
function isFuture(year: number, month: number): boolean {
  const now = new Date();
  return year > now.getFullYear() || (year === now.getFullYear() && month > now.getMonth() + 1);
}

/** Variação relativa entre dois períodos; null quando não há base de comparação. */
function pctChange(current: number, previous: number): number | null {
  if (!previous) return null;
  return (current - previous) / previous;
}

/** "2027-03" → "mar/27". */
function monthLabel(key: string | null): string {
  if (!key) return '—';
  return `${MONTHS_SHORT[Number(key.slice(5, 7)) - 1]}/${key.slice(2, 4)}`;
}

/** "2026-04-17" → "abr/26", para dizer desde quando uma cobrança existe. */
function sinceLabel(date: string): string {
  return `${MONTHS_SHORT[Number(date.slice(5, 7)) - 1]}/${date.slice(2, 4)}`;
}

export default function Dashboard() {
  const { period, setPeriod, mode, openTransactions, setTab } = useAppState();
  const [data, setData] = useState<DashboardData | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [feed, setFeed] = useState<AlertFeed | null>(null);
  const [portfolio, setPortfolio] = useState<Portfolio | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    api
      .dashboard(period.year, period.month, mode)
      .then(setData)
      .catch((e) => setError(e.message));
  }, [period, mode]);

  // O plano não depende do período — e se falhar, o painel do mês continua
  // valendo. Por isso vem separado e engole o próprio erro.
  useEffect(() => {
    api.plan(mode).then(setPlan).catch(() => setPlan(null));
  }, [mode]);

  // A carteira alimenta o patrimônio líquido e as sparklines da fita de
  // cotação. Não depende do período nem do modo, e engole o próprio erro:
  // sem ela, o patrimônio cai para contas − cartões e a sparkline some.
  useEffect(() => {
    api.investments().then(setPortfolio).catch(() => setPortfolio(null));
  }, []);

  /*
   * Os alertas também não dependem do período: são sobre agora. Trocar para
   * março não faz sentido pedir "o que ainda dá para mudar em março".
   */
  const loadAlerts = useCallback(() => {
    api.alerts(mode).then(setFeed).catch(() => setFeed({ alerts: [], dismissed: 0, counts: { danger: 0, warn: 0, info: 0 } }));
  }, [mode]);

  useEffect(loadAlerts, [loadAlerts]);

  const openAlert = useCallback(
    (a: Alert) => {
      // Quase todo alerta é sobre despesa, mas não todos: o de resgate fala de
      // uma receita que talvez não devesse ser uma.
      const tipo = a.txType ?? 'expense';
      if (a.search) return openTransactions({ search: a.search });
      if (a.accountId) return openTransactions({ accountId: a.accountId, type: tipo });
      // O alerta pode ser sobre um mês que não é o da tela.
      const periodo = a.date
        ? { year: Number(a.date.slice(0, 4)), month: Number(a.date.slice(5, 7)) }
        : undefined;
      if (a.categoryId) {
        return openTransactions({
          categoryId: a.categoryId,
          type: tipo,
          minAmount: a.minAmount,
          period: periodo,
        });
      }
      openTransactions({ type: tipo });
    },
    [openTransactions],
  );

  useShortcuts([
    { key: 'arrowleft', description: 'Período anterior', run: () => setPeriod((p) => shiftPeriod(p, -1)) },
    { key: 'arrowright', description: 'Próximo período', run: () => setPeriod((p) => shiftPeriod(p, 1)) },
  ]);

  if (error) {
    return (
      <div className="p-6">
        <ErrorBox message={error} />
      </div>
    );
  }

  if (!data) {
    return (
      <div>
        <div className="grid border-b border-line bg-surface sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="border-b border-line px-[18px] py-[13px] xl:border-b-0 xl:border-r xl:last:border-r-0">
              <Skeleton className="h-3 w-20" />
              <Skeleton className="mt-2 h-6 w-28" />
            </div>
          ))}
        </div>
        <div className="grid xl:grid-cols-[minmax(0,1fr)_372px]">
          <div className="space-y-px p-6">
            <Skeleton className="h-36" />
            <Skeleton className="h-72" />
          </div>
          <div className="border-line p-6 xl:border-l">
            <Skeleton className="h-64" />
          </div>
        </div>
      </div>
    );
  }

  const { kpis, previous, expected } = data;
  const expenses = data.breakdown
    .filter((r) => r.type === 'expense' && r.tracked > 0)
    .sort((a, b) => b.tracked - a.tracked);
  const incomes = data.breakdown
    .filter((r) => r.type === 'income' && r.tracked > 0)
    .sort((a, b) => b.tracked - a.tracked);
  // Maiores valores de cada lista, para dimensionar as barras de participação.
  const maxMerchant = Math.max(1, ...data.merchants.map((m) => m.total));
  const merchantsShare = data.merchants.reduce((a, m) => a + m.total, 0);
  const maxIncome = Math.max(1, ...incomes.map((r) => r.tracked));
  // Quem separa assinatura de conta fixa é a sua categoria "Assinaturas", não
  // o comportamento do valor — a internet cobra tão redondo quanto a Netflix.
  const subscriptions = data.recurring.filter((r) => r.kind === 'subscription').slice(0, 8);
  const fixedRecurring = data.recurring.filter((r) => r.kind === 'fixed').slice(0, 8);
  const hasFuture = data.series.some((s) => isFuture(period.year, s.month) && s.expense > 0);
  /*
   * Autonomia se mede contra o mês típico, não contra o mês corrente. No dia 4
   * o essencial do período é o de quatro dias: dividir por ele diria que uma
   * reserva pequena dura anos. A régua é a mediana de seis meses fechados; o
   * mês corrente só entra quando ainda não há histórico fechado.
   */
  const essencialMes = data.essentialTypical > 0 ? data.essentialTypical : kpis.essentialExpense;
  /*
   * Zero conta como "não informado", igual à aba Metas. Quem tem reserva zero
   * e quem ainda não digitou o valor chegam aqui idênticos — e das duas
   * leituras a única acionável é pedir o número.
   */
  const autonomy =
    kpis.reserveAmount ? (essencialMes > 0 ? kpis.reserveAmount / essencialMes : null) : null;
  const incomeDelta = pctChange(kpis.income, previous.income);
  const expenseDelta = pctChange(kpis.expense, previous.expense);
  const negative = kpis.balance < 0;

  /*
   * Fita de cotação: leituras estruturais que não são do mês.
   *
   * Patrimônio líquido é ativo menos passivo, e continua sendo. Tirar a dívida
   * de cartão para o número ficar bonito seria a primeira métrica do app a
   * mentir — e ela mentiria justamente sobre o que mais pesa aqui.
   *
   * O que faltava não era mudar a conta, era mostrar a conta: um -R$ 20 mil sem
   * origem parece defeito. Com a composição ao lado ele vira uma frase, e o
   * prazo da dívida diz se é um problema de hoje ou o preço de compras já
   * feitas.
   */
  const teuDinheiro = plan ? plan.balances.accounts + (portfolio?.total ?? 0) : 0;
  const netWorth = plan ? teuDinheiro - plan.balances.cards : null;
  const netWorthNote = plan
    ? `${BRL.format(teuDinheiro)} seu · ${BRL.format(plan.balances.cards)} de cartão`
    : undefined;
  const netWorthTitle = plan
    ? `Contas ${BRL.format(plan.balances.accounts)} + carteira ${BRL.format(portfolio?.total ?? 0)} ` +
      `− cartão ${BRL.format(plan.balances.cards)}. ` +
      `Da dívida, ${BRL.format(plan.balances.cardsNext)} vencem neste mês` +
      (plan.balances.cardsUntil
        ? ` e o resto se espalha em parcelas até ${monthLabel(plan.balances.cardsUntil)}.`
        : '.')
    : undefined;
  const reserve = kpis.reserveAmount ?? (plan?.reserve.saved || null);
  const history = portfolio?.history ?? [];
  const trim = (arr: number[]) => (arr.length > 24 ? arr.slice(-24) : arr);
  const netWorthSpark = trim(
    // Só retratos ao vivo. O reconstruído tem só a caixinha, e emendar os dois
    // numa linha só desenhava um "patrimônio" que despencava no dia em que o
    // registro ao vivo começou — o mesmo erro do "+R$ 700" da Carteira.
    history
      .filter((h) => h.source === 'live' && typeof h.total === 'number')
      .map((h) => h.total as number),
  );
  const reserveSpark = trim(history.map((h) => h.caixinha).filter((v): v is number => typeof v === 'number'));
  const flowSpark = data.series.filter((s) => !isFuture(period.year, s.month)).map((s) => s.income - s.expense);
  const flowDeltaPct = pctChange(kpis.balance, previous.balance);
  const previousLabel = period.month ? MONTHS[(period.month + 10) % 12] ?? null : null;

  return (
    <div className="flex flex-1 flex-col bg-surface">
      <Ticker
        netWorth={netWorth}
        // Renda − gastos, não o "sobrou": aporte e resgate são ativo virando
        // ativo e não mexem no patrimônio.
        netWorthDelta={kpis.income - kpis.expense}
        netWorthNote={netWorthNote}
        netWorthTitle={netWorthTitle}
        netWorthSpark={netWorthSpark}
        reserve={reserve}
        reserveSpark={reserveSpark}
        autonomy={autonomy}
        committed={data.installmentSummary.remaining}
        committedPurchases={data.installmentSummary.purchases}
        debtRatio={kpis.debtRatio}
        flow={kpis.balance}
        flowDeltaPct={flowDeltaPct}
        flowSpark={flowSpark}
        previousLabel={previousLabel}
      />

      <MetricStrip>
        {/* O "previsto" mora aqui embaixo, e não numa célula própria: no dia 4
            do mês a pergunta não é "quanto entrou" isolado, é "quanto entrou
            do que eu esperava". Sai do orçamento — o app não adivinha. */}
        <Metric
          label="Entrou"
          value={BRL.format(kpis.income)}
          tone="income"
          sub={
            <>
              {expected.pending > 0 && (
                <span className="block">
                  + {BRL.format(expected.pending)} previstos ainda este mês
                  {expected.payDays?.length ? ' · cai ' + describePayDays(expected.payDays) : ''}
                </span>
              )}
              {kpis.reimbursed > 0 && (
                <span className="block" title="Reembolso passa pelo caixa mas não é renda sua: fica fora da taxa de poupança, do comprometimento e do que as metas usam como base.">
                  {BRL.format(kpis.reimbursed)} é reembolso · renda {BRL.format(kpis.incomeReal)}
                </span>
              )}
              {expected.pending === 0 && kpis.reimbursed === 0 && incomeDelta !== null && (
                <span className="block">
                  {incomeDelta > 0 ? '▲' : '▼'} {pct(Math.abs(incomeDelta))} vs. período anterior
                </span>
              )}
            </>
          }
        />

        <Metric
          label="Saiu"
          value={BRL.format(kpis.expense)}
          tone="expense"
          sub={
            kpis.reimbursed > 0
              ? kpis.expenseNet > 0
                ? `${BRL.format(kpis.expenseNet)} depois do que te devolveram`
                : 'Te devolveram mais do que saiu neste período'
              : expenseDelta === null
                ? undefined
                : `${expenseDelta > 0 ? '▲' : '▼'} ${pct(Math.abs(expenseDelta))} vs. período anterior`
          }
        />

        <Metric
          label={negative ? 'Faltou' : 'Sobrou'}
          value={BRL.format(Math.abs(kpis.balance))}
          tone={negative ? 'expense' : 'neutral'}
          sub={
            expected.pending > 0
              ? `com o previsto, fecha em ${BRL.format(kpis.balance + expected.pending)}`
              : negative
                ? 'Você gastou mais do que entrou'
                : `${BRL.format(kpis.balance / 30)} por dia`
          }
        />

        {/* As três seguintes são o julgamento, não o extrato: cada uma vem
            com a régua da sua referência. */}
        {/*
          A taxa de poupança é o que você SEPAROU, não o que sobrou.
          A sobra vira a segunda linha, e a diferença entre as duas é a
          informação: dinheiro que não foi gasto nem guardado está na conta
          corrente esperando virar gasto.

          Sem renda no período não é 0% — é "não dá para calcular".
        */}
        <Metric
          emphasis
          label="Taxa de poupança"
          value={kpis.savingsRate === null ? '—' : pct(kpis.savingsRate)}
          tone={
            kpis.savingsRate === null
              ? 'warn'
              : kpis.savingsRate >= 0.2
                ? 'income'
                : kpis.savingsRate > 0
                  ? 'warn'
                  : 'expense'
          }
          fill={kpis.savingsRate === null ? undefined : Math.max(kpis.savingsRate, 0) / 0.3}
          reference={kpis.savingsRate === null ? undefined : { at: 0.2 / 0.3, label: 'meta de 20%' }}
          sub={
            kpis.savingsRate === null ? (
              'Nenhuma renda no período'
            ) : (
              <>
                <span className="block">
                  {BRL.format(kpis.savings)} separados · 20% seriam{' '}
                  {BRL.format(kpis.savingsTarget)}
                </span>
                {kpis.surplusRate !== null && (
                  <span
                    className="block"
                    title="A sobra mede capacidade, não decisão: dinheiro parado na conta corrente entra aqui igual ao que foi para a caixinha."
                  >
                    sobrou {pct(kpis.surplusRate)} — {
                      kpis.surplusRate > (kpis.savingsRate ?? 0)
                        ? 'a diferença ficou na conta'
                        : 'você guardou mais do que sobrou'
                    }
                  </span>
                )}
              </>
            )
          }
        />

        <Metric
          emphasis
          label="Comprometimento"
          value={kpis.debtRatio === null ? '—' : pct(kpis.debtRatio)}
          tone={kpis.debtRatio === null ? 'warn' : kpis.debtRatio <= 0.3 ? 'income' : 'expense'}
          fill={kpis.debtRatio === null ? undefined : kpis.debtRatio / 0.4}
          reference={kpis.debtRatio === null ? undefined : { at: 0.3 / 0.4, label: 'limite de 30%' }}
          sub={
            kpis.debtRatio === null
              ? `${BRL.format(kpis.installmentsThisPeriod)} em parcelas, sem renda para comparar`
              : `${BRL.format(kpis.installmentsThisPeriod)} em parcelas · limite 30%`
          }
        />

        {/* Autonomia = reserva ÷ gasto essencial. A reserva é o único número
            que o app não descobre sozinho: saldo em conta não é reserva. */}
        <Metric
          emphasis
          label="Autonomia"
          value={autonomy === null ? '—' : `${autonomy.toFixed(1)} meses`}
          tone={autonomy === null ? 'warn' : autonomy >= 6 ? 'income' : autonomy >= 3 ? 'warn' : 'expense'}
          fill={autonomy === null ? undefined : autonomy / 12}
          reference={autonomy === null ? undefined : { at: 6 / 12, label: '6 meses' }}
          sub={
            autonomy !== null
              ? `${BRL.format(kpis.reserveAmount ?? 0)} guardados · essencial ${BRL.format(essencialMes)}/mês`
              : data.essentialTypical > 0
                ? `Informe a reserva em Metas · 6 meses seriam ${BRL.format(data.essentialTypical * 6)}`
                : 'Sem gasto essencial lançado ainda'
          }
        />
      </MetricStrip>

      <div className="grid flex-1 xl:grid-cols-[minmax(0,1fr)_372px]">
        {/* Coluna do período: o que muda quando você troca de mês. */}
        <div className="flex min-w-0 flex-col border-line xl:border-r">
          <Section
            title={`Fluxo mensal · ${period.year}`}
            right={
              hasFuture ? (
                <span className="text-[11px] text-ink-3">claro = parcela já contratada</span>
              ) : (
                <Legenda />
              )
            }
          >
            <MonthBars
              data={data.series}
              year={period.year}
              selected={period.month}
              onSelect={(m) => setPeriod({ year: period.year, month: m })}
            />
          </Section>

          <Section
            title={`Despesas por categoria · ${periodLabel(period)}`}
            right={<span className="mono text-[13px] font-semibold text-expense">{BRL.format(kpis.expense)}</span>}
            bodyClass="px-0 py-0"
          >
            {expenses.length === 0 ? (
              <Empty>Nada lançado neste período.</Empty>
            ) : (
              <ul>
                {expenses.map((r) => (
                  <CategoryLine
                    key={`${r.type}-${r.categoryId}`}
                    row={r}
                    max={expenses[0]?.tracked ?? 1}
                    total={kpis.expense}
                    onPick={() => openTransactions({ categoryId: r.categoryId, type: 'expense' })}
                  />
                ))}
              </ul>
            )}
          </Section>

          <div className="grid border-line sm:grid-cols-2">
            <Section
              title="Onde o dinheiro foi"
              className="border-line sm:border-r"
              bodyClass="px-0 py-0"
              right={
                merchantsShare > 0 && kpis.expense > 0 ? (
                  <span className="mono text-[11px] text-ink-3">
                    top {data.merchants.length} · {Math.round((merchantsShare / kpis.expense) * 100)}% do mês
                  </span>
                ) : undefined
              }
            >
              {data.merchants.length === 0 ? (
                <Empty>Nada lançado neste período.</Empty>
              ) : (
                <ul className="divide-y divide-line/60">
                  {data.merchants.map((m) => {
                    const pct = kpis.expense > 0 ? Math.round((m.total / kpis.expense) * 100) : 0;
                    const barPct = Math.max(3, (m.total / maxMerchant) * 100);
                    const color = m.categoryColor ?? GREY_UNCATEGORIZED;
                    return (
                      <li key={m.name}>
                        <button
                          onClick={() => openTransactions({ search: m.name, type: 'expense' })}
                          className="block w-full cursor-pointer px-4 py-2 text-left transition-colors duration-100 hover:bg-surface-2 sm:px-6"
                          title={`${m.categoryName ?? 'sem categoria'} · ver lançamentos de ${m.name}`}
                        >
                          <Row1>
                            <span
                              aria-hidden
                              className="size-2 shrink-0 rounded-full"
                              style={{ background: color }}
                            />
                            <RowName name={m.name} times={m.times} />
                            <RowPct value={pct} />
                            <RowAmount>{BRL.format(m.total)}</RowAmount>
                          </Row1>

                          <RowBar width={barPct} color={color} />

                          <RowMeta
                            left={
                              m.categoryName ? (
                                `${m.categoryName} · ${
                                  m.times > 1
                                    ? `${BRL.format(m.total / m.times)} por compra`
                                    : '1 lançamento'
                                }`
                              ) : (
                                <span className="text-warn">sem categoria — clique para classificar</span>
                              )
                            }
                          />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Section>

            <Section
              title="Receitas"
              right={<span className="mono text-[13px] font-semibold text-income">{BRL.format(kpis.income)}</span>}
              bodyClass="px-0 py-0"
            >
              {incomes.length === 0 && expected.rows.length === 0 ? (
                <Empty>Nenhuma entrada neste período.</Empty>
              ) : (
                <ul className="divide-y divide-line/60">
                  {incomes.map((r) => {
                    const pct = kpis.income > 0 ? Math.round((r.tracked / kpis.income) * 100) : 0;
                    const barPct = Math.max(3, (r.tracked / maxIncome) * 100);
                    const isReimb = r.incomeKind === 'reimbursement';
                    return (
                      <li key={String(r.categoryId)}>
                        <button
                          onClick={() => openTransactions({ categoryId: r.categoryId, type: 'income' })}
                          className="block w-full cursor-pointer px-4 py-2 text-left transition-colors duration-100 hover:bg-surface-2 sm:px-6"
                        >
                          <Row1>
                            <CategoryIcon icon={r.icon} color={colorOf(r)} className="size-3.5 shrink-0" />
                            <RowName name={r.categoryName} />
                            {isReimb ? (
                              <span
                                className="shrink-0 rounded-[var(--radius-control)] border border-dashed border-line-strong px-[5px] mono text-[10.5px] text-ink-3"
                                title="Não conta como renda nas metas nem na taxa de poupança"
                              >
                                reembolso
                              </span>
                            ) : (
                              <RowPct value={pct} />
                            )}
                            <RowAmount className={isReimb ? 'text-ink-3' : 'text-income'}>
                              {BRL.format(r.tracked)}
                            </RowAmount>
                          </Row1>

                          {/* Reembolso não disputa fatia da renda: sem barra, e a
                              linha de baixo explica por quê. */}
                          {isReimb ? (
                            <RowMeta left="não conta como renda nas metas" />
                          ) : (
                            <RowBar width={barPct} color={colorOf(r)} />
                          )}
                        </button>
                      </li>
                    );
                  })}

                  {/* O que o orçamento promete e ainda não chegou. Fica em
                      tracejado porque é promessa, não extrato — a diferença
                      entre "tenho" e "vou ter" é a única que importa aqui. */}
                  {expected.rows
                    .filter((r) => r.budget - r.received > 1)
                    .map((r) => (
                      <li
                        key={`prev-${r.categoryId}`}
                        className="px-4 py-2 opacity-70 sm:px-6"
                        title={`Orçado ${BRL.format(r.budget)} · recebido ${BRL.format(r.received)}`}
                      >
                        <Row1>
                          <CategoryIcon
                            icon={r.icon}
                            color={r.color ?? GREY_CATEGORY}
                            className="size-3.5 shrink-0 opacity-50"
                          />
                          <RowName name={r.categoryName} />
                          <span className="shrink-0 rounded-[var(--radius-control)] border border-dashed border-line-strong px-[5px] mono text-[10.5px] text-ink-3">
                            previsto
                          </span>
                          <RowAmount className="text-ink-3">{BRL.format(r.budget - r.received)}</RowAmount>
                        </Row1>
                        <RowMeta left="orçado, ainda não caiu" />
                      </li>
                    ))}
                </ul>
              )}
            </Section>
          </div>

          <div className="grid border-line sm:grid-cols-2">
            <Section
              title={
                <span className="inline-flex items-center gap-1.5">
                  <Repeat className="size-3.5" aria-hidden /> Assinaturas
                </span>
              }
              className="border-line sm:border-r"
              right={recurringTotal(subscriptions)}
              bodyClass="px-0 py-0"
            >
              <RecurringList
                items={subscriptions}
                noun={subscriptions.length === 1 ? 'ativa' : 'ativas'}
                empty="Nenhuma assinatura identificada ainda."
                onPick={(name) => openTransactions({ search: name, type: 'expense' })}
              />
            </Section>

            <Section
              title={
                <span className="inline-flex items-center gap-1.5">
                  <Store className="size-3.5" aria-hidden /> Fixos recorrentes
                </span>
              }
              right={recurringTotal(fixedRecurring)}
              bodyClass="px-0 py-0"
            >
              <RecurringList
                items={fixedRecurring}
                noun={fixedRecurring.length === 1 ? 'conta' : 'contas'}
                bar
                empty="Nada de valor variável recorrente ainda."
                onPick={(name) => openTransactions({ search: name, type: 'expense' })}
              />
            </Section>
          </div>

          {/* A sobra fica aqui, como espaço vazio e sem moldura. Se ela ficasse
              dentro do último bloco, um mês magro desenharia uma caixa gigante
              e vazia — a coluna simplesmente acabou antes. */}
          <div className="flex-1 bg-canvas" />
        </div>

        {/* Coluna estrutural: o que não muda de mês para mês. */}
        <aside className="flex min-w-0 flex-col border-t border-line xl:border-t-0">
          <FirstSteps onGo={setTab} />
          {kpis.uncategorized > 0 && (
            <button
              onClick={() => openTransactions({ uncategorized: true })}
              className="flex w-full cursor-pointer items-start gap-2.5 border-b border-line bg-warn-soft px-4 py-3 text-left text-[12.5px] text-warn transition-[filter] duration-100 hover:brightness-95 sm:px-6"
            >
              <TriangleAlert className="mt-px size-4 shrink-0" aria-hidden />
              <span className="flex-1">
                <strong className="mono">{kpis.uncategorized}</strong> lançamento(s) sem categoria em{' '}
                {periodLabel(period)} — o total ao lado está incompleto.{' '}
                <span className="font-semibold underline underline-offset-2">Classificar</span>
              </span>
            </button>
          )}

          <Section
            title="Alertas"
            right={
              feed && feed.alerts.length > 0 ? (
                <span className="mono text-[11px] text-ink-3">
                  {feed.counts.danger > 0 && <span className="text-expense">{feed.counts.danger} agora</span>}
                  {feed.counts.danger > 0 && feed.counts.warn > 0 && <span> · </span>}
                  {feed.counts.warn > 0 && <span className="text-warn">{feed.counts.warn} a caminho</span>}
                </span>
              ) : undefined
            }
            bodyClass="px-0 py-0"
          >
            <AlertList
              feed={feed}
              onOpen={openAlert}
              onDismiss={(a) => {
                // Some da lista antes da resposta: o clique tem que parecer
                // instantâneo, e o custo de errar é um alerta que reaparece.
                setFeed((f) => (f ? { ...f, alerts: f.alerts.filter((x) => x.id !== a.id), dismissed: f.dismissed + 1 } : f));
                api.dismissAlert(a.id, a.signature).then(loadAlerts).catch(loadAlerts);
              }}
              onRestore={() => api.restoreAlerts().then(loadAlerts).catch(loadAlerts)}
            />
          </Section>

          <Section title="Saúde financeira" bodyClass="px-0 py-0">
            <Gauge
              label="Comprometimento com dívida"
              value={kpis.debtRatio === null ? '—' : pct(kpis.debtRatio)}
              tone={kpis.debtRatio === null ? 'warn' : kpis.debtRatio <= 0.3 ? 'income' : 'expense'}
              fill={kpis.debtRatio === null ? 0 : kpis.debtRatio / 0.4}
              marker={{ at: 0.3 / 0.4, label: 'limite 30%' }}
              caption={
                kpis.debtRatio === null
                  ? `${BRL.format(kpis.installmentsThisPeriod)} em parcelas e nenhuma renda no período`
                  : `${BRL.format(kpis.installmentsThisPeriod)} em parcelas sobre a renda do período`
              }
            />

            <Gauge
              label="Meses de autonomia"
              value={autonomy === null ? '—' : `${autonomy.toFixed(1)} / 6`}
              tone={autonomy === null ? 'warn' : autonomy >= 6 ? 'income' : autonomy >= 3 ? 'warn' : 'expense'}
              fill={autonomy === null ? 0 : autonomy / 12}
              marker={{ at: 3 / 12, label: 'piso de 3 meses' }}
              caption={
                autonomy === null
                  ? 'Informe em Metas quanto já tem guardado'
                  : autonomy < 3
                    ? `Abaixo do piso de 3 meses (${BRL.format(essencialMes * 3)})`
                    : `${BRL.format(kpis.reserveAmount ?? 0)} sobre um essencial de ${BRL.format(essencialMes)}/mês`
              }
            />

            <InstallmentGauge summary={data.installmentSummary} list={data.installments} />
          </Section>

          <Section
            title="Metas"
            right={
              <button
                onClick={() => setTab('goals')}
                className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-ink-3 hover:text-ink"
              >
                <Plus className="size-3" aria-hidden /> nova meta
              </button>
            }
            bodyClass="px-0 py-0"
          >
            <Metas plan={plan} onOpen={() => setTab('goals')} />
          </Section>

          {/* 13º e férias não se aplicam a todo regime: para PJ, autônomo etc. o bloco some. */}
          {plan?.labor.applies !== false && (
            <Section
              title="Férias e 13º"
              right={
                plan && plan.labor.untilDecember > 0 ? (
                  <span className="mono text-[13px] font-semibold text-income">
                    +{BRL.format(plan.labor.untilDecember)} até dez
                  </span>
                ) : undefined
              }
              bodyClass="px-0 py-0"
            >
              <Trabalho plan={plan} onOpen={() => setTab('settings')} />
            </Section>
          )}

          <div className="hidden flex-1 bg-canvas xl:block" />

          <p className="border-t border-line px-4 py-2.5 text-[11px] leading-relaxed text-ink-3 sm:px-6">
            {MODE_HELP[mode]}
          </p>
        </aside>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Peças
 * ------------------------------------------------------------------ */

/**
 * Um bloco.
 *
 * Cabeçalho de 11px em caixa alta, linha de 1px, conteúdo. É o substituto do
 * cartão: mesma função de agrupar, sem gastar moldura, canto e sombra para
 * dizer o que uma linha já diz.
 */
function Section({
  title,
  right,
  children,
  className = '',
  bodyClass = 'px-4 py-3.5 sm:px-6',
}: {
  title: React.ReactNode;
  right?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClass?: string;
}) {
  return (
    <section className={`min-w-0 border-b border-line ${className}`}>
      <header className="flex h-[34px] items-center justify-between gap-3 border-b border-line px-4 sm:px-6">
        <h2 className="eyebrow truncate">{title}</h2>
        {right}
      </header>
      <div className={bodyClass}>{children}</div>
    </section>
  );
}

/**
 * Uma linha de lista, em três faixas.
 *
 * Identificação (nome, fatia, valor), barra de peso, e a linha de apoio. As
 * distâncias são as mesmas em todos os blocos do painel — 6px acima da barra,
 * 5px acima do apoio — porque três faixas soltas a distâncias diferentes leem
 * como três linhas independentes, e não como uma. Cada bloco vinha inventando
 * a sua; agora todas saem daqui.
 *
 * Tudo em <span> porque estas faixas moram dentro de um <button>, que só
 * aceita conteúdo de frase.
 */
function Row1({ children }: { children: ReactNode }) {
  return <span className="flex items-center gap-[9px] text-[13px] leading-[17px]">{children}</span>;
}

/** O nome, com a contagem de vezes colada nele quando houve mais de uma. */
function RowName({ name, times }: { name: string; times?: number }) {
  return (
    <span className="min-w-0 flex-1 truncate text-[13px]">
      {name}
      {/* inline-block alinhado ao topo: o mono de 10,5px assenta em outra linha
          de base e esticaria a faixa em 1px, linha após linha. */}
      {times !== undefined && times > 1 && (
        <span className="ml-[5px] inline-block align-top mono text-[10.5px] text-ink-3">{times}×</span>
      )}
    </span>
  );
}

/** A fatia. Sobe para a primeira faixa: é o que libera a barra inteira. */
function RowPct({ value }: { value: number }) {
  return <span className="shrink-0 mono text-[10.5px] text-ink-3">{value}%</span>;
}

/** O valor. Largura mínima fixa para os números alinharem de linha em linha. */
function RowAmount({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <span className={`min-w-[60px] shrink-0 text-right mono text-[12.5px] ${className}`}>{children}</span>
  );
}

/** A barra de peso, de margem a margem — sem nada disputando a largura. */
function RowBar({ width, color }: { width: number; color: string }) {
  return (
    <span className="mt-[6px] block h-[3px] overflow-hidden rounded-[2px] bg-surface-2">
      <span
        className="block h-full rounded-[2px] shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]"
        style={{ width: `${width}%`, background: color }}
      />
    </span>
  );
}

/** A linha de apoio: o contexto à esquerda, a leitura à direita. */
function RowMeta({ left, right }: { left?: ReactNode; right?: ReactNode }) {
  return (
    <span className="mt-[5px] flex items-center justify-between gap-2 text-[10.5px] leading-[14px] text-ink-3">
      <span className="min-w-0 truncate">{left}</span>
      {right && <span className="shrink-0">{right}</span>}
    </span>
  );
}

/** O sub-cabeçalho de um bloco: o resumo que não cabe no título. */
function SubHead({ children }: { children: ReactNode }) {
  return (
    <div className="px-4 pt-[7px] pb-[3px] text-[10.5px] leading-[14px] text-ink-3 sm:px-6">{children}</div>
  );
}

function Legenda() {
  return (
    <span className="flex items-center gap-3 text-[11px] text-ink-3">
      <span className="flex items-center gap-1.5">
        <span aria-hidden className="size-2 bg-income" /> entrou
      </span>
      <span className="flex items-center gap-1.5">
        <span aria-hidden className="size-2 bg-expense" /> saiu
      </span>
    </span>
  );
}

/**
 * Um indicador da lateral: rótulo, valor, régua e uma frase.
 *
 * A régua é o que separa isto de um número solto. "4,1%" não diz nada; "4,1%,
 * e o limite é 30%" diz tudo — e o traço tracejado marca o limite no mesmo
 * eixo, para a comparação não depender de aritmética mental.
 */
function Gauge({
  label,
  value,
  tone,
  fill,
  marker,
  caption,
}: {
  label: string;
  value: string;
  tone: 'income' | 'expense' | 'warn';
  fill: number;
  marker: { at: number; label: string };
  caption: string;
}) {
  const cor = { income: 'bg-income', expense: 'bg-expense', warn: 'bg-warn' }[tone];
  const texto = { income: 'text-income', expense: 'text-expense', warn: 'text-warn' }[tone];

  return (
    <div className="border-b border-line/60 px-4 py-2.5 last:border-b-0 sm:px-6">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-[12.5px] text-ink-2">{label}</span>
        <span className={`mono text-[14px] font-semibold ${texto}`}>{value}</span>
      </div>

      <div className="relative mt-1.5 h-[6px] bg-surface-2">
        <div className={`h-full ${cor}`} style={{ width: `${Math.min(Math.max(fill, 0), 1) * 100}%` }} />
        <span
          aria-hidden
          title={marker.label}
          className="absolute -top-[2px] h-[10px] w-px bg-ink-3"
          style={{ left: `${Math.min(Math.max(marker.at, 0), 1) * 100}%` }}
        />
      </div>

      <p className="mt-1 text-[11px] leading-tight text-ink-3">{caption}</p>
    </div>
  );
}

/**
 * Parcelas em aberto, no formato do mock: total, uma fita segmentada por
 * compra, e o que cai na próxima fatura.
 *
 * Havia uma lista de oito compras aqui. Ela respondia "quais são", que é uma
 * pergunta de auditoria; a pergunta diária é "quanto disso me pega agora". Os
 * nomes continuam a um hover de distância, em cada segmento.
 */
function InstallmentGauge({
  summary,
  list,
}: {
  summary: DashboardData['installmentSummary'];
  list: Installment[];
}) {
  if (summary.purchases === 0) {
    return (
      <div className="px-4 py-2.5 sm:px-6">
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-[12.5px] text-ink-2">Parcelas em aberto</span>
          <span className="mono text-[14px] font-semibold text-income">R$ 0</span>
        </div>
        <p className="mt-1 text-[11px] text-ink-3">Nenhuma compra parcelada em aberto.</p>
      </div>
    );
  }

  return (
    <div className="px-4 py-2.5 sm:px-6">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-[12.5px] text-ink-2">Parcelas em aberto</span>
        <span className="mono text-[14px] font-semibold text-warn">{BRL.format(summary.remaining)}</span>
      </div>

      <div className="mt-1.5 flex h-[6px] gap-px">
        {list.map((i, idx) => (
          <span
            key={i.key}
            title={`${i.description} · faltam ${i.remaining} de ${i.total} · ${BRL.format(i.remainingAmount)}`}
            className="bg-warn"
            style={{
              flexGrow: i.remainingAmount,
              // Alterna a opacidade para os segmentos se distinguirem sem
              // inventar uma cor por compra que não significaria nada.
              opacity: idx % 2 ? 0.62 : 1,
            }}
          />
        ))}
      </div>

      <p className="mt-1 text-[11px] leading-tight text-ink-3">
        {summary.purchases} compras · <span className="mono">{BRL.format(summary.nextMonth)}</span> cai em{' '}
        {summary.nextMonthLabel}
      </p>
    </div>
  );
}

/**
 * Uma linha da lista de despesas.
 *
 * Cinco colunas fixas: faixa de cor, nome com ícone, barra de peso, valor,
 * fatia. Alinhadas em grid e não em flex porque o olho compara colunas — se
 * o valor "dança" com o tamanho do nome, a comparação some.
 *
 * A barra é escalada pela maior categoria, não pelo total: contra o total,
 * quinze categorias viram quinze tracinhos idênticos.
 */
/** O que o bloco custa por mês. O ano inteiro fica no sub-cabeçalho. */
function recurringTotal(items: Recurring[]): ReactNode {
  if (items.length === 0) return undefined;
  const monthly = items.reduce((s, r) => s + r.avgAmount, 0);
  return (
    <span className="shrink-0 mono text-[13px] font-semibold text-warn">
      {BRL.format(monthly)}
      <span className="text-[11px] font-normal text-ink-3">/mês</span>
    </span>
  );
}

/**
 * A lista de recorrentes (assinaturas ou fixos).
 *
 * Mesma anatomia das outras listas do painel: nome e valor em cima, e embaixo
 * a linha de apoio com o que explica o valor — a categoria quando ele não se
 * mexe, a faixa observada quando se mexe. O dia da cobrança fica junto do
 * nome porque é dele que se lembra ("cai dia 05"), não do mês.
 *
 * Os fixos ganham barra e as assinaturas não: entre cinco contas de tamanhos
 * muito diferentes a barra diz algo; entre cinco assinaturas de R$ 20 a R$ 50
 * ela vira ruído.
 */
function RecurringList({
  items,
  empty,
  onPick,
  noun,
  bar = false,
}: {
  items: Recurring[];
  empty: string;
  onPick: (name: string) => void;
  /** "5 ativas" ou "5 contas" — diz o que a lista é. */
  noun: string;
  bar?: boolean;
}) {
  if (items.length === 0) return <Empty>{empty}</Empty>;

  const yearly = items.reduce((s, r) => s + r.yearlyImpact, 0);
  const biggest = Math.max(...items.map((r) => r.avgAmount));

  return (
    <>
      {/* Só o total do ano. Comparar a média mensal destas cobranças com o
          gasto do período mistura duas réguas de tempo e passa de 100% num mês
          curto — o número existia e mentia. */}
      <SubHead>
        {items.length} {noun} · {BRL.format(yearly)} no ano
      </SubHead>

      <ul className="divide-y divide-line/60">
        {items.map((r) => {
          const cor = r.categoryColor ?? GREY_UNCATEGORIZED;
          // Meio real de folga para não chamar de "variável" o centavo de
          // arredondamento da internet (R$ 120,00 num mês, R$ 120,69 no outro).
          const oscila = r.maxAmount - r.minAmount > 0.5;
          return (
            <li key={r.name}>
              <button
                onClick={() => onPick(r.name)}
                title={`${r.charges} cobranças em ${r.months} meses · ${BRL.format(r.minAmount)}–${BRL.format(
                  r.maxAmount,
                )} · ${BRL.format(r.yearlyImpact)} por ano`}
                className="block w-full cursor-pointer px-4 py-2 text-left transition-colors duration-100 hover:bg-surface-2 sm:px-6"
              >
                <Row1>
                  <span
                    aria-hidden
                    className="size-2 shrink-0 rounded-full"
                    style={{ background: cor }}
                  />
                  <RowName name={r.name} />
                  <span className="shrink-0 mono text-[10.5px] text-ink-3">
                    dia {String(r.billingDay).padStart(2, '0')}
                  </span>
                  <RowAmount>{BRL_CENTS.format(r.avgAmount)}</RowAmount>
                </Row1>

                {bar && <RowBar width={Math.max(3, (r.avgAmount / biggest) * 100)} color={cor} />}

                <RowMeta
                  left={
                    oscila
                      ? `faixa ${BRL.format(r.minAmount)}–${BRL.format(r.maxAmount)} em ${r.months} meses`
                      : `${r.categoryName ?? 'sem categoria'} · desde ${sinceLabel(r.firstDate)}`
                  }
                  right={`${BRL.format(r.yearlyImpact)} no ano`}
                />
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function CategoryLine({
  row,
  max,
  total,
  onPick,
}: {
  row: BreakdownRow;
  max: number;
  total: number;
  onPick: () => void;
}) {
  const cor = colorOf(row);
  const share = total > 0 ? row.tracked / total : 0;
  const estouro = row.budget > 0 && row.tracked > row.budget;

  return (
    <li>
      <button
        onClick={onPick}
        title={
          row.budget > 0
            ? `${row.categoryName}: ${BRL.format(row.tracked)} de ${BRL.format(row.budget)} orçados`
            : `Ver os lançamentos de ${row.categoryName}`
        }
        className="grid w-full cursor-pointer grid-cols-[3px_minmax(0,10.5rem)_minmax(0,1fr)_88px_46px] items-center gap-x-2.5 border-b border-line/60 py-[6px] pr-4 text-left transition-colors duration-100 last:border-b-0 hover:bg-surface-2 sm:pr-6"
      >
        <span aria-hidden className="h-[18px] w-[3px]" style={{ background: cor }} />

        <span className="flex min-w-0 items-center gap-2 pl-1.5">
          <CategoryIcon icon={row.icon} color={cor} className="size-[15px]" />
          <span className="truncate text-[13px]">{row.categoryName}</span>
        </span>

        <span aria-hidden className="h-[10px] w-full overflow-hidden rounded-[3px] bg-surface-2">
          <span
            className="block h-full rounded-[3px] shadow-[inset_0_1px_0_rgba(255,255,255,0.14)]"
            style={{ width: `${Math.max((row.tracked / max) * 100, 1.5)}%`, background: cor }}
          />
        </span>

        <span className={`text-right mono text-[12.5px] ${estouro ? 'font-semibold text-expense' : ''}`}>
          {BRL.format(row.tracked)}
        </span>

        <span className="text-right mono text-[11px] text-ink-3">{(share * 100).toFixed(0)}%</span>
      </button>
    </li>
  );
}

/**
 * Metas na barra lateral.
 *
 * Cada meta é uma caixa: nome, progresso, quanto de quanto, e o aporte mensal.
 * O aporte é o que faltava — uma meta sem data continuava sem ritmo, e "junte
 * R$ 20 mil" não é um plano, é um desejo.
 */
function Metas({ plan, onOpen }: { plan: Plan | null; onOpen: () => void }) {
  if (!plan) {
    return (
      <div className="px-4 py-3 sm:px-6">
        <Skeleton className="h-16" />
      </div>
    );
  }

  const { reserve, suggestion } = plan;
  const metas = plan.goals.filter((g) => g.kind === 'goal' && !g.archived);
  const sobra = suggestion.available;

  if (!reserve.goal && metas.length === 0) {
    return (
      <div className="px-4 py-3.5 sm:px-6">
        <p className="text-[12.5px] leading-relaxed text-ink-2">
          Nenhuma meta ainda. A reserva é a primeira: {reserve.essentialMonthly > 0
            ? `3 meses do seu essencial são ${BRL.format(reserve.essentialMonthly * 3)}.`
            : 'marque as categorias essenciais para o app calcular o alvo.'}
        </p>
        <button
          onClick={onOpen}
          className="mt-2 inline-flex cursor-pointer items-center gap-1.5 rounded-[var(--radius-control)] bg-accent px-2.5 py-1 text-[12px] font-semibold text-accent-ink"
        >
          <Target className="size-3.5" aria-hidden /> Criar em Metas
        </button>
      </div>
    );
  }

  return (
    <>
      {/* O que sobra é o número que muda o comportamento do mês. Quando é
          negativo aparece negativo: um zero maquiado esconde justamente o
          que precisa ser visto. */}
      <div className="flex items-baseline justify-between gap-3 border-b border-line px-4 py-2.5 sm:px-6">
        <span className="text-[12.5px] text-ink-2">{sobra < 0 ? 'Falta todo mês' : 'Dá para separar'}</span>
        <span className={`mono text-[15px] font-semibold ${sobra < 0 ? 'text-expense' : 'text-income'}`}>
          {BRL.format(sobra)}
        </span>
      </div>

      {suggestion.basis === 'meta' && (
        <p className="border-b border-line px-4 py-1.5 text-[11px] leading-tight text-warn sm:px-6">
          Os aportes abaixo usam a meta de 20% da renda ({BRL.format(suggestion.capacity)}/mês), porque
          hoje não sobra nada para repartir.
        </p>
      )}

      <ul className="divide-y divide-line/60">
        {reserve.goal && (
          <GoalBox
            nome="Reserva de emergência"
            cor={reserve.goal.color ?? 'var(--color-savings)'}
            guardado={reserve.saved}
            alvo={reserve.goal.target}
            mensal={reserve.goal.suggestedMonthly}
            prazo={reserve.goal.target_date ? monthLabel(reserve.goal.target_date.slice(0, 7)) : null}
            eta={reserve.goal.etaMonth}
          />
        )}
        {metas.map((g) => (
          <GoalBox
            key={g.id}
            nome={g.name}
            cor={g.color ?? 'var(--color-accent)'}
            guardado={g.saved_amount}
            alvo={g.target}
            mensal={g.suggestedMonthly}
            prazo={g.target_date ? monthLabel(g.target_date.slice(0, 7)) : null}
            eta={g.etaMonth}
          />
        ))}
      </ul>
    </>
  );
}

function GoalBox({
  nome,
  cor,
  guardado,
  alvo,
  mensal,
  prazo,
  eta,
}: {
  nome: string;
  cor: string;
  guardado: number;
  alvo: number;
  /** Aporte mensal: do prazo, quando existe; senão da capacidade de poupar. */
  mensal: number | null;
  /** Data alvo que você definiu. */
  prazo: string | null;
  /** Mês em que fecha no ritmo sugerido, quando não há prazo definido. */
  eta: string | null;
}) {
  const p = alvo > 0 ? Math.min(guardado / alvo, 1) : 0;

  return (
    <li className="px-4 py-2.5 sm:px-6">
      <div className="flex items-baseline gap-2">
        <span aria-hidden className="size-2 shrink-0 self-center" style={{ background: cor }} />
        <span className="min-w-0 flex-1 truncate text-[13px]">{nome}</span>
        <span className="shrink-0 mono text-[12px] text-ink-3">{(p * 100).toFixed(0)}%</span>
      </div>

      <div className="mt-1.5 flex items-baseline justify-between gap-2">
        <span className="mono text-[11.5px] text-ink-3">
          {BRL.format(guardado)} de {BRL.format(alvo)}
          {prazo && <span className="ml-1">· {prazo}</span>}
        </span>
        {mensal != null && mensal > 0 && (
          <span className="shrink-0 mono text-[12px] font-semibold text-income" title={
            prazo ? 'Para chegar na data que você definiu' : `No seu ritmo, fecha em ${monthLabel(eta)}`
          }>
            +{BRL.format(mensal)}/mês
          </span>
        )}
      </div>

      <div className="mt-1 h-[5px] bg-surface-2">
        <span className="block h-full" style={{ width: `${p * 100}%`, background: cor }} />
      </div>

      {!prazo && eta && mensal != null && mensal > 0 && (
        <p className="mt-1 text-[10.5px] text-ink-3">
          Sem prazo definido — nesse ritmo, fecha em <span className="mono">{monthLabel(eta)}</span>.
        </p>
      )}
    </li>
  );
}

/**
 * Férias, 13º e FGTS.
 *
 * Novembro e dezembro não são meses normais. O valor sai da regra (Leis
 * 4.090/1962 e 4.749/1965 para o 13º, CF art. 7º XVII para o terço) e ao lado
 * dele fica o que de fato caiu no ano passado — se os dois estiverem longe, é
 * a sua conta que precisa de ajuste, não a sua confiança.
 */
function Trabalho({ plan, onOpen }: { plan: Plan | null; onOpen: () => void }) {
  if (!plan) {
    return (
      <div className="px-4 py-3 sm:px-6">
        <Skeleton className="h-16" />
      </div>
    );
  }

  const { labor } = plan;
  const saldo = labor.vacationBalance;

  if (labor.events.length === 0) {
    return (
      <p className="px-4 py-3 text-[12px] leading-relaxed text-ink-3 sm:px-6">
        Sem histórico de salário classificado ainda. Classifique os depósitos do
        salário e o app calcula 13º, férias e FGTS sozinho.
      </p>
    );
  }

  return (
    <>
      {/* O saldo de dias antes da lista: "quando cai" só faz sentido depois de
          "quanto ainda tenho". Trinta dias não são um evento de calendário. */}
      <SubHead>
        <span className="mono text-ink-2">{saldo.daysLeft}</span> de 30 dias de férias neste
        período · próximos 30 em {MONTHS_SHORT[saldo.resetMonth - 1]}/{saldo.nextReset.slice(2, 4)}
      </SubHead>

      <ul className="divide-y divide-line/60">
        {labor.events.map((e) => (
          <LaborRow key={e.id} event={e} />
        ))}
      </ul>

      {!labor.grossSalary && (
        <button
          onClick={onOpen}
          className="w-full border-t border-line px-4 py-2 text-left text-[11px] text-ink-3 hover:text-ink sm:px-6"
        >
          Informe o salário <strong className="text-ink-2">bruto</strong> em Contas para o app estimar o
          FGTS e o desconto da 2ª parcela.
        </button>
      )}

      {labor.tip && (
        <p className="border-t border-line bg-savings-soft px-4 py-2.5 text-[11px] leading-relaxed text-ink-2 sm:px-6">
          {labor.tip}
        </p>
      )}
    </>
  );
}

function LaborRow({ event: e }: { event: LaborEvent }) {
  return (
    <li className="grid grid-cols-[62px_minmax(0,1fr)_auto] items-baseline gap-x-3 px-4 py-2 sm:px-6">
      <span className="mono text-[10.5px] text-ink-3">{e.when}</span>

      <span className="min-w-0">
        <span className="block truncate text-[13px]">{e.label}</span>
        <span className="block text-[10.5px] leading-tight text-ink-3">{e.note}</span>
        {e.observed && (
          <span className="block text-[10.5px] leading-tight text-ink-3">
            em {monthLabel(e.observed.month)} caiu{' '}
            <span className="mono">{BRL.format(e.observed.amount)}</span>
          </span>
        )}
      </span>

      <span
        className={`text-right mono text-[13px] font-semibold ${
          e.kind.startsWith('fgts') ? 'text-ink-3' : 'text-income'
        }`}
        title={e.ceiling ? 'Teto: o valor final ainda perde INSS e IRRF do 13º inteiro' : undefined}
      >
        {e.ceiling && <span className="text-ink-3">≤ </span>}
        {BRL.format(e.amount)}
      </span>
    </li>
  );
}

/**
 * Primeiros passos.
 *
 * O Painel de um app recém-instalado é uma parede de R$ 0, e ela não diz o
 * que fazer. Esta lista diz — na ordem em que cada passo destrava o próximo —
 * e some sozinha quando tudo está feito, ou quando você dispensa.
 */
const PASSO_TITULO: Record<Checklist['items'][number]['id'], string> = {
  dados: 'Trazer seus dados',
  classificar: 'Classificar o que ficou sem categoria',
  renda: 'Dizer quanto você recebe por mês',
  essenciais: 'Marcar os gastos essenciais',
  reserva: 'Criar a reserva de emergência',
};

const PASSO_DESTINO: Record<Checklist['items'][number]['id'], TabId> = {
  dados: 'settings',
  classificar: 'transactions',
  renda: 'budget',
  essenciais: 'budget',
  reserva: 'goals',
};

function FirstSteps({ onGo }: { onGo: (tab: TabId) => void }) {
  const [lista, setLista] = useState<Checklist | null>(null);

  useEffect(() => {
    api.checklist().then(setLista).catch(() => setLista(null));
  }, []);

  if (!lista || lista.dismissed || lista.done === lista.total) return null;

  return (
    <Section
      title={`Primeiros passos · ${lista.done} de ${lista.total}`}
      right={
        <button
          onClick={async () => {
            await api.dismissChecklist().catch(() => {});
            setLista({ ...lista, dismissed: true });
          }}
          className="text-[11px] text-ink-3 hover:text-ink"
        >
          dispensar
        </button>
      }
      bodyClass="px-0 py-0"
    >
      <ul className="divide-y divide-line/60">
        {lista.items.map((i) => (
          <li key={i.id}>
            <button
              onClick={() => onGo(PASSO_DESTINO[i.id])}
              disabled={i.done}
              className="flex w-full items-start gap-2.5 px-4 py-2.5 text-left transition-colors duration-100 enabled:cursor-pointer enabled:hover:bg-surface-2 sm:px-6"
            >
              <span
                aria-hidden
                className={`mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border ${
                  i.done ? 'border-income bg-income text-accent-ink' : 'border-line-strong'
                }`}
              >
                {i.done && <Check className="size-3" strokeWidth={3} />}
              </span>
              <span className="min-w-0 flex-1">
                <span className={`block text-[13px] ${i.done ? 'text-ink-3 line-through' : 'text-ink'}`}>
                  {PASSO_TITULO[i.id]}
                </span>
                <span className="block text-[11px] leading-tight text-ink-3">{i.detail}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Section>
  );
}
