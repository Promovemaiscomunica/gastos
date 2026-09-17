export type TxType = 'income' | 'expense' | 'savings';

/**
 * O que uma entrada de dinheiro significa. Só vale para receitas.
 *
 * `reimbursement` é o que muda número: sai da renda usada como denominador
 * das metas, da taxa de poupança e do comprometimento — e a despesa que ele
 * quita é abatida junto.
 */
export type IncomeKind = 'fixed' | 'variable' | 'reimbursement';

export interface Category {
  id: number;
  name: string;
  type: TxType;
  sort_order: number;
  /** Cor fixa da categoria, usada em toda a interface. */
  color: string | null;
  /** Nome de um ícone lucide; a interface resolve o desenho. */
  icon: string | null;
  /** Gasto que continua existindo sem renda — base dos meses de autonomia. */
  essential: number;
  /** Só em receitas. Nulo conta como `variable`. */
  income_kind: IncomeKind | null;
  archived: number;
  /** Quantos lançamentos usam a categoria (ignorados não contam). */
  uses: number;
  /** Soma absoluta desses lançamentos. */
  total: number;
  last_used: string | null;
}

export interface Account {
  id: number;
  name: string;
  institution: string | null;
  kind: 'bank' | 'credit';
  balance: number | null;
  closing_day: number | null;
  due_day: number | null;
  source: string;
  last_sync_at: string | null;
  /** Nome que veio do banco, quando você renomeou a conta. */
  bank_name?: string | null;
}

export interface Transaction {
  id: number;
  date: string;
  effective_date: string;
  description: string;
  /** O nome que você deu. Quando existe, é o que a tela mostra. */
  alias: string | null;
  merchant: string | null;
  amount: number;
  /** Compra internacional: valor e moeda originais (US$ 21,52). Nulo se nacional. */
  original_amount: number | null;
  original_currency: string | null;
  type: TxType;
  category_id: number | null;
  category_name: string | null;
  category_source: 'none' | 'rule' | 'manual' | 'provider';
  installment_current: number | null;
  installment_total: number | null;
  account_name: string | null;
  account_kind: 'bank' | 'credit' | null;
  source: string;
  ignored: number;
  notes: string | null;
}

/**
 * Uma regra, com o ALCANCE dela medido agora.
 *
 * `hits` continua no banco por compatibilidade, mas não é o que a tela mostra:
 * é um contador cumulativo que conta duas vezes quando você reaplica e nunca
 * desconta. Os números abaixo são recalculados contra os lançamentos que
 * existem hoje. A régua está em `server/rules.ts`.
 */
export interface Rule {
  id: number;
  pattern: string;
  is_regex: number;
  category_id: number;
  category_name: string;
  category_color: string | null;
  category_icon: string | null;
  type: TxType;
  priority: number;
  hits: number;
  enabled: number;

  /** Casa com o padrão (mesmo tipo), vencendo ou não. */
  matches: number;
  /** É a primeira regra ligada a casar — é ela que categoriza. */
  wins: number;
  /** Casa, mas a categoria foi escolhida na mão: regra nenhuma encosta. */
  manual: number;
  /** Vence e hoje está em outra categoria: reaplicar mudaria estes. */
  wouldChange: number;
  /** Casa mas perde para uma regra que aponta para OUTRA categoria. */
  lostToOther: number;
  /** Quem pega os lançamentos desta regra antes dela. */
  shadowedBy: {
    id: number;
    pattern: string;
    count: number;
    categoryName: string;
    differs: boolean;
  } | null;
  /** Regex que não compila: o motor ignora a regra, em silêncio. */
  invalid: boolean;
}

export interface RulesOverview {
  rules: Rule[];
  totals: {
    transactions: number;
    /** Quantos lançamentos as regras pegam hoje. */
    covered: number;
    manual: number;
    /** Sem categoria e sem regra que os pegue. */
    orphans: number;
  };
}

export type RuleMatchStatus = 'vence' | 'protegido' | 'ofuscada' | 'nenhuma';

