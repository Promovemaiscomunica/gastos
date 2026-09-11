/**
 * Projeção dos próximos meses.
 *
 * A pergunta que a planilha não respondia: "quanto do mês que vem já está
 * gasto antes dele começar?". Uma parcela 8/12 não é um gasto de agosto --
 * são mais 4 meses de compromisso já assinado.
 *
 * Cada mês futuro combina três coisas por categoria:
 *
 *   contratado  parcelas em aberto que caem naquele mês. É fato, já aconteceu.
 *   orçado      o que você planejou na aba Orçamento. É intenção.
 *   média       gasto médio dos últimos 3 meses fechados, usado como base
 *               quando não há orçamento definido. É inércia.
 *
 * O projetado é `max(planejado, contratado)`, nunca a soma: a média dos meses
 * passados já inclui as parcelas daqueles meses, então somar contaria duas
 * vezes. Quando o contratado passa do planejado, a categoria fica marcada --
 * é o sinal de que o compromisso já estourou o plano.
 *
 * Tudo aqui aceita uma DATA DE CORTE (`asOf`). Projetar sempre a partir de
 * hoje bastava enquanto a pergunta era só sobre o futuro; para responder "a
 * projeção acerta?" é preciso refazer a projeção de outubro com o que se sabia
 * em setembro — inclusive ignorando a compra parcelada feita depois. É o que
 * `asOf` faz: a média olha os meses anteriores ao corte, e uma parcela só
 * conta se a COMPRA já tinha acontecido até lá.
 */
import { db } from './db.ts';
import { monthRange, todayLocal } from './dates.ts';
import { labor } from './labor.ts';
import { dateCol, type DateMode, RENDA } from './queries.ts';

export function addMonths(year: number, month: number, n: number): { year: number; month: number } {
  const total = year * 12 + (month - 1) + n;
  return { year: Math.floor(total / 12), month: (total % 12) + 1 };
}

/** Mês de referência da projeção: ela começa no mês seguinte a este. */
export interface AsOf {
  year: number;
  month: number;
}

export const monthKeyOf = (year: number, month: number): string =>
  `${year}-${String(month).padStart(2, '0')}`;

export interface ProjectedCategory {
  categoryId: number | null;
  categoryName: string;
  budget: number;
  baseline: number;
  committed: number;
  projected: number;
  /** O que já está contratado passa do que foi planejado. */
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
  /** 13o, ferias e afins que caem neste mes -- ja somados em . */
  extraIncome: { label: string; amount: number }[];
  categories: ProjectedCategory[];
}

/**
 * Quanto de parcela cai em cada mês futuro, por categoria.
 *
 * Cada parcela é uma linha com data própria -- inclusive as que ainda vão ser
 * cobradas. Então não há o que extrapolar: basta somar o que já está gravado
 * depois da data de corte. A versão anterior contava "quantas parcelas faltam"
 * e multiplicava pelo valor médio; isso deixou de fazer sentido (e errava os
 * centavos da primeira parcela).
 *
 * `purchase_date` é o que torna a data de corte honesta: a parcela de março
 * existe no banco hoje, mas se a compra foi feita em fevereiro ela não podia
 * estar na projeção de janeiro. Sem `purchase_date` (linha antiga), a própria
 * parcela serve de data — conta menos do que deveria, nunca mais.
 *
 * A chave do mapa externo é "YYYY-MM".
 */
function committedByMonth(mode: DateMode, asOfDate: string): Map<string, Map<number | null, number>> {
  const col = dateCol(mode, '');
  const rows = db
    .prepare(`
      SELECT substr(${col}, 1, 7) AS month,
             category_id          AS categoryId,
             SUM(amount)          AS total
        FROM transactions
       WHERE installment_key IS NOT NULL AND ignored = 0 AND type = 'expense'
         AND ${col} > ?
         AND COALESCE(purchase_date, date) <= ?
       GROUP BY month, category_id
    `)
    .all(asOfDate, asOfDate) as {
    month: string;
    categoryId: number | null;
    total: number;
  }[];

  const map = new Map<string, Map<number | null, number>>();
  for (const r of rows) {
    if (!map.has(r.month)) map.set(r.month, new Map());
    map.get(r.month)!.set(r.categoryId, r.total);
  }
  return map;
}

/** Média mensal realizada nos últimos `months` meses fechados, por categoria. */
function baselineByCategory(fromYear: number, fromMonth: number, months: number, mode: DateMode): Map<number | null, number> {
  const col = dateCol(mode, '');
  const start = addMonths(fromYear, fromMonth, -months);
  const from = `${start.year}-${String(start.month).padStart(2, '0')}-01`;
  const to = `${fromYear}-${String(fromMonth).padStart(2, '0')}-01`;

  const rows = db
    .prepare(`
      SELECT category_id AS categoryId, SUM(amount) AS total
        FROM transactions
       WHERE ignored = 0 AND type = 'expense'
         AND ${col} >= ? AND ${col} < ?
       GROUP BY category_id
    `)
    .all(from, to) as { categoryId: number | null; total: number }[];

  const map = new Map<number | null, number>();
  for (const r of rows) map.set(r.categoryId, r.total / months);
  return map;
}

