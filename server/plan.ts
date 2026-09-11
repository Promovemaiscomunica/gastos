/**
 * O plano: reserva, metas e os indicadores que medem crescimento.
 *
 * Tudo aqui sai do que já está no banco. Nada é digitado, exceto duas coisas
 * que o app não tem como saber: quanto você já tem guardado e o que você quer
 * comprar.
 *
 * Duas decisões atravessam o módulo:
 *
 * 1. **Mediana, não média.** Um mês com uma compra grande não pode mudar o
 *    tamanho da sua reserva. A mediana de 6 meses descreve o mês típico; a
 *    média descreve o mês típico mais o acidente.
 *
 * 2. **Só meses fechados.** O mês corrente está pela metade e as parcelas já
 *    contratadas ocupam meses futuros. Misturar os dois com meses inteiros
 *    produziria um "gasto mensal" que não existe.
 *
 * O limite explícito: isto calcula **quanto separar**. Nada aqui diz **onde
 * investir** -- isso exige habilitação profissional que nem eu nem o app temos.
 */
import { db } from './db.ts';
import { dateCol, type DateMode, RENDA } from './queries.ts';

export interface MonthFlow {
  /** YYYY-MM */
  month: string;
  /** Renda de verdade: sem reembolso. */
  income: number;
  /** Despesa já abatida do que te devolveram. */
  expense: number;
  /** O que entrou e não é renda sua. */
  reimbursed: number;
  /** Parte da despesa em categorias marcadas como essenciais. */
  essential: number;
  /** O que você separou de propósito: lançamentos do tipo poupança. */
  saved: number;
  /** Sobra do mês: o que não foi gasto. */
  leftover: number;
  /** O que você separou sobre a renda. É a taxa de poupança. */
  savingsRate: number;
  /** O que sobrou sobre a renda. Capacidade, não decisão. */
  surplusRate: number;
}

export interface GoalRow {
  id: number;
  name: string;
  kind: 'reserve' | 'goal';
  target_amount: number | null;
  reserve_months: number | null;
  target_date: string | null;
  saved_amount: number;
  priority: number;
  color: string | null;
  icon: string | null;
  notes: string | null;
  archived: number;
  created_at: string;
}

export interface PlannedGoal extends GoalRow {
  /** Alvo em reais. Na reserva sai de `reserve_months x gasto essencial`. */
  target: number;
  missing: number;
  progress: number;
  /** Meses inteiros até a data alvo. Null quando não há prazo. */
  monthsLeft: number | null;
  /** Aporte mensal para chegar na data. Null quando não há prazo. */
  monthlyNeeded: number | null;
  /** Comparação com o ritmo esperado desde que a meta foi criada. */
  pace: 'adiantado' | 'no ritmo' | 'atrasado' | 'sem prazo' | 'concluída';
  /**
   * Quanto separar por mês.
   *
   * Com prazo, é aritmética: o que falta dividido pelos meses. Sem prazo — que
   * é o caso normal da reserva — sai da sua capacidade de poupar, repartida
   * entre as metas sem data. Uma meta sem prazo não é uma meta sem ritmo.
   */
  suggestedMonthly: number | null;
  /** Em quantos meses chega, nesse ritmo. */
  etaMonths: number | null;
  /** Mês em que fecha (YYYY-MM), nesse ritmo. */
  etaMonth: string | null;
}

const HOJE = () => new Date().toISOString().slice(0, 10);

/** Último dia do mês de uma data ISO. */
function endOfMonth(iso: string): string {
  const y = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7));
  return `${y}-${String(m).padStart(2, '0')}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
}

/** "2026-09" + 14 -> "2027-11". */
function addMonthsKey(key: string, months: number): string {
  const y = Number(key.slice(0, 4));
  const m = Number(key.slice(5, 7)) - 1 + months;
  return `${y + Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, '0')}`;
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2
    : (sorted[middle] ?? 0);
}

function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((s, v) => s + v, 0) / values.length;
}

/** Coeficiente de variação: desvio padrão sobre a média. Sem unidade. */
function coefficientOfVariation(values: number[]): number {
  const m = mean(values);
  if (m === 0) return 0;
  const variance = mean(values.map((v) => (v - m) ** 2));
  return Math.sqrt(variance) / m;
}

/** Primeiro dia do mês corrente: o corte entre fechado e em aberto. */
function currentMonthStart(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
}

function shiftMonth(iso: string, months: number): string {
  const [y, m] = iso.split('-').map(Number);
  const total = (y ?? 0) * 12 + ((m ?? 1) - 1) + months;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}-01`;
}