/** Um lançamento que a regra pega, e o que acontece com ele. */
export interface RuleMatch {
  id: number;
  date: string;
  description: string;
  amount: number;
  type: TxType;
  categoryId: number | null;
  categoryName: string | null;
  categorySource: string;
  status: RuleMatchStatus;
  winner: { id: number; pattern: string; categoryName: string } | null;
  changes: boolean;
}

/** O que um padrão pegaria, antes de virar regra. */
export interface RulePreview {
  matches: number;
  wins: number;
  manual: number;
  changes: number;
  invalid: boolean;
  samples: { id: number; date: string; description: string; amount: number; categoryName: string | null }[];
}

export interface BreakdownRow {
  type: TxType;
  categoryId: number | null;
  categoryName: string;
  color: string | null;
  /** Nome de um ícone lucide; a interface resolve o desenho. */
  icon: string | null;
  /** Só em receitas. Nulo conta como `variable`. */
  incomeKind: IncomeKind | null;
  tracked: number;
  budget: number;
}

export interface Installment {
  key: string;
  description: string;
  total: number;
  /** Parcelas cuja fatura já venceu. */
  paid: number;
  /** Parcelas que ainda vão ser cobradas. */
  remaining: number;
  perMonth: number;
  remainingAmount: number;
  /** Dia da compra original, igual em todas as parcelas. */
  purchaseDate: string | null;
  categoryName: string | null;
}

export interface TransactionPage {
  rows: Transaction[];
  total: number;
  income: number;
  expense: number;
}

export interface Merchant {
  name: string;
  times: number;
  total: number;
  categoryName: string | null;
  categoryColor: string | null;
}

export interface Recurring {
  name: string;
  /** Assinatura ou conta fixa — decidido pela sua categoria "Assinaturas". */
  kind: 'subscription' | 'fixed';
  /** Meses em que houve cobrança. */
  months: number;
  /** Lançamentos somados — pode ser mais de um no mesmo mês. */
  charges: number;
  /** Média do total de cada mês, não de cada lançamento. */
  avgAmount: number;
  minAmount: number;
  maxAmount: number;
  /** Quanto custa em 12 meses no ritmo atual. */
  yearlyImpact: number;
  /** Dia típico da cobrança. */
  billingDay: number;
  firstDate: string;
  lastDate: string;
  categoryName: string | null;
  categoryColor: string | null;
}

export interface ProjectedCategory {
  categoryId: number | null;
  categoryName: string;
  budget: number;
  baseline: number;
  committed: number;
  projected: number;
  overCommitted: boolean;
}

export interface ProjectedMonth {
  year: number;
  month: number;
  income: number;
  expense: number;
  savings: number;
  balance: number;
  committed: number;
  /** 13º, férias e afins que caem neste mês — já somados em . */
  extraIncome: { label: string; amount: number }[];
  categories: ProjectedCategory[];
}

/* --- Placar da projeção ------------------------------------------------ */

/** Veredito de um mês fechado. A régua está em `server/accuracy.ts`. */
export type Verdict = 'acertou' | 'quase' | 'errou';

export interface MonthActual {
  /** AAAA-MM. */
  month: string;
  income: number;
  expense: number;
  savings: number;
  balance: number;
}

/**
 * Um mês já fechado, com o que a projeção dizia dele ao lado do que aconteceu.
 *
 * `source` separa previsão de reconstrução: `live` foi gravada no dia em que a
 * projeção rodou; `backfill` foi refeita depois, com data de corte no mês
 * anterior — honesta quanto às parcelas, mas ainda assim reconstrução.
 */
export interface ProjectionCheck {
  month: string;
  madeOn: string;
  lead: number;
  source: 'live' | 'backfill';
  projected: { income: number; expense: number; savings: number; balance: number; committed: number };
  actual: MonthActual;
  /** Realizado − projetado. Positivo = gastou mais do que a projeção dizia. */
  delta: { income: number; expense: number; balance: number };
  errorPct: number;
  verdict: Verdict;
}

export interface ScoreSummary {
  months: number;
  acertou: number;
  quase: number;
  errou: number;
  /** Erro absoluto mediano na despesa. */
  typicalError: number;
  /** Erro médio com sinal: positivo = a projeção erra para baixo. */
  bias: number;
  reconstructed: number;
  since: string | null;
}

