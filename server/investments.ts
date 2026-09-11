/**
 * A carteira.
 *
 * Um limite que vale repetir aqui, porque e esta a tela onde a tentacao
 * aparece: o app MOSTRA o que voce tem e o que aconteceu com ele. Nao diz o que
 * comprar, o que vender, nem se a carteira esta bem montada. Recomendacao de
 * produto financeiro exige habilitacao que nem eu nem o app temos.
 *
 * Duas fontes, e cada uma responde uma pergunta:
 *
 *   investments           o retrato de AGORA: posicao, quantidade, cotacao.
 *                         Cada sync apaga e regrava.
 *   investment_movements  o que ACONTECEU: provento, compra, venda, por ativo.
 *                         Nunca e apagada -- a posicao some quando zera, e o
 *                         que ela rendeu nao pode sumir junto.
 *
 * O que continua fora, de proposito: lucro de acao e FII. O Pluggy devolve
 * compra (BUY) so para renda fixa; para renda variavel nao ha preco pago, e um
 * resultado calculado sobre custo inventado seria pior do que nenhum. Renda
 * fixa e diferente -- a aplicacao e o resgate estao la, com valor, e o
 * rendimento sai por subtracao, sem estimativa nenhuma.
 */
import { db } from './db.ts';
import { caixinhaCurrent, snapshotHistory, type SnapshotPoint } from './snapshots.ts';

/* ------------------------------------------------------------------ *
 * Classe do ativo
 * ------------------------------------------------------------------ */

export interface AssetClass {
  key: 'fii' | 'acoes' | 'bdr' | 'etf' | 'direitos' | 'rf' | 'fundos' | 'titulos' | 'outros';
  label: string;
  /** Renda variavel oscila e nao e reserva de emergencia. A tela precisa saber. */
  variable: boolean;
}

const CLASSES: Record<AssetClass['key'], AssetClass> = {
  fii: { key: 'fii', label: 'Fundos imobiliários', variable: true },
  acoes: { key: 'acoes', label: 'Ações', variable: true },
  bdr: { key: 'bdr', label: 'BDRs', variable: true },
  etf: { key: 'etf', label: 'ETFs', variable: true },
  direitos: { key: 'direitos', label: 'Direitos de subscrição', variable: true },
  rf: { key: 'rf', label: 'Renda fixa', variable: false },
  fundos: { key: 'fundos', label: 'Fundos', variable: false },
  titulos: { key: 'titulos', label: 'Títulos', variable: false },
  outros: { key: 'outros', label: 'Outros', variable: false },
};

/**
 * A classe sai do EMISSOR e do TICKER, nao do `subtype` do Pluggy.
 *
 * O `subtype` ja mudou por baixo da gente: FII vinha como REAL_ESTATE_FUND e
 * passou a vir como STOCK, e a tela comecou a dizer "Acoes 100%" para uma
 * carteira que era 97% FII. Ele continua sendo lido -- quando diz algo
 * especifico, vale --, mas nao e mais a unica fonte.
 *
 *   emissor com IMOB/FII   fundo imobiliario (BTLG11, MCCI11, SNCI11...)
 *   ticker em 32-35        BDR (ROXO34)
 *   ticker em 12-15        direito de subscricao (BTLG12, RECR12)
 *   resto de EQUITY        acao -- inclusive units em 11, que nao sao FII
 *
 * O emissor e o que separa FII de unit: os dois terminam em 11.
 */
export function classifyAsset(
  type: string,
  subtype: string | null,
  code: string | null,
  issuer: string | null,
): AssetClass {
  if (type === 'FIXED_INCOME') return CLASSES.rf;
  if (type === 'MUTUAL_FUND') return CLASSES.fundos;
  if (type === 'SECURITY') return CLASSES.titulos;
  if (type !== 'EQUITY' && type !== 'ETF') return CLASSES.outros;

  const emissor = (issuer ?? '').toUpperCase();
  const sufixo = Number((code ?? '').match(/(\d+)$/)?.[1] ?? NaN);

  if (subtype === 'REAL_ESTATE_FUND' || /\bFII\b|IMOB/.test(emissor)) return CLASSES.fii;
  if (subtype === 'BDR' || (sufixo >= 32 && sufixo <= 35)) return CLASSES.bdr;
  if (subtype === 'ETF' || type === 'ETF') return CLASSES.etf;
  if (sufixo >= 12 && sufixo <= 15) return CLASSES.direitos;
  return CLASSES.acoes;
}

/* ------------------------------------------------------------------ *
 * Formato
 * ------------------------------------------------------------------ */