/**
 * Os últimos `months` meses fechados, do mais antigo ao mais recente.
 *
 * Meses sem nenhum lançamento simplesmente não aparecem -- o que é o certo
 * para uma mediana: um mês inexistente não é um mês de gasto zero.
 */
export function monthlyFlow(months: number, mode: DateMode): MonthFlow[] {
  const to = currentMonthStart();
  const from = shiftMonth(to, -months);
  const col = dateCol(mode);

  const rows = db
    .prepare(`
      SELECT substr(${col}, 1, 7) AS month,
             -- Reembolso sai dos dois lados: não é renda sua, e a despesa que
             -- ele quita também não foi sua. Ver o comentário em queries.ts.
             COALESCE(SUM(CASE WHEN t.type = 'income' AND ${RENDA} THEN t.amount END), 0) AS income,
             COALESCE(SUM(CASE WHEN t.type = 'income' AND NOT (${RENDA}) THEN t.amount END), 0) AS reimbursed,
             COALESCE(SUM(CASE WHEN t.type = 'expense' THEN t.amount END), 0) AS expense,
             COALESCE(SUM(CASE WHEN t.type = 'savings' THEN t.amount END), 0) AS saved,
             COALESCE(SUM(CASE WHEN t.type = 'expense' AND c.essential = 1 THEN t.amount END), 0) AS essential
        FROM transactions t
        LEFT JOIN categories c ON c.id = t.category_id
       WHERE t.ignored = 0 AND ${col} >= ? AND ${col} < ?
       GROUP BY month
       ORDER BY month
    `)
    .all(from, to) as {
      month: string; income: number; reimbursed: number;
      expense: number; saved: number; essential: number;
    }[];

  return rows.map((r) => {
    // Reembolso sai dos dois lados. O piso evita despesa negativa quando um
    // reembolso grande cai num mês de despesa pequena.
    const expense = Math.max(r.expense - r.reimbursed, 0);
    const leftover = r.income - expense;
    return {
      ...r,
      expense,
      leftover,
      savingsRate: r.income > 0 ? r.saved / r.income : 0,
      surplusRate: r.income > 0 ? leftover / r.income : 0,
    };
  });
}

/**
 * Gasto essencial do mes tipico -- a mediana dos ultimos 6 meses fechados.
 *
 * Existe separado de `indicators()` porque o painel precisa so deste numero,
 * e usar o essencial do mes corrente no lugar dele produziria alvos absurdos:
 * no dia 4 do mes, "6 meses de reserva" daria R$ 300.
 */
export function essentialMonthlyTypical(mode: DateMode = 'purchase'): number {
  return median(monthlyFlow(6, mode).map((m) => m.essential));
}

export interface Indicators {
  /** Meses fechados que entraram na conta. Poucos meses = número frágil. */
  monthsUsed: number;
  /** Gasto essencial do mês típico. É o denominador da autonomia. */
  essentialMonthly: number;
  /** Despesa total do mês típico. */
  expenseMonthly: number;
  incomeMedian: number;
  /** Coeficiente de variação da renda. Acima de ~0,3 a renda é instável. */
  incomeVolatility: number;
  savingsRate: { last: number; avg3: number; avg12: number; trend: number };
  /** O que sobra, para contraste com o que você de fato separou. */
  surplusRate: { avg3: number };
  /** Aporte do mês típico, em reais. */
  savedMonthly: number;
  /** 50/30/20 adaptado, sobre a renda mediana. */
  split: { essential: number; discretionary: number; savings: number };
  costPerDay: number;
  /**
   * Quanto da renda do periodo esta sem categoria.
   *
   * Importa mais aqui do que em qualquer outro lugar: uma transferencia
   * recebida que na verdade era reembolso infla a renda, e a renda e o
   * denominador da taxa de poupanca e do 50/30/20. Enquanto isso for ambiguo,
   * os dois numeros saem otimistas.
   */
  incomeUncategorized: { amount: number; share: number };
  series: MonthFlow[];
}