export interface ProjectionScore {
  checks: ProjectionCheck[];
  summary: ScoreSummary;
  actuals: MonthActual[];
}


/**
 * Uma despesa que talvez seja o pagamento de uma fatura já contada aqui.
 *
 * Sugestão, não conclusão: o app não tem como provar que aquele Pix para o
 * Itaú quita a fatura do cartão do Itaú. Quem sabe é você.
 */
export interface BillPaymentSuggestion {
  id: number;
  date: string;
  amount: number;
  description: string;
  accountName: string;
  reason: string;
}

export interface MonthFlow {
  month: string;
  income: number;
  expense: number;
  essential: number;
  leftover: number;
  savingsRate: number;
}

export interface Goal {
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
  /** Alvo em reais — na reserva, meses x gasto essencial. */
  target: number;
  missing: number;
  progress: number;
  monthsLeft: number | null;
  monthlyNeeded: number | null;
  pace: 'adiantado' | 'no ritmo' | 'atrasado' | 'sem prazo' | 'concluída';
  /** Quanto separar por mês. Sem prazo, sai da sua capacidade de poupar. */
  suggestedMonthly: number | null;
  /** Em quantos meses chega, nesse ritmo. */
  etaMonths: number | null;
  /** Mês em que fecha (AAAA-MM), nesse ritmo. */
  etaMonth: string | null;
}

export interface LaborEvent {
  /** Único na lista: férias partidas geram dois eventos do mesmo kind. */
  id: string;
  kind: '13-1' | '13-2' | 'ferias' | 'fgts' | 'fgts-saque';
  label: string;
  /** Quando cai, em texto curto. */
  when: string;
  month: string;
  amount: number;
  note: string;
  /** O que de fato caiu na última ocorrência. */
  observed: { amount: number; month: string } | null;
  /** O valor é um teto: ainda perde INSS e IRRF. */
  ceiling?: boolean;
}

export interface VacationPeriod {
  /** Primeiro dia de gozo, AAAA-MM-DD. */
  start: string;
  days: number;
  /** O adiantamento da 1ª parcela do 13º saiu junto com estas férias. */
  advance13: boolean;
}

export interface VacationBalance {
  /** Mês em que o período aquisitivo reinicia, 1-12. */
  resetMonth: number;
  periodStart: string;
  nextReset: string;
  daysUsed: number;
  daysLeft: number;
}

export interface Labor {
  /** 13º, férias e FGTS se aplicam? Falso para regime sem esses direitos. */
  applies: boolean;
  baseSalary: number;
  grossSalary: number | null;
  monthsWorked: number;
  vacations: VacationPeriod[];
  vacationBalance: VacationBalance;
  /** A 1ª parcela do 13º já foi adiantada junto com férias neste ano. */
  advanced13: boolean;
  vacationMonth: string | null;
  vacationMonthSource: 'informado' | 'historico' | null;
  sellsVacationDays: boolean;
  events: LaborEvent[];
  untilDecember: number;
  tip: string | null;
  settings?: {
    grossSalary: string | null;
    admission: string | null;
    vacationMonth: string | null;
    vacationReset: string | null;
    vacations: string | null;
    fgtsBalance: string | null;
    sellVacationDays: string | null;
    birthday: string | null;
    fgtsAnniversary: string | null;
  };
}

export interface ExpectedIncome {
  /** Dias do mês em que a renda costuma cair, do seu perfil. */
  payDays?: number[];
  budget: number;
  received: number;
  /** O que o orçamento diz que ainda entra neste mês. */
  pending: number;
  rows: {
    categoryId: number;
    categoryName: string;
    color: string | null;
    icon: string | null;
    budget: number;
    received: number;
  }[];
}

export interface InstallmentSummary {
  purchases: number;
  remaining: number;
  nextMonth: number;
  nextMonthLabel: string;
}

