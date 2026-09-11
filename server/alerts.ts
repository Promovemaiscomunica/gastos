/**
 * Alertas.
 *
 * A regra que atravessa o modulo: um alerta so existe se ainda da para fazer
 * alguma coisa a respeito. "Voce estourou o orcamento de agosto" no dia 3 de
 * setembro nao e alerta, e extrato. Por isso as tres familias aqui olham o
 * presente e projetam o fim do mes, nunca o mes que ja fechou:
 *
 *   1. Orcamento    o ritmo do mes corrente contra o que foi orcado -- no meio
 *                   do mes, quando ainda cabe frear.
 *   2. Assinatura   recorrente nova, ou recorrente que subiu de preco. E o
 *                   gasto que ninguem revisa porque ninguem ve.
 *   3. Fatura       cartao fechando nos proximos dias com valor acima da
 *                   media das ultimas faturas.
 *
 * O que este modulo NAO faz: julgar a compra. Ele mostra ritmo, variacao e
 * media. A decisao continua sua.
 *
 * Cada alerta carrega uma `signature` -- o numero que o motivou, arredondado.
 * Dispensar guarda id + assinatura, entao o alerta volta sozinho quando o
 * numero piora. Dispensar nao e o mesmo que resolver.
 */
import { db } from './db.ts';
import { dateCol, merchantKey, type DateMode } from './queries.ts';
import { effectiveDateFor, MONTH_NAMES_PT } from './dates.ts';
import { median } from './plan.ts';
import { billPaymentSuggestions } from './internal.ts';

export type AlertKind =
  | 'budget-over'
  | 'budget-pace'
  | 'subscription-new'
  | 'subscription-up'
  | 'bill-above-average'
  | 'bill-payment-queue'
  | 'investment-withdrawal';

/** danger = ja aconteceu; warn = vai acontecer; info = so precisa de um olhar. */
export type AlertLevel = 'danger' | 'warn' | 'info';

export interface Alert {
  /** Estavel entre execucoes: e a chave da dispensa. */
  id: string;
  kind: AlertKind;
  level: AlertLevel;
  title: string;
  detail: string;
  /** O numero em reais que da tamanho ao alerta. Ordena a lista. */
  amount: number;
  /** Numero que motivou o alerta, arredondado. Muda -> o alerta volta. */
  signature: string;
  /** Para o clique levar aos lancamentos certos. */
  categoryId: number | null;
  accountId: number | null;
  /** Texto de busca, quando o alerta e sobre um estabelecimento. */
  search: string | null;
  /**
   * Tipo do lancamento que o clique deve mostrar.
   *
   * Quase todo alerta e sobre despesa, e o drill assumia isso. O de resgate
   * nao: ele fala de uma RECEITA que talvez nao devesse ser uma. Sem este
   * campo, o clique levava para uma lista vazia.
   */
  txType?: 'income' | 'expense' | 'savings';
  /** Valor minimo do filtro, para o clique cair na linha exata. */
  minAmount?: number;
  /**
   * Data do lancamento que motivou o alerta.
   *
   * Sem ela o clique caia num mes vazio: o alerta e sobre agosto e a tela
   * estava em setembro. Alerta que leva para lugar nenhum e pior do que alerta
   * nenhum -- ensina a ignorar a lista.
   */
  date?: string;
}

const LEVEL_RANK: Record<AlertLevel, number> = { danger: 0, warn: 1, info: 2 };

const pad = (n: number) => String(n).padStart(2, '0');