export function indicators(mode: DateMode = 'purchase'): Indicators {
  const series = monthlyFlow(12, mode);
  const last6 = series.slice(-6);
  const last3 = series.slice(-3);

  const essentialMonthly = median(last6.map((m) => m.essential));
  const expenseMonthly = median(last6.map((m) => m.expense));
  const incomeMedian = median(series.map((m) => m.income));

  const rates = series.map((m) => m.savingsRate);
  const avg3 = mean(last3.map((m) => m.savingsRate));
  const avg12 = mean(rates);

  // Tendência: os 3 meses mais recentes contra os 3 anteriores. Não é
  // regressão -- é a diferença que uma pessoa enxergaria olhando o gráfico.
  const anterior = mean(series.slice(-6, -3).map((m) => m.savingsRate));
  const trend = last3.length && series.length >= 6 ? avg3 - anterior : 0;

  // A sobra, para contraste: capacidade contra decisão.
  const surplusAvg3 = mean(last3.map((m) => m.surplusRate));
  const savedMonthly = median(last6.map((m) => m.saved));

  const discretionary = Math.max(expenseMonthly - essentialMonthly, 0);

  const to = currentMonthStart();
  const col = dateCol(mode, '');
  const semCategoria = db
    .prepare(`
      SELECT COALESCE(SUM(amount), 0) AS amount FROM transactions
       WHERE ignored = 0 AND type = 'income' AND category_id IS NULL
         AND ${col} >= ? AND ${col} < ?
    `)
    .get(shiftMonth(to, -12), to) as { amount: number };
  const rendaTotal = series.reduce((s, m) => s + m.income, 0);

  return {
    monthsUsed: series.length,
    essentialMonthly,
    expenseMonthly,
    incomeMedian,
    incomeVolatility: coefficientOfVariation(series.map((m) => m.income)),
    savingsRate: { last: series.at(-1)?.savingsRate ?? 0, avg3, avg12, trend },
    surplusRate: { avg3: surplusAvg3 },
    savedMonthly,
    split: {
      essential: incomeMedian > 0 ? essentialMonthly / incomeMedian : 0,
      discretionary: incomeMedian > 0 ? discretionary / incomeMedian : 0,
      // No 50/30/20 a fatia de poupança é o que você separou, não o que
      // sobrou -- é a mesma correção da taxa principal.
      savings: incomeMedian > 0 ? savedMonthly / incomeMedian : 0,
    },
    costPerDay: expenseMonthly / 30,
    incomeUncategorized: {
      amount: semCategoria.amount,
      share: rendaTotal > 0 ? semCategoria.amount / rendaTotal : 0,
    },
    series,
  };
}

function monthsBetween(fromISO: string, toISO: string): number {
  const [fy, fm] = fromISO.split('-').map(Number);
  const [ty, tm] = toISO.split('-').map(Number);
  return (ty ?? 0) * 12 + (tm ?? 1) - ((fy ?? 0) * 12 + (fm ?? 1));
}

export function listGoals(includeArchived = false): GoalRow[] {
  return db
    .prepare(`
      SELECT * FROM goals
       WHERE (? = 1 OR archived = 0)
       ORDER BY kind DESC, priority DESC, target_date IS NULL, target_date, id
    `)
    .all(includeArchived ? 1 : 0) as GoalRow[];
}

/** Enriquece cada meta com alvo, prazo e ritmo. */
export function planGoals(essentialMonthly: number, goals = listGoals()): PlannedGoal[] {
  const today = HOJE();

  return goals.map((g) => {
    const target =
      g.kind === 'reserve' ? essentialMonthly * (g.reserve_months ?? 6) : g.target_amount ?? 0;
    const missing = Math.max(target - g.saved_amount, 0);
    const progress = target > 0 ? Math.min(g.saved_amount / target, 1) : 0;

    const monthsLeft = g.target_date ? Math.max(monthsBetween(today, g.target_date), 0) : null;
    const monthlyNeeded = monthsLeft && monthsLeft > 0 ? missing / monthsLeft : monthsLeft === 0 ? missing : null;

    let pace: PlannedGoal['pace'] = 'sem prazo';
    if (missing === 0 && target > 0) {
      pace = 'concluída';
    } else if (g.target_date) {
      // Ritmo esperado: proporção do prazo que já passou desde a criação.
      const total = monthsBetween(g.created_at.slice(0, 10), g.target_date);
      const decorrido = monthsBetween(g.created_at.slice(0, 10), today);
      const esperado = total > 0 ? Math.min(decorrido / total, 1) * target : 0;
      if (esperado <= 0) pace = 'no ritmo';
      else if (g.saved_amount >= esperado * 1.05) pace = 'adiantado';
      else if (g.saved_amount < esperado * 0.95) pace = 'atrasado';
      else pace = 'no ritmo';
    }

    return {
      ...g,
      target,
      missing,
      progress,
      monthsLeft,
      monthlyNeeded,
      pace,
      // Preenchidos por , que conhece a capacidade de poupança.
      suggestedMonthly: monthlyNeeded,
      etaMonths: monthsLeft,
      etaMonth: g.target_date ? g.target_date.slice(0, 7) : null,
    };
  });
}