export interface Plan {
  indicators: {
    monthsUsed: number;
    essentialMonthly: number;
    expenseMonthly: number;
    incomeMedian: number;
    incomeVolatility: number;
    savingsRate: { last: number; avg3: number; avg12: number; trend: number };
    /** A sobra, para contraste com o que de fato foi separado. */
    surplusRate: { avg3: number };
    /** Aporte do mês típico, em reais. */
    savedMonthly: number;
    split: { essential: number; discretionary: number; savings: number };
    costPerDay: number;
    /** Renda sem categoria: infla a taxa de poupança se for reembolso. */
    incomeUncategorized: { amount: number; share: number };
    series: MonthFlow[];
  };
  goals: Goal[];
  reserve: {
    goal: Goal | null;
    essentialMonthly: number;
    tiers: { months: number; amount: number }[];
    saved: number;
    autonomyMonths: number;
  };
  balances: {
    accounts: number;
    cards: number;
    /** Quanto dessa dívida vence até o fim deste mês. */
    cardsNext: number;
    /** Mês da última parcela já contratada (AAAA-MM). */
    cardsUntil: string | null;
  };
  suggestion: {
    available: number;
    target: number;
    committed: number;
    /** De onde saiu o ritmo: a sobra real, ou a meta de 20% da renda. */
    basis: 'sobra' | 'meta';
    capacity: number;
    freeMonthly: number;
    queue: {
      goalId: number | null;
      label: string;
      amount: number;
      monthly: number | null;
      etaMonths: number | null;
      why: string;
    }[];
  };
  labor: Labor;
}

export interface Position {
  id: string;
  institution: string | null;
  name: string;
  code: string | null;
  issuer: string | null;
  type: string;
  subtype: string | null;
  quantity: number | null;
  /** Cotação unitária na data. */
  unitValue: number | null;
  /** Valor de mercado. */
  balance: number;
  status: string | null;
  quoteDate: string | null;
  dueDate: string | null;
  /** Proventos que esta posição pagou nos últimos 12 meses. */
  income12m: number;
}

export interface PortfolioGroup {
  key: string;
  label: string;
  /** Renda variável não é reserva de emergência. */
  variable: boolean;
  total: number;
  share: number;
  positions: Position[];
}

export interface SnapshotPoint {
  date: string;
  /** Valor de mercado (renda variável + fixa do Pluggy). null quando reconstruído. */
  market: number | null;
  /** Reserva em RDB reconstruída dos fluxos. */
  caixinha: number;
  /** market + caixinha. null quando o mercado é desconhecido. */
  total: number | null;
  source: 'live' | 'backfill';
}

export interface IncomeByAsset {
  code: string;
  classLabel: string;
  total: number;
  payments: number;
  /** Média por pagamento. */
  average: number;
  last: string;
  /** Ainda na carteira? */
  active: boolean;
}

export interface FixedIncomeItem {
  id: string;
  name: string;
  applied: number;
  redeemed: number;
  /** Rendimento realizado. Null enquanto a aplicação não foi resgatada. */
  earned: number | null;
  firstDate: string;
  lastDate: string;
  days: number;
  open: boolean;
}

export interface Portfolio {
  total: number;
  variable: number;
  fixed: number;
  /** Saldo da reserva na caixinha (RDB). */
  caixinha: number;
  positions: number;
  /** Posições encerradas que têm história — ticker ou movimentação. */
  closed: number;
  oldestQuote: string | null;
  institutions: string[];
  groups: PortfolioGroup[];
  /** Retratos diários, usados pelas sparklines do Painel. */
  history: SnapshotPoint[];
  income: {
    total12m: number;
    payments12m: number;
    /** Média mensal sobre os 12 meses, contando os meses sem provento. */
    monthlyAverage: number;
    monthly: { month: string; amount: number }[];
    byAsset: IncomeByAsset[];
  };
  fixedIncome: { applied: number; redeemed: number; earned: number; items: FixedIncomeItem[] };
  sales: { total12m: number; items: { code: string; classLabel: string; date: string; amount: number }[] };
  flows: { month: string; contributed: number; redeemed: number; income: number }[];
  closedPositions: {
    code: string;
    classLabel: string;
    income: number;
    sold: number;
    /** Data da venda. Null quando a posição saiu sem venda registrada. */
    soldDate: string | null;
    /** Último movimento — pode ser um provento pago depois da venda. */
    lastDate: string;
  }[];
  /** Movimento mais antigo registrado. Antes disso, o app não sabe. */
  movementsSince: string | null;
}