export interface Position {
  id: string;
  institution: string | null;
  name: string;
  code: string | null;
  issuer: string | null;
  type: string;
  subtype: string | null;
  quantity: number | null;
  unitValue: number | null;
  balance: number;
  status: string | null;
  quoteDate: string | null;
  dueDate: string | null;
  /** Proventos que ESTA posicao pagou nos ultimos 12 meses. */
  income12m: number;
}

export interface PortfolioGroup {
  key: AssetClass['key'];
  label: string;
  variable: boolean;
  total: number;
  share: number;
  positions: Position[];
}

export interface MonthAmount {
  month: string;
  amount: number;
}

export interface IncomeByAsset {
  code: string;
  classLabel: string;
  total: number;
  payments: number;
  /** Media por pagamento, nao por mes: um FII que parou de pagar nao dilui. */
  average: number;
  last: string;
  /** Ainda na carteira? Provento de posicao vendida e passado, nao expectativa. */
  active: boolean;
}

export interface FixedIncomeItem {
  id: string;
  name: string;
  applied: number;
  redeemed: number;
  /** Rendimento realizado. Null enquanto a aplicacao nao foi resgatada. */
  earned: number | null;
  firstDate: string;
  lastDate: string;
  days: number;
  open: boolean;
}

export interface SaleItem {
  code: string;
  classLabel: string;
  date: string;
  amount: number;
}

export interface FlowMonth {
  month: string;
  /** Compras registradas pelo Pluggy. */
  contributed: number;
  /** Vendas e resgates. */
  redeemed: number;
  /** Proventos. */
  income: number;
}

export interface ClosedPosition {
  code: string;
  classLabel: string;
  income: number;
  sold: number;
  /** Data da venda. Null quando a posicao saiu sem venda registrada. */
  soldDate: string | null;
  /** Ultimo movimento -- pode ser um provento pago depois da venda. */
  lastDate: string;
}

export interface Portfolio {
  total: number;
  /** Total em renda variavel (acoes, FIIs, BDRs, ETFs). */
  variable: number;
  /** Total em renda fixa e fundos. */
  fixed: number;
  /** Saldo da reserva na caixinha (RDB), reconstruido dos fluxos. */
  caixinha: number;
  positions: number;
  /** Posicoes encerradas que tem historia -- ticker ou movimentacao. */
  closed: number;
  /** Data da cotacao mais antiga entre as posicoes ativas. */
  oldestQuote: string | null;
  institutions: string[];
  groups: PortfolioGroup[];
  /** Retratos diarios, usados pelas sparklines do Painel. */
  history: SnapshotPoint[];

  income: {
    total12m: number;
    payments12m: number;
    /** Media mensal sobre os 12 meses, contando os meses sem provento. */
    monthlyAverage: number;
    monthly: MonthAmount[];
    byAsset: IncomeByAsset[];
  };
  fixedIncome: {
    applied: number;
    redeemed: number;
    /** Soma do rendimento das aplicacoes ja resgatadas. */
    earned: number;
    items: FixedIncomeItem[];
  };
  sales: { total12m: number; items: SaleItem[] };
  flows: FlowMonth[];
  closedPositions: ClosedPosition[];
  /** Data do movimento mais antigo registrado. Antes disso, o app nao sabe. */
  movementsSince: string | null;
}

/* ------------------------------------------------------------------ *
 * Montagem
 * ------------------------------------------------------------------ */

interface MovementRow {
  investmentId: string;
  code: string | null;
  name: string | null;
  issuer: string | null;
  type: string;
  subtype: string | null;
  kind: string;
  date: string;
  amount: number;
}

/** "AAAA-MM" dos ultimos 12 meses, do mais antigo ao atual. */
function lastTwelveMonths(today = new Date()): string[] {
  const out: string[] = [];
  for (let i = 11; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(today.getFullYear(), today.getMonth() - i, 1));
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return out;
}

/**
 * "CDB - NU FINANCEIRA S.A. - SOCIEDADE DE CREDITO..." vira "CDB Nu Financeira".
 * Lote sem nome e o RDB da caixinha -- e assim que ele aparece no app do banco.
 */
function fixedIncomeName(name: string | null): string {
  if (!name || !name.trim()) return 'RDB (caixinha)';
  const [produto, emissor] = name.split(' - ');
  const curto = (emissor ?? '')
    .replace(/S\.?A\.?.*$/i, '')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w.charAt(0) + w.slice(1).toLowerCase())
    .join(' ');
  return curto ? `${produto!.trim()} ${curto}` : produto!.trim();
}

function daysBetween(a: string, b: string): number {
  return Math.max(0, Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000));
}