function budgetsFor(year: number): Map<string, number> {
  const rows = db
    .prepare('SELECT month, category_id AS categoryId, amount FROM budgets WHERE year = ?')
    .all(year) as { month: number; categoryId: number; amount: number }[];
  const map = new Map<string, number>();
  for (const r of rows) map.set(`${r.month}:${r.categoryId}`, r.amount);
  return map;
}

/**
 * Projeta `monthsAhead` meses a partir do mês seguinte ao de referência.
 *
 * `baselineMonths` define quantos meses fechados entram na média. `asOf` é o
 * mês de referência — o atual, salvo quando se está refazendo uma projeção
 * antiga para conferir se ela acertou.
 */
export function project(
  monthsAhead = 6,
  baselineMonths = 3,
  mode: DateMode = 'purchase',
  asOf?: AsOf,
): ProjectedMonth[] {
  const now = new Date();
  const today = todayLocal();
  const currentYear = asOf?.year ?? now.getFullYear();
  const currentMonth = asOf?.month ?? now.getMonth() + 1;

  // A data de corte é o fim do mês de referência — ou hoje, quando ele é o mês
  // corrente: o que ainda não aconteceu não pode entrar na conta.
  const fimDoMes = monthRange(currentYear, currentMonth).to;
  const committedMonths = committedByMonth(mode, fimDoMes < today ? fimDoMes : today);

  /*
   * Novembro e dezembro nao sao meses normais, e a projecao tratava os tres
   * como iguais. O 13o e as ferias sao renda garantida por lei com data certa;
   * deixar de fora e projetar um dezembro que nao existe.
   */
  const extras = new Map<string, { label: string; amount: number }[]>();
  for (const e of labor().events) {
    if (e.kind === 'fgts') continue; // FGTS acumula, nao cai na conta
    const lista = extras.get(e.month) ?? [];
    lista.push({ label: e.label, amount: e.amount });
    extras.set(e.month, lista);
  }
  const baseline = baselineByCategory(currentYear, currentMonth, baselineMonths, mode);

  const categories = db
    .prepare("SELECT id, name, type FROM categories WHERE archived = 0")
    .all() as { id: number; name: string; type: 'income' | 'expense' | 'savings' }[];

  const budgetCache = new Map<number, Map<string, number>>();
  const budgetOf = (year: number, month: number, categoryId: number): number => {
    if (!budgetCache.has(year)) budgetCache.set(year, budgetsFor(year));
    return budgetCache.get(year)!.get(`${month}:${categoryId}`) ?? 0;
  };

  const months: ProjectedMonth[] = [];

  for (let offset = 1; offset <= monthsAhead; offset += 1) {
    const { year, month } = addMonths(currentYear, currentMonth, offset);

    // Quanto de parcela cai neste mês, por categoria.
    const committedByCategory =
      committedMonths.get(monthKeyOf(year, month)) ?? new Map<number | null, number>();

    const rows: ProjectedCategory[] = [];
    let expense = 0;
    let income = 0;
    let savings = 0;
    let committedTotal = 0;

    for (const cat of categories) {
      const budget = budgetOf(year, month, cat.id);

      if (cat.type === 'income') {
        income += budget > 0 ? budget : 0;
        continue;
      }
      if (cat.type === 'savings') {
        savings += budget;
        continue;
      }

      const base = baseline.get(cat.id) ?? 0;
      const committed = committedByCategory.get(cat.id) ?? 0;
      const planned = budget > 0 ? budget : base;
      const projected = Math.max(planned, committed);

      if (projected > 0 || committed > 0) {
        rows.push({
          categoryId: cat.id,
          categoryName: cat.name,
          budget,
          baseline: base,
          committed,
          projected,
          overCommitted: committed > planned && committed > 0,
        });
      }
      expense += projected;
      committedTotal += committed;
    }

    // Parcelas sem categoria não têm linha em `categories`; entram à parte
    // para não sumirem da conta.
    const orphan = committedByCategory.get(null) ?? 0;
    if (orphan > 0) {
      rows.push({
        categoryId: null,
        categoryName: 'Sem categoria',
        budget: 0,
        baseline: 0,
        committed: orphan,
        projected: orphan,
        overCommitted: true,
      });
      expense += orphan;
      committedTotal += orphan;
    }

    // Sem receita orçada, projeta pela média das receitas realizadas.
    if (income === 0) income = averageIncome(currentYear, currentMonth, baselineMonths, mode);

    const extraIncome = extras.get(monthKeyOf(year, month)) ?? [];
    income += extraIncome.reduce((s, e) => s + e.amount, 0);

    months.push({
      year,
      month,
      income,
      expense,
      savings,
      balance: income - expense - savings,
      committed: committedTotal,
      extraIncome,
      categories: rows.sort((a, b) => b.projected - a.projected),
    });
  }

  return months;
}

function averageIncome(year: number, month: number, months: number, mode: DateMode): number {
  const start = addMonths(year, month, -months);
  const col = dateCol(mode, 't.');
  const row = db
    .prepare(`
      SELECT SUM(t.amount) AS total FROM transactions t
        LEFT JOIN categories c ON c.id = t.category_id
       WHERE t.ignored = 0 AND t.type = 'income' AND ${RENDA}
         AND ${col} >= ? AND ${col} < ?
    `)
    .get(
      `${start.year}-${String(start.month).padStart(2, '0')}-01`,
      `${year}-${String(month).padStart(2, '0')}-01`,
    ) as { total: number | null };
  return (row.total ?? 0) / months;
}