/**
 * Um alerta: algo que ainda dá para mudar.
 *
 * `signature` é o número que motivou o alerta, arredondado. Dispensar guarda
 * id + assinatura, então o alerta volta sozinho quando o número piora.
 */
export interface Alert {
  id: string;
  kind:
    | 'budget-over'
    | 'budget-pace'
    | 'subscription-new'
    | 'subscription-up'
    | 'bill-above-average'
    | 'bill-payment-queue'
    | 'investment-withdrawal';
  /** danger = já aconteceu; warn = vai acontecer; info = só precisa de um olhar. */
  level: 'danger' | 'warn' | 'info';
  title: string;
  detail: string;
  /** O tamanho do alerta em reais — ordena a lista. */
  amount: number;
  signature: string;
  categoryId: number | null;
  accountId: number | null;
  /** Texto de busca, quando o alerta é sobre um estabelecimento. */
  search: string | null;
  /** Tipo do lançamento que o clique deve mostrar. Sem ele, assume despesa. */
  txType?: 'income' | 'expense' | 'savings';
  /** Piso de valor, para o clique cair na linha exata. */
  minAmount?: number;
  /** Data do lançamento que motivou o alerta, para o clique achar o mês. */
  date?: string;
}

export interface AlertFeed {
  alerts: Alert[];
  /** Quantos estão escondidos porque você dispensou. */
  dismissed: number;
  counts: { danger: number; warn: number; info: number };
}

/**
 * Arquivo → base64, para um backup viajar no corpo JSON. Em blocos: espalhar
 * um arquivo de megabytes num único `fromCharCode` estoura a pilha.
 */
export async function fileToBase64(f: File): Promise<string> {
  const bytes = new Uint8Array(await f.arrayBuffer());
  let binario = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binario += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binario);
}

/** Como a pessoa recebe. Decide se 13º, férias e FGTS entram nas contas. */
export type WorkRegime = 'clt' | 'servidor' | 'pj' | 'autonomo' | 'estudante' | 'aposentado' | 'outro';

export interface Profile {
  name: string | null;
  regime: WorkRegime | null;
  /** Dias do mês em que a renda costuma cair. */
  payDays: number[];
  onboardingDone: boolean;
  /** Já existe lançamento? Banco com dado não é primeiro uso. */
  hasData: boolean;
  /** Categoria de renda principal (a "Salário"), para o orçamento inicial. */
  incomeCategoryId: number | null;
  /** Já existe reserva em Metas? Só pode haver uma. */
  hasReserve: boolean;
}

/** O que falta para o app começar a responder de verdade. */
export interface Checklist {
  items: { id: 'dados' | 'classificar' | 'renda' | 'essenciais' | 'reserva'; done: boolean; detail: string }[];
  done: number;
  total: number;
  dismissed: boolean;
}

/** A atualizacao automatica do app instalado. Fora do Electron, desktop e false. */
export interface AppUpdate {
  desktop: boolean;
  current?: string | null;
  status?: 'idle' | 'downloading' | 'ready' | 'current' | 'error';
  version?: string | null;
  progress?: number;
  error?: string | null;
}

/** O que o X da janela faz: pergunta, esconde na bandeja ou fecha o app. */
export type OnClose = 'ask' | 'tray' | 'quit';

/** Opcoes da janela do app instalado. Fora do Electron, desktop e false. */
export interface AppSettings {
  desktop: boolean;
  openAtLogin?: boolean;
  /** Aberto pelo Windows no login, ja nasce escondido na bandeja. */
  startMinimized?: boolean;
  onClose?: OnClose;
}

export interface Status {
  institutions: number;
  accounts: number;
  /** Fim da última sincronização bem-sucedida. Null = nunca sincronizou. */
  lastSync: string | null;
  years: number[];
}