function todayISO(d = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function daysInMonth(year: number, month1: number): number {
  return new Date(Date.UTC(year, month1, 0)).getUTCDate();
}

function addDaysISO(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function daysBetween(fromISO: string, toISO: string): number {
  const a = Date.parse(`${fromISO}T00:00:00Z`);
  const b = Date.parse(`${toISO}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

/** Arredonda para dezenas de real: variacao de centavos nao e novidade. */
function sig(value: number): string {
  return String(Math.round(value / 10) * 10);
}

const brl = (v: number) =>
  v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });

const pctText = (v: number) => `${Math.round(v * 100)}%`;

/* ------------------------------------------------------------------ *
 * 1. Orcamento -- no meio do mes
 * ------------------------------------------------------------------ */

/**
 * O ritmo, nao o saldo.
 *
 * Gastar 60% do orcamento e otimo no dia 25 e pessimo no dia 8. A projecao
 * linear (`gasto / fracao do mes decorrida`) e grosseira de proposito: ela
 * responde "se o resto do mes for como o comeco, onde isso termina?", que e a
 * pergunta que da tempo de mudar de ideia.
 *
 * O piso de 20% do mes decorrido existe porque nos primeiros dias a divisao
 * explode: R$ 80 no dia 2 projetariam R$ 1.200, e o app gritaria todo dia 2.
 */
function budgetAlerts(mode: DateMode, today: string): Alert[] {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const day = Number(today.slice(8, 10));
  const dim = daysInMonth(year, month);
  const elapsed = day / dim;
  const daysLeft = dim - day;

  const col = dateCol(mode);
  const from = `${year}-${pad(month)}-01`;
  const to = `${year}-${pad(month)}-${pad(dim)}`;

  const budgets = db
    .prepare(`
      SELECT b.category_id AS categoryId, c.name AS name, b.amount AS budget
        FROM budgets b
        JOIN categories c ON c.id = b.category_id
       WHERE b.year = ? AND b.month = ? AND b.amount > 0 AND c.type = 'expense' AND c.archived = 0
    `)
    .all(year, month) as { categoryId: number; name: string; budget: number }[];

  if (budgets.length === 0) return [];

  const spentRows = db
    .prepare(`
      SELECT t.category_id AS categoryId, COALESCE(SUM(t.amount), 0) AS spent
        FROM transactions t
       WHERE t.ignored = 0 AND t.type = 'expense'
         AND ${col} >= ? AND ${col} <= ?
       GROUP BY t.category_id
    `)
    .all(from, to) as { categoryId: number | null; spent: number }[];

  const spentBy = new Map<number, number>();
  for (const r of spentRows) if (r.categoryId != null) spentBy.set(r.categoryId, r.spent);

  const out: Alert[] = [];

  const judge = (
    key: string,
    label: string,
    categoryId: number | null,
    budget: number,
    spent: number,
  ): void => {
    if (spent > budget) {
      const over = spent - budget;
      out.push({
        id: `budget-over:${key}:${year}-${pad(month)}`,
        kind: 'budget-over',
        level: 'danger',
        title: `${label} estourou o orçamento`,
        detail:
          `${brl(spent)} de ${brl(budget)} orçados` +
          (daysLeft > 0
            ? ` — ${brl(over)} acima, e ainda faltam ${daysLeft} dia${daysLeft > 1 ? 's' : ''} de mês.`
            : ` — ${brl(over)} acima, com o mês fechando.`),
        amount: over,
        signature: sig(spent),
        categoryId,
        accountId: null,
        search: null,
      });
      return;
    }

    // Nos primeiros 20% do mes a projecao linear e ruido, nao sinal.
    if (elapsed < 0.2 || daysLeft <= 0) return;

    const projected = spent / elapsed;
    if (projected <= budget * 1.05) return;

    out.push({
      id: `budget-pace:${key}:${year}-${pad(month)}`,
      kind: 'budget-pace',
      level: 'warn',
      title: `${label} vai estourar no ritmo atual`,
      detail:
        `${brl(spent)} em ${day} de ${dim} dias. Nesse ritmo o mês fecha em ` +
        `${brl(projected)}, contra ${brl(budget)} orçados. ` +
        `Sobram ${brl(Math.max(budget - spent, 0))} para ${daysLeft} dia${daysLeft > 1 ? 's' : ''}.`,
      amount: projected - budget,
      signature: sig(spent),
      categoryId,
      accountId: null,
      search: null,
    });
  };

  for (const b of budgets) {
    judge(String(b.categoryId), b.name, b.categoryId, b.budget, spentBy.get(b.categoryId) ?? 0);
  }

  // O total. Categoria por categoria da para compensar uma com a outra; o
  // total e o unico numero que diz se o mes inteiro cabe.
  const totalBudget = budgets.reduce((s, b) => s + b.budget, 0);
  const orcadas = new Set(budgets.map((b) => b.categoryId));
  const totalSpent = spentRows
    .filter((r) => r.categoryId != null && orcadas.has(r.categoryId))
    .reduce((s, r) => s + r.spent, 0);
  if (budgets.length > 1) judge('total', 'O mês', null, totalBudget, totalSpent);

  return out;
}

/* ------------------------------------------------------------------ *
 * 2. Assinaturas
 * ------------------------------------------------------------------ */

interface Bucket {
  label: string;
  /** YYYY-MM -> o que foi cobrado naquele mes e em quantas vezes. */
  byMonth: Map<string, { total: number; charges: number }>;
  firstDate: string;
  lastDate: string;
  categoryId: number | null;
}

/**
 * Assinatura nao e "gasto que se repete". E uma cobranca com contrato.
 *
 * A primeira versao deste modulo tratava qualquer estabelecimento recorrente
 * como assinatura, e o resultado foi uma lista de restaurantes: "Ifd*El
 * Matador subiu de preco (+202%)". Nao subiu -- voce pediu mais comida. O que
 * separa uma coisa da outra sao tres propriedades juntas, e nenhuma delas
 * basta sozinha:
 *
 *   1. Uma cobranca por mes. Duas idas ao mesmo bar no mesmo mes ja mostram
 *      que quem decide a data e voce, nao o contrato.
 *   2. Meses seguidos, sem buraco. Assinatura nao tira ferias.
 *   3. Valor praticamente igual todo mes. E daqui que "subiu de preco" tira o
 *      sentido: so da para dizer que um preco mudou se antes ele era um preco.
 *
 * A folga de 6% na estabilidade existe para assinatura cobrada em dolar, onde
 * o cambio move o valor sem que ninguem tenha reajustado nada.
 */
const ESTABILIDADE = 1.06;

/** Os meses estao em sequencia, sem pular nenhum? */
function consecutive(keys: string[]): boolean {
  for (let i = 1; i < keys.length; i += 1) {
    const [py, pm] = (keys[i - 1] ?? '').split('-').map(Number);
    const [cy, cm] = (keys[i] ?? '').split('-').map(Number);
    if ((cy ?? 0) * 12 + (cm ?? 0) !== (py ?? 0) * 12 + (pm ?? 0) + 1) return false;
  }
  return true;
}

/** Todos os valores dentro de uma faixa estreita: e um preco, nao um gasto. */
function stable(values: number[]): boolean {
  if (values.length === 0) return false;
  const min = Math.min(...values);
  const max = Math.max(...values);
  return min > 0 && max / min <= ESTABILIDADE;
}

function subscriptionBuckets(mode: DateMode, today: string): Bucket[] {
  const col = dateCol(mode);
  const rows = db
    .prepare(`
      SELECT COALESCE(NULLIF(TRIM(t.merchant), ''), t.description) AS raw,
             t.amount AS amount,
             ${col} AS date,
             t.category_id AS categoryId
        FROM transactions t
       WHERE t.ignored = 0 AND t.type = 'expense' AND t.installment_total IS NULL
         AND ${col} >= ? AND ${col} <= ?
    `)
    .all(addDaysISO(today, -550), today) as {
      raw: string; amount: number; date: string; categoryId: number | null;
    }[];

  const buckets = new Map<string, Bucket>();

  for (const r of rows) {
    // O mesmo agrupamento do resto do app: "NETFLIX.COM 4829" e
    // "NETFLIX.COM 7712" sao a mesma assinatura.
    const key = merchantKey(r.raw);
    if (key.length < 3) continue;

    let b = buckets.get(key);
    if (!b) {
      b = { label: r.raw, byMonth: new Map(), firstDate: r.date, lastDate: r.date, categoryId: r.categoryId };
      buckets.set(key, b);
    }
    const m = r.date.slice(0, 7);
    const cell = b.byMonth.get(m) ?? { total: 0, charges: 0 };
    b.byMonth.set(m, { total: cell.total + r.amount, charges: cell.charges + 1 });
    if (r.date < b.firstDate) b.firstDate = r.date;
    if (r.date > b.lastDate) {
      b.lastDate = r.date;
      b.categoryId = r.categoryId;
    }
  }

  return [...buckets.values()].filter((b) => {
    const meses = [...b.byMonth.keys()].sort();
    return (
      meses.length >= 2 &&
      // Uma cobranca por mes, sempre.
      [...b.byMonth.values()].every((c) => c.charges === 1) &&
      consecutive(meses) &&
      // Ainda ativa: uma assinatura cancelada em marco nao e alerta em setembro.
      daysBetween(b.lastDate, today) <= 45
    );
  });
}

function subscriptionAlerts(mode: DateMode, today: string): Alert[] {
  const out: Alert[] = [];

  for (const b of subscriptionBuckets(mode, today)) {
    const months = [...b.byMonth.entries()]
      .sort((a, c) => a[0].localeCompare(c[0]))
      .map(([month, cell]) => ({ month, amount: cell.total }));
    const last = months.at(-1);
    if (!last) continue;

    const idKey = merchantKey(b.label);

    /*
     * Nova: comecou nos ultimos ~100 dias e ja cobrou duas vezes, sempre o
     * mesmo valor. A segunda cobranca identica e o que separa assinatura de
     * compra avulsa -- e e nela que o teste gratis vira conta.
     */
    if (daysBetween(b.firstDate, today) <= 100 && months.length >= 2) {
      const valores = months.map((m) => m.amount);
      if (!stable(valores)) continue;

      const typical = median(valores);
      out.push({
        id: `subscription-new:${idKey}`,
        kind: 'subscription-new',
        level: 'info',
        title: `Assinatura nova: ${b.label}`,
        detail:
          `${brl(typical)} por mês desde ${b.firstDate.slice(8, 10)}/` +
          `${MONTH_NAMES_PT[Number(b.firstDate.slice(5, 7)) - 1]}, ` +
          `${months.length} cobranças iguais — ${brl(typical * 12)} por ano se ficar.`,
        amount: typical * 12,
        signature: sig(typical),
        categoryId: b.categoryId,
        accountId: null,
        search: b.label,
      });
      continue;
    }

    /*
     * Subiu de preco.
     *
     * A base sao os meses anteriores, e eles precisam ter sido estaveis entre
     * si: e o teste que impede "gastei mais neste mes" de virar "o preco
     * subiu". Os pisos de 10% e de R$ 3 tiram reajuste de centavo e ruido de
     * cambio; o de quatro meses garante que existia um preco antes.
     */
    if (months.length >= 4) {
      const anteriores = months.slice(0, -1).slice(-6).map((m) => m.amount);
      if (!stable(anteriores)) continue;

      const base = median(anteriores);
      const atual = last.amount;
      const diff = atual - base;

      if (base > 0 && diff >= 3 && atual >= base * 1.1) {
        out.push({
          id: `subscription-up:${idKey}`,
          kind: 'subscription-up',
          level: 'warn',
          title: `${b.label} subiu de preço`,
          detail:
            `De ${brl(base)} para ${brl(atual)} (+${pctText(diff / base)}) em ` +
            `${MONTH_NAMES_PT[Number(last.month.slice(5, 7)) - 1]} — ` +
            `${brl(diff * 12)} a mais por ano.`,
          amount: diff * 12,
          signature: sig(atual),
          categoryId: b.categoryId,
          accountId: null,
          search: b.label,
        });
      }
    }
  }

  return out;
}

/* ------------------------------------------------------------------ *
 * 3. Fatura fechando
 * ------------------------------------------------------------------ */

/** Proximo fechamento em ou depois de hoje. */
function nextClosing(today: string, closingDay: number): string {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const clamp = (y: number, m: number) => `${y}-${pad(m)}-${pad(Math.min(closingDay, daysInMonth(y, m)))}`;

  const thisMonth = clamp(year, month);
  if (today < thisMonth) return thisMonth;
  return month === 12 ? clamp(year + 1, 1) : clamp(year, month + 1);
}

/** Quantos dias antes do fechamento ainda vale avisar. */
const JANELA_FATURA = 7;

/**
 * A fatura que esta prestes a fechar, contra a media das que ja fecharam.
 *
 * O aviso so serve dentro da janela: depois do fechamento nao ha o que cortar,
 * antes dela o valor ainda nao significa nada. E a media exclui a propria
 * fatura aberta -- comparar um numero com uma media que o contem suaviza
 * exatamente o que se quer enxergar.
 */
function billAlerts(today: string): Alert[] {
  const cards = db
    .prepare(`
      SELECT id, COALESCE(NULLIF(TRIM(custom_name), ''), name) AS name,
             closing_day AS closingDay, due_day AS dueDay
        FROM accounts
       WHERE archived = 0 AND kind = 'credit'
         AND closing_day IS NOT NULL AND due_day IS NOT NULL
    `)
    .all() as { id: number; name: string; closingDay: number; dueDay: number }[];

  const out: Alert[] = [];

  for (const card of cards) {
    const closing = nextClosing(today, card.closingDay);
    const daysToClose = daysBetween(today, closing);
    if (daysToClose > JANELA_FATURA) continue;

    // O vencimento da fatura em que uma compra de hoje cairia: e a que fecha.
    const due = effectiveDateFor(today, card.closingDay, card.dueDay);

    const aberta = db
      .prepare(`
        SELECT COALESCE(SUM(amount), 0) AS total FROM transactions
         WHERE ignored = 0 AND type = 'expense' AND account_id = ? AND effective_date = ?
      `)
      .get(card.id, due) as { total: number };

    if (aberta.total <= 0) continue;

    const fechadas = db
      .prepare(`
        SELECT COALESCE(SUM(amount), 0) AS total FROM transactions
         WHERE ignored = 0 AND type = 'expense' AND account_id = ? AND effective_date < ?
         GROUP BY effective_date
         ORDER BY effective_date DESC
         LIMIT 6
      `)
      .all(card.id, due) as { total: number }[];

    if (fechadas.length < 3) continue;

    const base = median(fechadas.map((f) => f.total));
    if (base <= 0 || aberta.total < base * 1.1) continue;

    const diff = aberta.total - base;
    out.push({
      id: `bill:${card.id}:${due}`,
      kind: 'bill-above-average',
      level: aberta.total >= base * 1.3 ? 'danger' : 'warn',
      title: `${card.name}: fatura acima da média`,
      detail:
        `${brl(aberta.total)} contra ${brl(base)} de média das últimas ${fechadas.length} faturas ` +
        `(+${pctText(diff / base)}). Fecha ${daysToClose === 0 ? 'hoje' : `em ${daysToClose} dia${daysToClose > 1 ? 's' : ''}`}` +
        `, vence em ${due.slice(8, 10)}/${MONTH_NAMES_PT[Number(due.slice(5, 7)) - 1]}.`,
      amount: diff,
      signature: sig(aberta.total),
      categoryId: null,
      accountId: card.id,
      search: null,
    });
  }

  return out;
}

/* ------------------------------------------------------------------ *
 * Pagamento de fatura ainda contando
 * ------------------------------------------------------------------ */

/**
 * Despesa para instituição financeira que continua inflando o mês.
 *
 * Este alerta não afirma nada — ele pergunta. Pagar a fatura do cartão conta
 * o mesmo dinheiro duas vezes, e o app só resolve sozinho quando o valor bate
 * ao centavo com uma fatura sua. O resto vira esta linha, porque um R$ 1.500
 * fantasma no mês vale mais um incômodo do que um silêncio.
 *
 * Um alerta por lançamento, e não um resumo: o clique tem que cair na linha
 * exata, onde o botão "não contar" está. Só os últimos 60 dias e no máximo
 * três — passado disso é arqueologia, não decisão.
 */
function billPaymentAlerts(today: string): Alert[] {
  const desde = addDaysISO(today, -60);

  return billPaymentSuggestions()
    .filter((s) => s.date >= desde)
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 3)
    .map((s) => ({
      id: `billpay:${s.id}`,
      kind: 'bill-payment-queue' as AlertKind,
      level: 'info' as AlertLevel,
      title: `${brl(s.amount)} para instituição financeira ainda conta como gasto`,
      detail:
        `${s.description} em ${s.date.slice(8, 10)}/${MONTH_NAMES_PT[Number(s.date.slice(5, 7)) - 1]} ` +
        `(${s.accountName}). Se isso paga uma fatura cujas compras já estão aqui, o mês está ` +
        `inflado nesse valor — marque como "não contar".`,
      amount: s.amount,
      signature: sig(s.amount),
      categoryId: null,
      accountId: null,
      search: s.description,
    }));
}

/* ------------------------------------------------------------------ *
 * Resgate disfarçado de renda
 * ------------------------------------------------------------------ */

/**
 * Um recebimento de investimento muito acima do padrão provavelmente é VENDA,
 * não rendimento.
 *
 * O extrato não ajuda: o Nubank descreve os dois como "Valor recebido de
 * Investimentos", idênticos. O que os separa é o tamanho — dividendo de FII
 * cai todo mês, pequeno e regular; venda de posição aparece uma vez e grande.
 *
 * A diferença importa porque só um dos dois é renda. Vender ação para pagar a
 * fatura não te deixou mais rico: trocou patrimônio por caixa. Contado como
 * renda, ele infla a mediana que dimensiona metas, orçamento e reserva — bem
 * no mês em que você estava apertado, que é quando o erro custa mais.
 *
 * O app não decide sozinho. Ele aponta o que destoa e você confirma, porque a
 * única pessoa que sabe se aquilo foi venda ou provento é você.
 */
const DESVIO_RESGATE = 5;
/** Sem histórico não há mediana confiável -- e sem mediana não há "destoa". */
const MINIMO_LANCAMENTOS = 8;

function withdrawalAlerts(mode: DateMode, today: string): Alert[] {
  const col = dateCol(mode, 't.');

  /*
   * Só categorias de renda VARIÁVEL. Em renda fixa o pico tem nome e data --
   * 13º e férias -- e o módulo de trabalho já explica; alertar ali seria
   * apontar como suspeito exatamente o que a lei garante.
   */
  const categorias = db
    .prepare(`
      SELECT c.id, c.name
        FROM categories c
       WHERE c.type = 'income' AND c.archived = 0
         AND COALESCE(c.income_kind, 'variable') = 'variable'
    `)
    .all() as { id: number; name: string }[];

  const out: Alert[] = [];
  const dozeMeses = addDaysISO(today, -365);

  for (const cat of categorias) {
    const rows = db
      .prepare(`
        SELECT t.id, t.amount, ${col} AS data
          FROM transactions t
         WHERE t.ignored = 0 AND t.type = 'income' AND t.category_id = ?
           AND ${col} >= ?
         ORDER BY ${col}
      `)
      .all(cat.id, dozeMeses) as { id: number; amount: number; data: string }[];

    if (rows.length < MINIMO_LANCAMENTOS) continue;

    const tipico = median(rows.map((r) => r.amount));
    if (tipico <= 0) continue;

    for (const r of rows) {
      if (r.amount < tipico * DESVIO_RESGATE) continue;

      const vezes = Math.round(r.amount / tipico);
      out.push({
        id: `investment-withdrawal:${r.id}`,
        kind: 'investment-withdrawal',
        level: 'info',
        title: `${brl(r.amount)} em ${cat.name} — resgate ou rendimento?`,
        detail:
          `Entrou em ${r.data.slice(8, 10)}/${r.data.slice(5, 7)}, ` +
          `${vezes}× o recebimento típico da categoria (${brl(tipico)}). ` +
          'Se foi venda de posição, não é renda: é patrimônio virando caixa. ' +
          'Mova para uma categoria de poupança e ele vira resgate, com sinal negativo.',
        amount: r.amount,
        signature: sig(r.amount),
        categoryId: cat.id,
        accountId: null,
        search: null,
        txType: 'income',
        // Um piso logo abaixo do valor isola a linha do alerta no meio dos 63
        // recebimentos da categoria, sem precisar de um filtro por id.
        minAmount: Math.floor(r.amount) - 1,
        date: r.data,
      });
    }
  }

  return out;
}

/* ------------------------------------------------------------------ *
 * Dispensa
 * ------------------------------------------------------------------ */

export function dismissAlert(id: string, signature: string): void {
  db.prepare(`
    INSERT INTO alert_dismissals (id, signature, dismissed_at) VALUES (?, ?, datetime('now'))
    ON CONFLICT(id) DO UPDATE SET signature = excluded.signature, dismissed_at = excluded.dismissed_at
  `).run(id, signature);
}

export function restoreAlerts(): { restored: number } {
  const info = db.prepare('DELETE FROM alert_dismissals').run();
  return { restored: info.changes };
}

export interface AlertFeed {
  alerts: Alert[];
  /** Quantos estão escondidos porque você dispensou. */
  dismissed: number;
  counts: Record<AlertLevel, number>;
}

export function alerts(mode: DateMode = 'purchase', today = todayISO()): AlertFeed {
  const all = [
    ...budgetAlerts(mode, today),
    ...subscriptionAlerts(mode, today),
    ...billAlerts(today),
    ...billPaymentAlerts(today),
    ...withdrawalAlerts(mode, today),
  ].sort((a, b) => LEVEL_RANK[a.level] - LEVEL_RANK[b.level] || b.amount - a.amount);

  const dismissedRows = db
    .prepare('SELECT id, signature FROM alert_dismissals')
    .all() as { id: string; signature: string }[];
  const dismissed = new Map(dismissedRows.map((r) => [r.id, r.signature]));

  // Dispensar vale para o numero dispensado. Se ele piora, o alerta volta --
  // caso contrario um "ok, eu sei" no dia 10 calaria o estouro do dia 25.
  const visiveis = all.filter((a) => dismissed.get(a.id) !== a.signature);

  const counts: Record<AlertLevel, number> = { danger: 0, warn: 0, info: 0 };
  for (const a of visiveis) counts[a.level] += 1;

  return { alerts: visiveis, dismissed: all.length - visiveis.length, counts };
}