export function portfolio(): Portfolio {
  const rows = db
    .prepare(`
      SELECT id, institution, name, code, issuer, type, subtype,
             quantity, unit_value AS unitValue, balance, status,
             quote_date AS quoteDate, due_date AS dueDate
        FROM investments
       ORDER BY balance DESC
    `)
    .all() as Omit<Position, 'income12m'>[];

  const movements = db
    .prepare(`
      SELECT investment_id AS investmentId, code, name, issuer, type, subtype,
             kind, date, amount
        FROM investment_movements
       ORDER BY date
    `)
    .all() as MovementRow[];

  const meses = lastTwelveMonths();
  const desde = `${meses[0]}-01`;
  const recentes = movements.filter((m) => m.date >= desde);

  /* ---- Proventos ------------------------------------------------- */

  const proventos = recentes.filter((m) => m.kind === 'INTEREST');
  const porMes = new Map(meses.map((m) => [m, 0]));
  for (const p of proventos) {
    const k = p.date.slice(0, 7);
    if (porMes.has(k)) porMes.set(k, porMes.get(k)! + p.amount);
  }

  const ativosAgora = new Set(rows.filter((r) => r.balance > 0).map((r) => r.code).filter(Boolean));
  const porAtivo = new Map<string, IncomeByAsset>();
  for (const p of proventos) {
    const code = p.code ?? p.name ?? '—';
    const cls = classifyAsset(p.type, p.subtype, p.code, p.issuer);
    const a = porAtivo.get(code) ?? {
      code,
      classLabel: cls.label,
      total: 0,
      payments: 0,
      average: 0,
      last: p.date,
      active: ativosAgora.has(code),
    };
    a.total += p.amount;
    a.payments += 1;
    if (p.date > a.last) a.last = p.date;
    porAtivo.set(code, a);
  }
  for (const a of porAtivo.values()) a.average = a.payments > 0 ? a.total / a.payments : 0;

  const incomeTotal = proventos.reduce((s, p) => s + p.amount, 0);

  /* ---- Renda fixa: aplicacao a aplicacao ------------------------- */

  const saldoPorId = new Map(rows.map((r) => [r.id, r.balance]));
  const rfPorId = new Map<string, MovementRow[]>();
  for (const m of movements) {
    if (m.type !== 'FIXED_INCOME') continue;
    const lista = rfPorId.get(m.investmentId) ?? [];
    lista.push(m);
    rfPorId.set(m.investmentId, lista);
  }

  const rfItems: FixedIncomeItem[] = [];
  for (const [id, lista] of rfPorId) {
    const applied = lista.filter((m) => m.kind === 'BUY').reduce((s, m) => s + m.amount, 0);
    const redeemed = lista.filter((m) => m.kind === 'SELL').reduce((s, m) => s + m.amount, 0);
    if (applied === 0 && redeemed === 0) continue;
    // Aberta = ainda tem saldo no retrato de hoje. Rendimento de aplicacao
    // aberta e marcacao, nao dinheiro -- so entra na conta quando resgata.
    const open = (saldoPorId.get(id) ?? 0) > 0;
    const firstDate = lista[0]!.date;
    const lastDate = lista[lista.length - 1]!.date;
    rfItems.push({
      id,
      name: fixedIncomeName(lista[0]!.name),
      applied,
      redeemed,
      earned: open ? null : redeemed - applied,
      firstDate,
      lastDate,
      days: daysBetween(firstDate, lastDate),
      open,
    });
  }
  rfItems.sort((a, b) => b.firstDate.localeCompare(a.firstDate));

  /* ---- Vendas de renda variavel ---------------------------------- */

  const vendas: SaleItem[] = recentes
    .filter((m) => m.kind === 'SELL' && m.type !== 'FIXED_INCOME' && m.amount >= 1)
    .map((m) => ({
      code: m.code ?? m.name ?? '—',
      classLabel: classifyAsset(m.type, m.subtype, m.code, m.issuer).label,
      date: m.date,
      amount: m.amount,
    }))
    .sort((a, b) => b.date.localeCompare(a.date));

  /* ---- Fluxo por mes --------------------------------------------- */

  const fluxo = new Map<string, FlowMonth>(
    meses.map((m) => [m, { month: m, contributed: 0, redeemed: 0, income: 0 }]),
  );
  for (const m of recentes) {
    const f = fluxo.get(m.date.slice(0, 7));
    if (!f) continue;
    if (m.kind === 'BUY') f.contributed += m.amount;
    else if (m.kind === 'SELL') f.redeemed += m.amount;
    else if (m.kind === 'INTEREST') f.income += m.amount;
  }

  /* ---- Posicoes ativas e agrupamento ----------------------------- */

  const provento12mPorCodigo = new Map([...porAtivo.values()].map((a) => [a.code, a.total]));
  const ativas: Position[] = rows
    .filter((r) => r.balance > 0)
    .map((r) => ({ ...r, income12m: provento12mPorCodigo.get(r.code ?? '') ?? 0 }));

  // A caixinha (RDB) nao vem como posicao do Pluggy -- e reconstruida dos
  // aportes e resgates. Entra como renda fixa, que e o que ela e, mas so
  // quando tem saldo: uma reserva zerada nao e uma linha na carteira.
  const caixinha = caixinhaCurrent();
  if (caixinha > 0) {
    ativas.push({
      id: 'caixinha-rdb',
      institution: 'Nubank',
      name: 'Caixinha (Reserva de emergência)',
      code: null,
      issuer: 'Nubank — RDB, renda fixa',
      type: 'FIXED_INCOME',
      subtype: 'RDB',
      quantity: null,
      unitValue: null,
      balance: caixinha,
      status: 'ACTIVE',
      quoteDate: null,
      dueDate: null,
      income12m: 0,
    });
  }

  const total = ativas.reduce((s, r) => s + r.balance, 0);

  const porGrupo = new Map<string, PortfolioGroup>();
  for (const p of ativas) {
    const c = classifyAsset(p.type, p.subtype, p.code, p.issuer);
    let grupo = porGrupo.get(c.key);
    if (!grupo) {
      grupo = { key: c.key, label: c.label, variable: c.variable, total: 0, share: 0, positions: [] };
      porGrupo.set(c.key, grupo);
    }
    grupo.total += p.balance;
    grupo.positions.push(p);
  }
  const groups = [...porGrupo.values()].sort((a, b) => b.total - a.total);
  for (const g of groups) g.share = total > 0 ? g.total / total : 0;

  /* ---- Encerradas ------------------------------------------------ */

  /*
   * So as que tem historia. O Pluggy devolve dezenas de lotes de renda fixa
   * sem nome e sem movimento -- contar esses como "posicoes encerradas" fazia
   * a tela anunciar 28 encerradas numa carteira que vendeu quatro papeis.
   */
  const closedPositions: ClosedPosition[] = [];
  for (const r of rows) {
    if (r.balance > 0 || !r.code) continue;
    const dele = movements.filter((m) => m.investmentId === r.id);
    const income = dele.filter((m) => m.kind === 'INTEREST').reduce((s, m) => s + m.amount, 0);
    const vendas = dele.filter((m) => m.kind === 'SELL');
    const sold = vendas.reduce((s, m) => s + m.amount, 0);
    if (income === 0 && sold < 1) continue;
    closedPositions.push({
      code: r.code,
      classLabel: classifyAsset(r.type, r.subtype, r.code, r.issuer).label,
      income,
      sold,
      /*
       * A data da VENDA, não a do último movimento. FII paga em agosto o
       * provento de quem tinha a cota em julho: BTLG11 foi vendido em 06/jul e
       * recebeu provento em 25/ago, e a tela dizia que ele "saiu" em agosto.
       */
      soldDate: vendas.length ? vendas[vendas.length - 1]!.date : null,
      lastDate: dele.length ? dele[dele.length - 1]!.date : '',
    });
  }
  closedPositions.sort((a, b) => (b.soldDate ?? b.lastDate).localeCompare(a.soldDate ?? a.lastDate));

  const datas = ativas.map((p) => p.quoteDate).filter((d): d is string => Boolean(d)).sort();
  const closedRf = rfItems.filter((i) => !i.open);

  return {
    total,
    variable: groups.filter((g) => g.variable).reduce((s, g) => s + g.total, 0),
    fixed: groups.filter((g) => !g.variable).reduce((s, g) => s + g.total, 0),
    caixinha,
    positions: ativas.length,
    closed: closedPositions.length,
    oldestQuote: datas[0] ?? null,
    institutions: [...new Set(ativas.map((p) => p.institution).filter((i): i is string => Boolean(i)))],
    groups,
    history: snapshotHistory(),

    income: {
      total12m: incomeTotal,
      payments12m: proventos.length,
      monthlyAverage: incomeTotal / 12,
      monthly: meses.map((m) => ({ month: m, amount: porMes.get(m) ?? 0 })),
      byAsset: [...porAtivo.values()].sort((a, b) => b.total - a.total),
    },
    fixedIncome: {
      applied: closedRf.reduce((s, i) => s + i.applied, 0),
      redeemed: closedRf.reduce((s, i) => s + i.redeemed, 0),
      earned: closedRf.reduce((s, i) => s + (i.earned ?? 0), 0),
      items: rfItems,
    },
    sales: { total12m: vendas.reduce((s, v) => s + v.amount, 0), items: vendas },
    flows: [...fluxo.values()],
    closedPositions,
    movementsSince: movements[0]?.date ?? null,
  };
}