export interface Dashboard {
  year: number;
  month: number | null;
  /** Gasto essencial do mês típico (mediana de 6 meses fechados). */
  essentialTypical: number;
  kpis: {
    income: number;
    expense: number;
    savings: number;
    balance: number;
    /**
     * O que você SEPAROU sobre a renda — a soma dos lançamentos do tipo
     * poupança. Null quando não houve renda no período.
     */
    savingsRate: number | null;
    /** O que SOBROU sobre a renda. Capacidade, não decisão. */
    surplusRate: number | null;
    /** 20% da renda, em reais: quanto seria preciso separar. */
    savingsTarget: number;
    /** Parcelas do período sobre a renda. Null sem renda. Referência: 30%. */
    debtRatio: number | null;
    installmentsThisPeriod: number;
    /** Soma das categorias marcadas como essenciais. */
    /** Renda de verdade: sem reembolso. Denominador dos julgamentos. */
    incomeReal: number;
    /** O que entrou e não é renda sua. */
    reimbursed: number;
    /** Despesa já abatida do que te devolveram. */
    expenseNet: number;
    essentialExpense: number;
    /** Reserva declarada por você. Null quando ainda não existe. */
    reserveAmount: number | null;
    uncategorized: number;
    lastRecord: string | null;
    committedInstallments: number;
  };
  /** Mesmos KPIs do período anterior, para calcular a variação. */
  previous: Dashboard['kpis'];
  breakdown: BreakdownRow[];
  series: { month: number; income: number; expense: number; savings: number }[];
  installments: Installment[];
  installmentSummary: InstallmentSummary;
  /** A renda fixa do mês segundo o orçamento, e quanto dela já chegou. */
  expected: ExpectedIncome;
  merchants: Merchant[];
  recurring: Recurring[];
  years: number[];
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  // Só declara JSON quando existe corpo: o Fastify recusa com 400
  // (FST_ERR_CTP_EMPTY_JSON_BODY) um POST/DELETE que diz ser JSON e vem vazio.
  const headers = init?.body ? { 'Content-Type': 'application/json' } : undefined;

  const res = await fetch(`/api${path}`, { ...init, headers });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new Error(data?.error ?? `Erro ${res.status}`);
  return data as T;
}

export interface SuggestionBucket {
  /** Fração da base, 0-1. */
  pct: number;
  /** Quanto a regra reserva para o bolso. */
  amount: number;
  /** Quanto você gasta hoje nele, pela mediana. */
  current: number;
}

export interface CategorySuggestion {
  categoryId: number;
  suggested: number;
  /** Mediana mensal observada nos meses fechados. */
  typical: number;
  bucket: 'essentials' | 'rest' | 'savings' | 'income';
}

export interface BudgetSuggestion {
  base: { fixed: number; variable: number; total: number; months: number };
  essentials: SuggestionBucket;
  rest: SuggestionBucket;
  savings: SuggestionBucket;
  categories: CategorySuggestion[];
}