export interface Plan {
  indicators: Indicators;
  goals: PlannedGoal[];
  reserve: {
    goal: PlannedGoal | null;
    essentialMonthly: number;
    /** Alvo em 3, 6 e 12 meses de gasto essencial. */
    tiers: { months: number; amount: number }[];
    saved: number;
    /** Meses que a reserva cobre hoje. */
    autonomyMonths: number;
  };
  balances: {
    /** Soma das contas correntes. Não é a reserva -- é o que está na conta. */
    accounts: number;
    /** Faturas de cartão em aberto. */
    cards: number;
    /** Quanto da dívida vence até o fim deste mês. */
    cardsNext: number;
    /** Mês da última parcela já contratada (AAAA-MM). */
    cardsUntil: string | null;
  };
  suggestion: {
    /** Sobra média dos últimos 3 meses fechados: o que dá para separar hoje. */
    available: number;
    /** 20% da renda mediana: a meta do método. */
    target: number;
    /** Soma dos aportes necessários das metas com prazo. */
    committed: number;
    /**
     * A capacidade usada para dar ritmo às metas sem prazo.
     *
     * `sobra` quando você de fato termina o mês no positivo; `meta` quando
     * não — aí o ritmo sugerido é o dos 20% da renda, e o app diz que hoje
     * esse dinheiro não existe em vez de fingir um plano que não fecha.
     */
    basis: 'sobra' | 'meta';
    capacity: number;
    /** O que resta da capacidade depois das metas com prazo. */
    freeMonthly: number;
    /** A fila: para onde mandar o dinheiro, em ordem. */
    queue: {
      goalId: number | null;
      label: string;
      /** O que falta no total. */
      amount: number;
      /** Quanto separar por mês para essa linha. */
      monthly: number | null;
      etaMonths: number | null;
      why: string;
    }[];
  };
}