export const api = {
  categories: (includeArchived = false) =>
    request<Category[]>(`/categories${includeArchived ? '?includeArchived=1' : ''}`),
  createCategory: (body: {
    name: string; type: TxType; color?: string; icon?: string | null;
    essential?: boolean; incomeKind?: IncomeKind;
  }) => request<{ id: number }>('/categories', { method: 'POST', body: JSON.stringify(body) }),
  updateCategory: (
    id: number,
    body: {
      name?: string; color?: string; icon?: string | null;
      essential?: boolean; incomeKind?: IncomeKind;
      archived?: boolean; sortOrder?: number;
    },
  ) => request(`/categories/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  mergeCategory: (id: number, targetId: number) =>
    request<{ target: string; moved: number; rules: number }>(`/categories/${id}/merge`, {
      method: 'POST',
      body: JSON.stringify({ targetId }),
    }),

  status: () => request<Status>('/status'),

  alerts: (mode: string) => request<AlertFeed>(`/alerts?mode=${mode}`),
  dismissAlert: (id: string, signature: string) =>
    request<{ ok: boolean }>('/alerts/dismiss', {
      method: 'POST',
      body: JSON.stringify({ id, signature }),
    }),
  restoreAlerts: () => request<{ restored: number }>('/alerts/restore', { method: 'POST' }),

  investments: () => request<Portfolio>('/investments'),
  investmentsRefresh: () => request<{ positions: number }>('/investments/refresh', { method: 'POST' }),
  caixinhaSet: (balance: number) =>
    request<{ ok: boolean; balance: number }>('/investments/caixinha', {
      method: 'POST',
      body: JSON.stringify({ balance }),
    }),
  billSuggestions: () => request<BillPaymentSuggestion[]>('/internal/bill-suggestions'),
  matchBillPayments: () =>
    request<{ ok: boolean; marked: number }>('/internal/bill-payments', { method: 'POST' }),

  plan: (mode: string) => request<Plan>(`/plan?mode=${mode}`),
  labor: () => request<Labor>('/labor'),
  profile: () => request<Profile>('/profile'),
  updateProfile: (
    body: Partial<Pick<Profile, 'name' | 'regime' | 'payDays' | 'onboardingDone'>> & { essentialsReviewed?: boolean },
  ) =>
    request<Profile>('/profile', { method: 'PUT', body: JSON.stringify(body) }),
  checklist: () => request<Checklist>('/checklist'),
  dismissChecklist: () => request<{ ok: boolean }>('/checklist/dismiss', { method: 'POST' }),
  appUpdate: () => request<AppUpdate>('/app/update'),
  installAppUpdate: () => request<{ ok: boolean }>('/app/update/install', { method: 'POST' }),
  appSettings: () => request<AppSettings>('/app/settings'),
  updateAppSettings: (body: Partial<Pick<AppSettings, 'openAtLogin' | 'startMinimized' | 'onClose'>>) =>
    request<AppSettings>('/app/settings', { method: 'PUT', body: JSON.stringify(body) }),
  updateLabor: (body: Record<string, unknown>) =>
    request<Labor>('/labor', { method: 'PATCH', body: JSON.stringify(body) }),
  createGoal: (body: Record<string, unknown>) =>
    request<{ id: number }>('/goals', { method: 'POST', body: JSON.stringify(body) }),
  updateGoal: (id: number, body: Record<string, unknown>) =>
    request(`/goals/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteGoal: (id: number) => request(`/goals/${id}`, { method: 'DELETE' }),

  accounts: () => request<Account[]>('/accounts'),
  createAccount: (body: Record<string, unknown>) =>
    request('/accounts', { method: 'POST', body: JSON.stringify(body) }),
  updateAccount: (id: number, body: Record<string, unknown>) =>
    request<{ recalculated: number }>(`/accounts/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),

  transactions: (params: Record<string, string | number | boolean | undefined>) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') qs.set(k, String(v));
    return request<TransactionPage>(`/transactions?${qs}`);
  },
  bulkUpdate: (body: {
    ids: number[];
    categoryId?: number | null;
    ignored?: boolean;
    type?: TxType;
    alias?: string | null;
    /** Parcela editada leva as irmãs junto; o servidor assume `true`. */
    applyToGroup?: boolean;
  }) =>
    request<{ updated: number; group: number; typeChanged: TxType | null }>('/transactions/bulk', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  createTransaction: (body: Record<string, unknown>) =>
    request('/transactions', { method: 'POST', body: JSON.stringify(body) }),
  updateTransaction: (id: number, body: Record<string, unknown>) =>
    request<{
      ruleId: number | null;
      applied: number;
      group: number;
      /** Tipo novo, quando a categoria escolhida mudou o tipo do lançamento. */
      typeChanged: TxType | null;
    }>(`/transactions/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  rules: () => request<RulesOverview>('/rules'),
  createRule: (body: { pattern: string; isRegex: boolean; categoryId: number }) =>
    request<{ id: number; updated: number }>('/rules', { method: 'POST', body: JSON.stringify(body) }),
  updateRule: (
    id: number,
    body: { pattern?: string; isRegex?: boolean; categoryId?: number; enabled?: boolean },
  ) => request(`/rules/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteRule: (id: number) => request(`/rules/${id}`, { method: 'DELETE' }),
  /** A ordem inteira: a tela manda os ids na ordem que você arrumou. */
  reorderRules: (ids: number[]) =>
    request<{ rules: number }>('/rules/reorder', { method: 'POST', body: JSON.stringify({ ids }) }),
  ruleMatches: (id: number) =>
    request<{ total: number; items: RuleMatch[] }>(`/rules/${id}/matches`),
  applyRule: (id: number) =>
    request<{ updated: number }>(`/rules/${id}/apply`, { method: 'POST' }),
  rulePreview: (pattern: string, isRegex: boolean, categoryId: number) =>
    request<RulePreview>(
      `/rules/preview?pattern=${encodeURIComponent(pattern)}&isRegex=${isRegex}&categoryId=${categoryId}`,
    ),
  applyRules: (all: boolean) =>
    request<{ updated: number }>('/rules/apply', { method: 'POST', body: JSON.stringify({ all }) }),

  budgetSuggestion: () => request<BudgetSuggestion>('/budgets/suggestion'),
  budgets: (year: number) =>
    request<{ id: number; year: number; month: number; category_id: number; amount: number; category_name: string; type: TxType }[]>(
      `/budgets?year=${year}`,
    ),
  setBudget: (body: Record<string, unknown>) =>
    request('/budgets', { method: 'PUT', body: JSON.stringify(body) }),

  dashboard: (year: number, month: number | null, mode: string) =>
    request<Dashboard>(`/dashboard?year=${year}${month ? `&month=${month}` : ''}&mode=${mode}`),

  importFile: (body: { filename: string; content: string; accountId: number | null; creditCardBill: boolean }) =>
    request<{ inserted: number; updated: number; skipped: number; parsed: number }>('/import', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  projection: (months: number, mode: string) =>
    request<{ months: ProjectedMonth[] }>(`/projection?months=${months}&mode=${mode}`),
  projectionHistory: (mode: string) =>
    request<ProjectionScore>(`/projection/history?mode=${mode}`),

  connectToken: () =>
    request<{ accessToken: string }>('/pluggy/connect-token', { method: 'POST' }),
  addPluggyItem: (itemId: string, connector?: string | null) =>
    request<{ ok: boolean; connector?: string | null; status?: string; warning?: string }>(
      '/pluggy/items',
      { method: 'POST', body: JSON.stringify({ itemId, connector: connector ?? null }) },
    ),
  removePluggyItem: (itemId: string) =>
    request(`/pluggy/items/${itemId}`, { method: 'DELETE' }),

  pluggyCredentials: () =>
    request<{ configured: boolean; source: 'app' | 'env' | null; clientId: string | null }>('/pluggy/credentials'),
  savePluggyCredentials: (clientId: string, clientSecret: string) =>
    request<{ ok: boolean }>('/pluggy/credentials', {
      method: 'PUT',
      body: JSON.stringify({ clientId, clientSecret }),
    }),
  clearPluggyCredentials: () => request<{ ok: boolean }>('/pluggy/credentials', { method: 'DELETE' }),
  restoreBackup: (content: string) =>
    request<{ ok: boolean; restart: 'auto' | 'manual' }>('/backup/restore', {
      method: 'POST',
      body: JSON.stringify({ content }),
    }),
  pluggyStatus: () =>
    request<{
      configured: boolean;
      error?: string;
      items: {
        id: string;
        status: string;
        connector: string | null;
        lastUpdatedAt: string | null;
        error: string | null;
      }[];
    }>('/pluggy/status'),
  pluggySync: (refresh: boolean) =>
    request<{
      items: number; accounts: number; inserted: number; updated: number; skipped: number;
      errors: string[];
      /** Avisos que não são falha — conexão que atualiza no horário dela. */
      notes: string[];
    }>(
      '/pluggy/sync',
      { method: 'POST', body: JSON.stringify({ refresh }) },
    ),
};

export const BRL = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
  maximumFractionDigits: 0,
});

export const BRL_CENTS = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

/**
 * Valor na moeda de origem de uma compra internacional (ex.: "US$ 21,52").
 * Usa o Intl para pegar o símbolo certo; se a moeda for desconhecida, cai no
 * código ISO ("CHF 12,00").
 */
export function formatOriginal(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency }).format(amount);
  } catch {
    return `${currency} ${amount.toFixed(2)}`;
  }
}

export const MONTHS = [
  'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro',
];

export const MONTHS_SHORT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

export function formatDate(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${MONTHS_SHORT[Number(m) - 1]}/${y?.slice(2)}`;
}

export const TYPE_LABEL: Record<TxType, string> = {
  income: 'Receitas',
  expense: 'Despesas',
  savings: 'Poupança',
};