export function plan(mode: DateMode = 'purchase'): Plan {
  const ind = indicators(mode);
  const goals = planGoals(ind.essentialMonthly);
  const reserveGoal = goals.find((g) => g.kind === 'reserve') ?? null;

  const saved = reserveGoal?.saved_amount ?? 0;
  const autonomyMonths = ind.essentialMonthly > 0 ? saved / ind.essentialMonthly : 0;

  const balances = db
    .prepare(`
      SELECT COALESCE(SUM(CASE WHEN kind = 'bank'   THEN balance END), 0) AS accounts,
             COALESCE(SUM(CASE WHEN kind = 'credit' THEN balance END), 0) AS cards
        FROM accounts WHERE archived = 0
    `)
    .get() as { accounts: number; cards: number };

  /*
   * O CALENDARIO da divida, nao so o total.
   *
   * "Devo R$ 20 mil no cartao" e uma frase, mas nao e a mesma situacao se tudo
   * vence sexta ou se R$ 15 mil sao parcelas espalhadas por dois anos. O patrimonio
   * liquido soma tudo -- divida contratada e divida, independente do prazo --
   * mas quem le o numero precisa do prazo para saber se e um problema de hoje
   * ou o preco de compras que ja foram feitas.
   */
  const hoje = HOJE();
  const agenda = db
    .prepare(`
      SELECT COALESCE(SUM(CASE WHEN t.effective_date <= ? THEN t.amount END), 0) AS next,
             MAX(t.effective_date) AS until
        FROM transactions t
        JOIN accounts a ON a.id = t.account_id
       WHERE a.kind = 'credit' AND a.archived = 0
         AND t.ignored = 0 AND t.type = 'expense'
         AND t.effective_date > ?
    `)
    .get(endOfMonth(hoje), hoje) as { next: number; until: string | null };

  const available = mean(ind.series.slice(-3).map((m) => m.leftover));
  const target = ind.incomeMedian * 0.2;

  /*
   * A fila.
   *
   * O piso de 3 meses de reserva vem antes de qualquer meta, e o motivo não é
   * moral: sem reserva, um imprevisto vira parcelamento, e o parcelamento come
   * a meta de qualquer jeito. Depois vêm as metas com prazo, porque elas têm
   * data e a reserva não. O resto da reserva fecha a fila.
   */
  /*
   * Ritmo para o que não tem data.
   *
   * A capacidade é a sobra real dos últimos três meses fechados. Quando ela é
   * negativa ou zero, cai para os 20% da renda mediana — não porque o dinheiro
   * exista, mas porque uma meta sem ritmo nenhum não é meta; o rótulo `basis`
   * carrega essa diferença até a tela.
   */
  const basis: 'sobra' | 'meta' = available > 0 ? 'sobra' : 'meta';
  const capacity = available > 0 ? available : target;
  const committed = goals
    .filter((g) => g.monthlyNeeded != null)
    .reduce((s, g) => s + (g.monthlyNeeded ?? 0), 0);
  const freeMonthly = Math.max(capacity - committed, 0);

  // O que sobra é repartido entre as metas sem prazo, proporcional ao tamanho
  // do buraco: meta grande merece parcela maior do mesmo bolso.
  const semPrazo = goals.filter((g) => g.monthlyNeeded == null && g.missing > 0);
  const buracoTotal = semPrazo.reduce((s, g) => s + g.missing, 0);
  for (const g of semPrazo) {
    const fatia = buracoTotal > 0 ? (g.missing / buracoTotal) * freeMonthly : 0;
    g.suggestedMonthly = fatia > 0 ? fatia : null;
    g.etaMonths = fatia > 0 ? Math.ceil(g.missing / fatia) : null;
    g.etaMonth = g.etaMonths != null ? addMonthsKey(HOJE().slice(0, 7), g.etaMonths) : null;
  }

  const queue: Plan['suggestion']['queue'] = [];

  if (reserveGoal) {
    const piso = ind.essentialMonthly * 3;
    const faltaPiso = Math.max(piso - saved, 0);
    if (faltaPiso > 0) {
      queue.push({
        goalId: reserveGoal.id,
        label: 'Reserva até 3 meses',
        amount: faltaPiso,
        monthly: freeMonthly > 0 ? freeMonthly : null,
        etaMonths: freeMonthly > 0 ? Math.ceil(faltaPiso / freeMonthly) : null,
        why: 'O piso. Sem ele, um imprevisto vira parcela.',
      });
    }
  }

  for (const g of goals) {
    if (g.kind === 'reserve' || g.missing === 0) continue;
    if (g.monthlyNeeded != null) {
      queue.push({
        goalId: g.id,
        label: g.name,
        amount: g.missing,
        monthly: g.monthlyNeeded,
        etaMonths: g.monthsLeft,
        why: g.monthsLeft === 0 ? 'O prazo é agora' : `${g.monthsLeft} meses até a data`,
      });
    }
  }

  if (reserveGoal && reserveGoal.missing > 0) {
    const piso = ind.essentialMonthly * 3;
    const restante = Math.max(reserveGoal.target - Math.max(saved, piso), 0);
    if (restante > 0) {
      queue.push({
        goalId: reserveGoal.id,
        label: `Reserva até ${reserveGoal.reserve_months ?? 6} meses`,
        amount: restante,
        monthly: reserveGoal.suggestedMonthly,
        etaMonths: reserveGoal.etaMonths,
        why: 'Renda variável pede a ponta de cima da faixa de 3 a 6 meses.',
      });
    }
  }

  for (const g of goals) {
    if (g.kind === 'reserve' || g.missing === 0 || g.monthlyNeeded != null) continue;
    queue.push({
      goalId: g.id,
      label: g.name,
      amount: g.missing,
      monthly: g.suggestedMonthly,
      etaMonths: g.etaMonths,
      why: 'Sem prazo definido',
    });
  }

  return {
    indicators: ind,
    goals,
    reserve: {
      goal: reserveGoal,
      essentialMonthly: ind.essentialMonthly,
      tiers: [3, 6, 12].map((months) => ({ months, amount: ind.essentialMonthly * months })),
      saved,
      autonomyMonths,
    },
    balances: {
      ...balances,
      cardsNext: agenda.next,
      cardsUntil: agenda.until ? agenda.until.slice(0, 7) : null,
    },
    suggestion: { available, target, committed, basis, capacity, freeMonthly, queue },
  };
}
