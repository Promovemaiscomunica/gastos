/**
 * Consultas de relatorio.
 *
 * Duas leituras do mesmo dado, e a diferenca importa:
 *
 *   purchase  agrega por `date` -- quando a compra aconteceu.
 *             Responde "quanto eu gastei em agosto".
 *   accrual   agrega por `effective_date` -- quando o dinheiro sai do bolso
 *             (para cartao, o vencimento da fatura).
 *             Responde "quanto vou pagar em setembro".
 *
 * Nenhuma das duas e mais certa que a outra; sao perguntas diferentes. Por
 * isso a coluna e parametro, nao decisao fixa. O padrao e `purchase`, porque
 * e a pergunta do dia a dia.
 *
 * Lancamentos com `ignored = 1` (transferencia entre contas suas, pagamento de
 * fatura) ficam de fora dos totais para nao contar o mesmo real duas vezes.
 */
import { db, type TxType } from './db.ts';
import { normalize } from './categorize.ts';
import { monthRange, yearRange } from './dates.ts';

export type DateMode = 'purchase' | 'accrual';

/** Coluna de agregacao. `alias` porque nem toda consulta usa `t.`. */
export function dateCol(mode: DateMode, alias = 't.'): string {
  return mode === 'purchase' ? `${alias}date` : `${alias}effective_date`;
}

/**
 * Renda de verdade: tudo menos reembolso.
 *
 * Um pedaco do que cai na conta nao e seu -- amigo devolvendo a parte do
 * jantar, alguem te pagando de volta uma compra. Isso passa pelo caixa, mas
 * contar como renda infla o denominador da taxa de poupanca, do 50/30/20 e do
 * comprometimento com divida. O app passaria a achar que voce ganha mais do
 * que ganha, e a sugerir aportes que a sua renda nao sustenta.
 *
 * Fica como SQL e nao como filtro em JS porque as quatro contas que dependem
 * disso (kpis, fluxo mensal, projecao, previsto) sao agregacoes -- e a regra
 * precisa ser a mesma nas quatro.
 */
export const RENDA = "COALESCE(c.income_kind, 'variable') <> 'reimbursement'";

/**
 * Renda com a qual da para CONTAR: so o que voce marcou como fixo.
 *
 * E a diferenca entre "esperado" e "torcido". Um freela orcado em R$ 3.000
 * entra no orcamento e na projecao -- mas dizer no painel "faltam R$ 3.000
 * previstos ainda este mes" transformaria expectativa em promessa.
 */
export const RENDA_FIXA = "COALESCE(c.income_kind, 'variable') = 'fixed'";

export interface PeriodTotals {
  type: TxType;
  categoryId: number | null;
  categoryName: string;
  /** Cor fixa da categoria, usada em toda a interface. */
  color: string | null;
  /** Nome do icone lucide; a interface resolve o desenho. */
  icon: string | null;
  /** So em receitas: fixed | variable | reimbursement. Nulo = variable. */
  incomeKind: 'fixed' | 'variable' | 'reimbursement' | null;
  tracked: number;
  budget: number;
}

function rangeFor(year: number, month: number | null) {
  return month ? monthRange(year, month) : yearRange(year);
}

/** Realizado x orcado por categoria -- o "Breakdown" da planilha. */
export function breakdown(year: number, month: number | null, mode: DateMode = 'purchase'): PeriodTotals[] {
  const { from, to } = rangeFor(year, month);
  const col = dateCol(mode);

  const tracked = db
    .prepare(`
      SELECT t.type AS type, t.category_id AS categoryId,
             COALESCE(c.name, 'Sem categoria') AS categoryName,
             c.color AS color, c.icon AS icon, c.income_kind AS incomeKind,
             SUM(t.amount) AS tracked
        FROM transactions t
        LEFT JOIN categories c ON c.id = t.category_id
       WHERE t.ignored = 0 AND ${col} BETWEEN ? AND ?
       GROUP BY t.type, t.category_id
    `)
    .all(from, to) as {
    type: TxType; categoryId: number | null; categoryName: string;
    color: string | null; icon: string | null;
    incomeKind: PeriodTotals['incomeKind']; tracked: number;
  }[];

  // Orcamento anual = soma dos 12 meses.
  const budgets = month
    ? (db
        .prepare(`
          SELECT b.category_id AS categoryId, c.name AS categoryName, c.type AS type,
                 c.color AS color, c.icon AS icon, c.income_kind AS incomeKind, b.amount AS budget
            FROM budgets b JOIN categories c ON c.id = b.category_id
           WHERE b.year = ? AND b.month = ?
        `)
        .all(year, month) as {
        categoryId: number; categoryName: string; type: TxType;
        color: string | null; icon: string | null; incomeKind: string | null; budget: number;
      }[])
    : (db
        .prepare(`
          SELECT b.category_id AS categoryId, c.name AS categoryName, c.type AS type,
                 c.color AS color, c.icon AS icon, c.income_kind AS incomeKind, SUM(b.amount) AS budget
            FROM budgets b JOIN categories c ON c.id = b.category_id
           WHERE b.year = ?
           GROUP BY b.category_id
        `)
        .all(year) as {
        categoryId: number; categoryName: string; type: TxType;
        color: string | null; icon: string | null; incomeKind: string | null; budget: number;
      }[]);

  const merged = new Map<string, PeriodTotals>();
  const key = (type: TxType, id: number | null) => `${type}:${id ?? 'null'}`;

  for (const row of tracked) {
    merged.set(key(row.type, row.categoryId), { ...row, budget: 0 });
  }
  for (const b of budgets) {
    const k = key(b.type, b.categoryId);
    const existing = merged.get(k);
    if (existing) existing.budget = b.budget;
    else
      merged.set(k, {
        type: b.type,
        categoryId: b.categoryId,
        categoryName: b.categoryName,
        color: b.color,
        icon: b.icon,
        incomeKind: b.incomeKind as PeriodTotals['incomeKind'],
        tracked: 0,
        budget: b.budget,
      });
  }

  return [...merged.values()].sort((a, b) => b.tracked - a.tracked || a.categoryName.localeCompare(b.categoryName));
}

/** Serie mensal do ano, para o grafico de barras. */
export function monthlySeries(year: number, mode: DateMode = 'purchase') {
  const col = dateCol(mode, '');
  const rows = db
    .prepare(`
      SELECT substr(${col}, 6, 2) AS month, type, SUM(amount) AS total
        FROM transactions
       WHERE ignored = 0 AND ${col} BETWEEN ? AND ?
       GROUP BY month, type
    `)
    .all(`${year}-01-01`, `${year}-12-31`) as { month: string; type: TxType; total: number }[];

  const series = Array.from({ length: 12 }, (_, i) => ({
    month: i + 1,
    income: 0,
    expense: 0,
    savings: 0,
  }));

  for (const r of rows) {
    const idx = Number(r.month) - 1;
    const bucket = series[idx];
    if (bucket) bucket[r.type] = r.total;
  }
  return series;
}

/**
 * Parcelas ainda em aberto. E o numero que a planilha nao mostrava: quanto
 * das proximas faturas ja esta comprometido antes do mes comecar.
 */
/**
 * Parcelas que ainda vao ser cobradas.
 *
 * Agora que cada parcela e uma linha com data propria, "em aberto" nao e mais
 * "parcela que ainda nao apareceu no extrato" -- todas as 21 ja estao no banco
 * no dia em que a compra foi feita. E "parcela cuja fatura ainda nao venceu".
 *
 * A soma usa o valor de cada parcela, nao `restantes x valor medio`: a
 * primeira costuma diferir das outras em alguns centavos.
 */
export interface OpenInstallment {
  key: string;
  description: string;
  total: number;
  /** Parcelas cuja fatura ja venceu. */
  paid: number;
  /** Parcelas que ainda vao ser cobradas. */
  remaining: number;
  remainingAmount: number;
  perMonth: number;
  purchaseDate: string | null;
  lastDate: string;
  categoryName: string | null;
}

/**
 * Uma compra parcelada é UMA compra — só o extrato é que a serve fatiada.
 *
 * Doze linhas de "PAGSEGURO *LOJADOJOAO" espalhadas por doze meses são o
 * mesmo sofá. Corrigir a categoria doze vezes não é trabalho, é castigo: na
 * décima o interesse acabou e o dado fica pela metade.
 *
 * O grupo já existia como dado (`installment_key`, criado na ingestão e
 * mantido por `repairInstallmentGroups`). O que faltava era tratá-lo como
 * unidade na hora de editar. Esta função é essa tradução: recebe os ids que
 * você tocou e devolve todos os irmãos deles.
 *
 * Não criei uma tabela nova de propósito. As parcelas continuam sendo
 * lançamentos de verdade — cada uma cai num mês, tem sua fatura e seu valor.
 * Uma entidade separada obrigaria a duplicar isso e a manter os dois lados em
 * sincronia com o extrato, que reescreve tudo a cada carga.
 */
export function expandInstallmentGroup(ids: number[]): number[] {
  if (ids.length === 0) return ids;

  const placeholders = ids.map(() => '?').join(',');
  const rows = db
    .prepare(`
      SELECT id FROM transactions
       WHERE installment_key IN (
         SELECT installment_key FROM transactions
          WHERE id IN (${placeholders}) AND installment_key IS NOT NULL
       )
    `)
    .all(...ids) as { id: number }[];

  return [...new Set([...ids, ...rows.map((r) => r.id)])];
}

/**
 * A parcela que chega depois herda o que você já decidiu para a compra.
 *
 * Sem isso o trabalho vaza: você apelida e categoriza as dezoito parcelas
 * hoje, e a décima nona entra na próxima sincronização sem nome e sem
 * categoria — de novo em "Outros", de novo com o nome da loja. O grupo já
 * sabe a resposta; só faltava aplicá-la.
 *
 * A categoria só é propagada a partir de uma escolha `manual`. Regra não
 * propaga: se a regra vale para uma parcela, ela vale para as outras sozinha,
 * e propagar palpite de heurística é como espalhar erro.
 */
export function inheritInstallmentGroup(): { aliases: number; categories: number } {
  const aliases = db
    .prepare(`
      UPDATE transactions AS t
         SET alias = (
               SELECT s.alias FROM transactions s
                WHERE s.installment_key = t.installment_key AND s.alias IS NOT NULL
                LIMIT 1
             ),
             updated_at = datetime('now')
       WHERE t.installment_key IS NOT NULL AND t.alias IS NULL
         AND EXISTS (
               SELECT 1 FROM transactions s
                WHERE s.installment_key = t.installment_key AND s.alias IS NOT NULL
             )
    `)
    .run().changes;

  const categories = db
    .prepare(`
      UPDATE transactions AS t
         SET category_id = (
               SELECT s.category_id FROM transactions s
                WHERE s.installment_key = t.installment_key AND s.category_source = 'manual'
                ORDER BY s.id DESC LIMIT 1
             ),
             category_source = 'manual',
             updated_at = datetime('now')
       WHERE t.installment_key IS NOT NULL AND t.category_source <> 'manual'
         AND EXISTS (
               SELECT 1 FROM transactions s
                WHERE s.installment_key = t.installment_key AND s.category_source = 'manual'
                  AND s.category_id IS NOT NULL
             )
    `)
    .run().changes;

  return { aliases, categories };
}

export function openInstallments(
  mode: DateMode = 'purchase',
  today = new Date().toISOString().slice(0, 10),
): OpenInstallment[] {
  const col = dateCol(mode, '');
  const rows = db
    .prepare(`
      SELECT installment_key AS key,
             MAX(COALESCE(alias, installment_label, description)) AS description,
             MAX(installment_total) AS total,
             SUM(CASE WHEN effective_date > ? THEN 1 ELSE 0 END) AS remaining,
             SUM(CASE WHEN effective_date > ? THEN amount ELSE 0 END) AS remainingAmount,
             MAX(amount) AS perMonth,
             MIN(purchase_date) AS purchaseDate,
             MAX(${col}) AS lastDate,
             MAX(c.name) AS categoryName
        FROM transactions t
        LEFT JOIN categories c ON c.id = t.category_id
       WHERE t.installment_key IS NOT NULL AND t.ignored = 0
       GROUP BY installment_key
      HAVING remaining > 0
       ORDER BY remainingAmount DESC
    `)
    .all(today, today) as {
    key: string;
    description: string;
    total: number;
    remaining: number;
    remainingAmount: number;
    perMonth: number;
    purchaseDate: string | null;
    lastDate: string;
    categoryName: string | null;
  }[];

  // `paid` sai do total menos o que falta, e nao da contagem de linhas: de uma
  // compra antiga podem faltar as primeiras parcelas, anteriores ao historico.
  return rows.map((r) => ({ ...r, paid: r.total - r.remaining }));
}

export function kpis(year: number, month: number | null, mode: DateMode = 'purchase') {
  const { from, to } = rangeFor(year, month);
  const col = dateCol(mode, '');

  const totals = db
    .prepare(`
      SELECT t.type AS type,
             SUM(t.amount) AS total,
             SUM(CASE WHEN ${RENDA} THEN t.amount ELSE 0 END) AS renda
        FROM transactions t
        LEFT JOIN categories c ON c.id = t.category_id
       WHERE t.ignored = 0 AND ${dateCol(mode, 't.')} BETWEEN ? AND ?
       GROUP BY t.type
    `)
    .all(from, to) as { type: TxType; total: number; renda: number }[];

  const get = (t: TxType) => totals.find((x) => x.type === t)?.total ?? 0;
  const income = get('income');
  const expense = get('expense');
  const savings = get('savings');

  /*
   * Reembolso, e por que ele entra dos dois lados.
   *
   * `income` continua sendo tudo o que caiu: é o extrato, e o extrato não
   * mente por conveniência. Mas quando um amigo devolve R$ 150 de um jantar de
   * R$ 200, aquilo não é renda -- e a despesa de verdade foi R$ 50, não R$ 200.
   *
   * Tirar o reembolso só da renda resolveria metade e estragaria a outra: a
   * taxa de poupança cairia como se você tivesse gasto os R$ 200 sozinho. Por
   * isso ele sai dos dois lados. O saldo não muda (renda - despesa continua
   * dando o mesmo caixa), só o julgamento fica honesto.
   *
   * Não dá para saber QUAL despesa cada reembolso quita -- ninguém marca isso.
   * Abater do total é a aproximação menos errada, e é por isso que o piso
   * existe: reembolso maior que a despesa do mês zeraria a conta em vez de
   * virar despesa negativa.
   */
  const incomeReal = totals.find((x) => x.type === 'income')?.renda ?? 0;
  const reimbursed = income - incomeReal;
  const expenseNet = Math.max(expense - reimbursed, 0);

  const uncategorized = db
    .prepare(`
      SELECT COUNT(*) AS n FROM transactions
       WHERE ignored = 0 AND category_id IS NULL AND ${col} BETWEEN ? AND ?
    `)
    .get(from, to) as { n: number };

  const lastRecord = db.prepare('SELECT MAX(date) AS d FROM transactions').get() as { d: string | null };

  const committed = openInstallments(mode).reduce((sum, i) => sum + i.remainingAmount, 0);

  // Reserva declarada por voce. E o unico numero do painel que o app nao tem
  // como descobrir sozinho -- saldo em conta nao e reserva.
  const reserve = db
    .prepare("SELECT saved_amount AS saved FROM goals WHERE kind = 'reserve' AND archived = 0")
    .get() as { saved: number } | undefined;

  // Parcelas que caem DENTRO do periodo -- o numerador do comprometimento.
  // Diferente de `committed`, que e tudo o que ainda falta pagar.
  const installmentsNow = db
    .prepare(`
      SELECT COALESCE(SUM(amount), 0) AS total FROM transactions
       WHERE ignored = 0 AND type = 'expense' AND installment_total IS NOT NULL
         AND ${col} BETWEEN ? AND ?
    `)
    .get(from, to) as { total: number };

  // Gasto essencial: o que continua existindo sem renda nenhuma.
  const essential = db
    .prepare(`
      SELECT COALESCE(SUM(t.amount), 0) AS total
        FROM transactions t JOIN categories c ON c.id = t.category_id
       WHERE t.ignored = 0 AND t.type = 'expense' AND c.essential = 1
         AND ${dateCol(mode)} BETWEEN ? AND ?
    `)
    .get(from, to) as { total: number };

  /*
   * Duas taxas, e a diferenca entre elas e a coisa mais util do painel.
   *
   * APORTE  o que voce separou de proposito: a soma dos lancamentos do tipo
   *         poupanca. E o numero acionavel -- da para decidir aumenta-lo hoje.
   *
   * SOBRA   renda menos despesa. Mede capacidade, nao decisao: dinheiro que
   *         ficou parado na conta corrente entra aqui igualzinho ao que foi
   *         para a caixinha.
   *
   * O app mostrava so a sobra, e por isso nao respondia "quanto eu guardei".
   * Agora a taxa principal e o aporte, e a sobra vira contexto: quando ela e
   * maior que o aporte, a diferenca e dinheiro que nao foi gasto nem guardado
   * -- esta na conta corrente esperando virar gasto.
   */
  const leftover = income - expense;

  return {
    income,
    expense,
    savings,
    balance: leftover - savings,
    /** Renda de verdade: sem reembolso. É o denominador dos julgamentos. */
    incomeReal,
    /** O que entrou e não é renda sua. */
    reimbursed,
    /** Despesa que foi mesmo sua: o total menos o que te devolveram. */
    expenseNet,
    /** 20% da renda: o alvo do metodo, em reais. */
    savingsTarget: incomeReal * 0.2,
    /** O que sobrou sobre a renda. Capacidade, nao decisao. */
    surplusRate: incomeReal > 0 ? (incomeReal - expenseNet) / incomeReal : null,
    /*
     * Sem renda no periodo, as duas razoes sao NULAS, nao zero.
     * "Comprometimento 0%" com R$ 1.700 de parcela na conta le como "otimo"
     * -- e a verdade e "nao da para calcular". Zero e uma resposta; ausencia
     * de resposta e outra, e a tela precisa distinguir.
     */
    /** O que voce SEPAROU sobre a renda. E esta a taxa de poupanca. */
    savingsRate: incomeReal > 0 ? savings / incomeReal : null,
    /** Parcelas do mes sobre a renda do mes. Referencia: limite de 30%. */
    debtRatio: incomeReal > 0 ? installmentsNow.total / incomeReal : null,
    installmentsThisPeriod: installmentsNow.total,
    essentialExpense: essential.total,
    reserveAmount: reserve?.saved ?? null,
    uncategorized: uncategorized.n,
    lastRecord: lastRecord.d,
    committedInstallments: committed,
  };
}

/** Anos que efetivamente tem lancamento, para o seletor da UI. */
export function availableYears(): number[] {
  const rows = db
    .prepare(`
      SELECT DISTINCT y FROM (
        SELECT substr(date, 1, 4) AS y FROM transactions
        UNION SELECT substr(effective_date, 1, 4) FROM transactions
      ) ORDER BY y DESC
    `)
    .all() as { y: string }[];
  const years = rows.map((r) => Number(r.y)).filter(Number.isFinite);
  const current = new Date().getFullYear();
  if (!years.includes(current)) years.unshift(current);
  return years;
}

/** Periodo imediatamente anterior, para comparar. */
export function previousPeriod(year: number, month: number | null): { year: number; month: number | null } {
  if (month === null) return { year: year - 1, month: null };
  return month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 };
}

/**
 * Onde o dinheiro foi, por estabelecimento.
 *
 * O breakdown por categoria responde "em que", mas nao "onde". Ver que
 * Comida sao R$ 2.000 nao muda comportamento; ver que R$ 600 disso foi num
 * app de delivery, muda.
 */
export interface MerchantSpend {
  name: string;
  times: number;
  total: number;
  categoryName: string | null;
  categoryColor: string | null;
}

/**
 * Onde o dinheiro foi: os estabelecimentos que mais pesaram no periodo.
 *
 * Agrupa pelo mesmo `merchantKey` das recorrentes, senao "NETFLIX.COM 4829" e
 * "NETFLIX.COM 7712" viram duas linhas e o total do comercio some espalhado.
 * O rotulo mostrado e a forma mais frequente do nome, e a cor vem da categoria
 * dominante daquele comercio -- da para varrer sem ler.
 */
export function topMerchants(year: number, month: number | null, mode: DateMode = 'purchase', limit = 8): MerchantSpend[] {
  const { from, to } = rangeFor(year, month);
  const col = dateCol(mode);
  const rows = db
    .prepare(`
      SELECT COALESCE(NULLIF(TRIM(t.alias), ''), NULLIF(TRIM(t.merchant), ''), t.description) AS raw,
             t.amount AS amount,
             c.name AS categoryName,
             c.color AS categoryColor
        FROM transactions t
        LEFT JOIN categories c ON c.id = t.category_id
       WHERE t.ignored = 0 AND t.type = 'expense'
         AND ${col} BETWEEN ? AND ?
    `)
    .all(from, to) as { raw: string; amount: number; categoryName: string | null; categoryColor: string | null }[];

  interface Bucket {
    total: number;
    times: number;
    labels: Map<string, number>;
    categories: Map<string, { n: number; color: string | null }>;
  }

  const buckets = new Map<string, Bucket>();
  for (const r of rows) {
    const key = merchantKey(r.raw);
    if (key.length < 2) continue;
    let b = buckets.get(key);
    if (!b) {
      b = { total: 0, times: 0, labels: new Map(), categories: new Map() };
      buckets.set(key, b);
    }
    b.total += r.amount;
    b.times += 1;
    b.labels.set(r.raw, (b.labels.get(r.raw) ?? 0) + 1);
    if (r.categoryName) {
      const seen = b.categories.get(r.categoryName);
      b.categories.set(r.categoryName, { n: (seen?.n ?? 0) + 1, color: r.categoryColor });
    }
  }

  const result: MerchantSpend[] = [];
  for (const b of buckets.values()) {
    const label = [...b.labels.entries()].sort((a, c) => c[1] - a[1])[0]?.[0] ?? '';
    const topCategory = [...b.categories.entries()].sort((a, c) => c[1].n - a[1].n)[0] ?? null;
    result.push({
      name: label,
      times: b.times,
      total: b.total,
      categoryName: topCategory?.[0] ?? null,
      categoryColor: topCategory?.[1].color ?? null,
    });
  }

  return result.sort((a, b) => b.total - a.total).slice(0, limit);
}

/**
 * Cobrancas que se repetem todo mes -- assinaturas e contas fixas.
 *
 * Feito em TypeScript, nao em SQL, porque o trabalho dificil e AGRUPAR:
 * "Jim.Com* 60832845 Edu" e "Jim.Com* 37147914 Adi" sao a mesma assinatura
 * com codigos diferentes, e "PADARIA CENTRALSAO PAULOBRA" carrega
 * cidade e pais colados no nome. Um GROUP BY cru trata cada um como comercio
 * distinto e nao acha recorrencia nenhuma.
 */

/**
 * O nome que aparece na tela.
 *
 * Mesma barra do merchantKey, so que aqui e cosmetica: "Pagamento
 * efetuado|TELEFONICA-GVT" na lista de contas fixas e o rotulo do banco
 * vazando para o usuario. O que ele reconhece esta depois da barra.
 */
function merchantLabel(raw: string): string {
  const barra = raw.lastIndexOf('|');
  const nome = barra >= 0 ? raw.slice(barra + 1).trim() : raw.trim();
  return nome || raw;
}

/** Palavras que nao identificam ninguem: nao valem uma das duas vagas. */
const VAZIAS = new Set(['DE', 'DA', 'DO', 'DAS', 'DOS', 'E', 'A', 'O', 'EM', 'COM']);

/** Reduz o descritivo do banco ao nome do comercio. */
export function merchantKey(raw: string): string {
  let s = normalize(raw);

  /*
   * O Nubank descreve a operacao antes do nome: "Pagamento efetuado|VIVO-PR".
   * Sem cortar isso, Vivo, Telefonica e Celesc caem todas no mesmo balde
   * "PAGAMENTO EFETUADO" -- viram uma cobranca so, de valor caotico, e somem
   * das contas fixas. O nome esta depois da barra.
   */
  const barra = s.lastIndexOf('|');
  if (barra >= 0 && barra < s.length - 1) s = s.slice(barra + 1);

  // Prefixos de adquirente/subadquirente: "IFD*", "MP *", "PG *", "EC *".
  s = s.replace(/^(IFD|MP|PG|EC|WL|SF PAGA|PAYPAL|GOOGLE)\s*\*\s*/i, '');
  // Sufixo de praca colado no fim: "...SAO PAULOBRA", "...CURITIBABRA".
  s = s.replace(/(SAO PAULO|RIO DE JANEIRO|BELO HORIZONTE|BRASILIA|CURITIBA|PORTO ALEGRE|FLORIANOPOLIS|SALVADOR|RECIFE|FORTALEZA)\s*BRA?\s*$/i, '');
  s = s.replace(/\s*BRA\s*$/i, '');
  // Codigos numericos longos que variam a cada cobranca.
  s = s.replace(/\d{4,}/g, ' ');
  /*
   * Razao social nao ajuda a reconhecer. As bordas de palavra sao obrigatorias:
   * sem elas o "ME" casava dentro de "PAGAMENTO" e o nome virava "PAGA NTO".
   */
  s = s.replace(/\b(LTDA|S\.?\s?A\.?|ME|EIRELI|COOP|DISTRIBUICAO|INSTITUICAO DE PAGAMENTO)\b/g, ' ');
  s = s.replace(/[^A-Z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

  /*
   * Duas palavras bastam para identificar e evitam separar o que e igual --
   * mas precisam ser duas palavras que digam algo. "Centro de Treinamentos"
   * reduzia a "CENTRO DE", que colide com qualquer outro "Centro de".
   */
  const palavras = s.split(' ').filter((w) => w && !VAZIAS.has(w));
  return palavras.slice(0, 2).join(' ') || s || normalize(raw);
}

/**
 * Assinatura ou conta fixa.
 *
 * A divisao nao sai de heuristica: sai da categoria que voce mantem. Tentei
 * separar pela estabilidade do valor e nao funciona -- a internet cobra
 * R$ 120,00 todo mes com a mesma pontualidade da Netflix, e o app chamava a
 * internet de assinatura. Quem sabe a diferenca e voce, e voce ja disse: ela
 * esta na categoria.
 */
export type RecurringKind = 'subscription' | 'fixed';

export interface RecurringCharge {
  name: string;
  kind: RecurringKind;
  /** Meses em que houve cobranca. */
  months: number;
  /** Lancamentos somados -- pode ser mais de um por mes. */
  charges: number;
  /** Media do TOTAL DE CADA MES, nao de cada lancamento. */
  avgAmount: number;
  minAmount: number;
  maxAmount: number;
  yearlyImpact: number;
  /** Dia tipico da cobranca. */
  billingDay: number;
  firstDate: string;
  lastDate: string;
  categoryName: string | null;
  categoryColor: string | null;
}

/** A categoria que voce usa para assinaturas. Sem ela, nada e assinatura. */
function subscriptionCategory(): string | null {
  const row = db
    .prepare(
      "SELECT name FROM categories WHERE type = 'expense' AND lower(name) LIKE 'assinatura%' ORDER BY sort_order LIMIT 1",
    )
    .get() as { name: string } | undefined;
  return row?.name ?? null;
}

/** Distancia media ao dia medio. Uma conta cai sempre no mesmo dia; um bar nao. */
function deviation(values: number[]): number {
  if (values.length < 2) return 0;
  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  return Math.sqrt(values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length);
}

/** Meses entre o primeiro e o ultimo, inclusive. */
function monthSpan(first: string, last: string): number {
  return (
    (Number(last.slice(0, 4)) - Number(first.slice(0, 4))) * 12 +
    (Number(last.slice(5, 7)) - Number(first.slice(5, 7))) +
    1
  );
}

/**
 * O que te cobra todo mes.
 *
 * Duas mudancas em relacao a primeira versao, e as duas vieram de olhar o
 * extrato de verdade:
 *
 * 1. Agrega por MES, nao por cobranca. A conta de luz vinha em tres
 *    lancamentos e o app dizia "Luz R$ 200" -- que nao e o valor de nada. O
 *    numero de uma conta e o que ela leva no mes.
 *
 * 2. O filtro de ruido e o DIA. Restaurante que voce frequenta uma vez por mes
 *    passava em qualquer teste de cadencia; o que ele nao faz e cobrar sempre
 *    no dia 12. Conta fixa cai com desvio de 1 a 3 dias; a lista de "fixos"
 *    estava cheia de posto de gasolina e hamburgueria antes disto.
 *
 * Assinatura nao passa pelo teste do dia: a categoria ja disse o que ela e, e
 * cartao internacional oscila a data de fechamento.
 */
export function recurring(minMonths = 3, mode: DateMode = 'purchase'): RecurringCharge[] {
  const col = dateCol(mode);
  const rows = db
    .prepare(`
      SELECT COALESCE(NULLIF(TRIM(t.merchant), ''), t.description) AS raw,
             t.amount AS amount,
             ${col} AS date,
             c.name AS categoryName,
             c.color AS categoryColor
        FROM transactions t
        LEFT JOIN categories c ON c.id = t.category_id
       WHERE t.ignored = 0 AND t.type = 'expense' AND t.installment_total IS NULL
    `)
    .all() as {
      raw: string; amount: number; date: string;
      categoryName: string | null; categoryColor: string | null;
    }[];

  interface Bucket {
    label: string;
    charges: number;
    /** Mes -> total cobrado nele. */
    byMonth: Map<string, number>;
    /** Mes -> dia da primeira cobranca dele. */
    dayOf: Map<string, number>;
    firstDate: string;
    lastDate: string;
    /** Nome da categoria -> quantas vezes apareceu e com que cor. */
    categories: Map<string, { n: number; color: string | null }>;
  }

  const buckets = new Map<string, Bucket>();

  for (const r of rows) {
    const key = merchantKey(r.raw);
    if (key.length < 3) continue;

    let b = buckets.get(key);
    if (!b) {
      b = {
        label: merchantLabel(r.raw), charges: 0, byMonth: new Map(), dayOf: new Map(),
        firstDate: r.date, lastDate: r.date, categories: new Map(),
      };
      buckets.set(key, b);
    }

    const month = r.date.slice(0, 7);
    const day = Number(r.date.slice(8, 10));
    b.charges += 1;
    b.byMonth.set(month, (b.byMonth.get(month) ?? 0) + r.amount);
    if (!b.dayOf.has(month) || day < b.dayOf.get(month)!) b.dayOf.set(month, day);
    if (r.date > b.lastDate) b.lastDate = r.date;
    if (r.date < b.firstDate) b.firstDate = r.date;
    if (r.categoryName) {
      const seen = b.categories.get(r.categoryName);
      b.categories.set(r.categoryName, { n: (seen?.n ?? 0) + 1, color: r.categoryColor });
    }
  }

  const assinaturas = subscriptionCategory();
  const result: RecurringCharge[] = [];

  for (const b of buckets.values()) {
    const meses = [...b.byMonth.keys()].sort();
    if (meses.length < minMonths) continue;

    // Nao basta ter muitos meses: tem que ser SEGUIDOS. Quem some metade do
    // ano e habito sazonal, nao cobranca.
    if (meses.length / monthSpan(meses[0]!, meses[meses.length - 1]!) < 0.7) continue;

    const totais = meses.map((m) => b.byMonth.get(m)!);
    const min = Math.min(...totais);
    const max = Math.max(...totais);
    const avg = totais.reduce((s, v) => s + v, 0) / totais.length;

    const topCategory = [...b.categories.entries()].sort((a, c) => c[1].n - a[1].n)[0] ?? null;
    const categoryName = topCategory?.[0] ?? null;
    const kind: RecurringKind =
      assinaturas && categoryName === assinaturas ? 'subscription' : 'fixed';

    /*
     * A peneira dos fixos. Uma conta cobra um valor parecido, sempre por volta
     * do mesmo dia, e faz isso ha um tempo. Tres vezes o valor, uma semana de
     * variacao no dia, ou tres meses de vida sao habito -- e habito ja aparece
     * em "Onde o dinheiro foi".
     *
     * Assinatura nao passa por aqui: a categoria ja disse o que ela e, e
     * cobranca internacional oscila a data de fechamento do cartao.
     */
    const dias = meses.map((m) => b.dayOf.get(m)!);
    if (
      kind === 'fixed' &&
      (meses.length < 4 || max / Math.max(min, 0.01) > 3 || deviation(dias) > 3.5)
    ) {
      continue;
    }

    result.push({
      name: b.label,
      kind,
      months: meses.length,
      charges: b.charges,
      avgAmount: avg,
      minAmount: min,
      maxAmount: max,
      yearlyImpact: avg * 12,
      billingDay: Math.round(dias.reduce((s, d) => s + d, 0) / dias.length),
      firstDate: b.firstDate,
      lastDate: b.lastDate,
      categoryName,
      categoryColor: topCategory?.[1].color ?? null,
    });
  }

  /*
   * Impacto anual manda: R$ 40/mes pesa mais no ano que um R$ 300 esporadico.
   * O corte e generoso porque a tela separa em dois blocos -- cortar em 12
   * aqui deixava as assinaturas de fora, espremidas pelas contas grandes.
   */
  return result.sort((a, b) => b.yearlyImpact - a.yearlyImpact).slice(0, 40);
}

/* ------------------------------------------------------------------ *
 * Previsto
 * ------------------------------------------------------------------ */

export interface ExpectedIncomeRow {
  categoryId: number;
  categoryName: string;
  color: string | null;
  icon: string | null;
  /** O que voce orcou para o mes. */
  budget: number;
  /** O que ja caiu na conta. */
  received: number;
}

export interface ExpectedIncome {
  budget: number;
  received: number;
  /** O que o orcamento diz que ainda entra. Nunca negativo. */
  pending: number;
  rows: ExpectedIncomeRow[];
}

/**
 * A renda fixa do mes, segundo o orcamento -- e quanto dela ja chegou.
 *
 * Sem isto, o dia 4 do mes mostra "entrou R$ 2.000" e parece um mes de fome.
 * O salario nao caiu ainda, e isso e diferente de nao existir.
 *
 * Duas condicoes, e as duas importam: a categoria precisa estar ORCADA (voce
 * disse quanto espera) e marcada como FIXA (voce disse que da para contar com
 * ela). Orcamento sozinho nao basta -- orcar um freela e uma aposta, e o
 * painel nao deve apresentar aposta como dinheiro a caminho.
 *
 * Ano inteiro (`month = null`) devolve o orcamento dos doze meses.
 */
export function expectedIncome(year: number, month: number | null, mode: DateMode): ExpectedIncome {
  const col = dateCol(mode, 't.');
  const rows = db
    .prepare(`
      SELECT c.id           AS categoryId,
             c.name         AS categoryName,
             c.color        AS color,
             c.icon         AS icon,
             SUM(b.amount)  AS budget,
             COALESCE((
               SELECT SUM(t.amount) FROM transactions t
                WHERE t.ignored = 0
                  AND t.type = 'income'
                  AND t.category_id = c.id
                  AND CAST(strftime('%Y', ${col}) AS INTEGER) = ?
                  AND (? IS NULL OR CAST(strftime('%m', ${col}) AS INTEGER) = ?)
             ), 0)          AS received
        FROM budgets b
        JOIN categories c ON c.id = b.category_id
       WHERE b.year = ?
         AND c.type = 'income'
         AND ${RENDA_FIXA}
         AND (? IS NULL OR b.month = ?)
       GROUP BY c.id
       HAVING budget > 0
       ORDER BY budget DESC
    `)
    .all(year, month, month, year, month, month) as ExpectedIncomeRow[];

  const budget = rows.reduce((s, r) => s + r.budget, 0);
  const received = rows.reduce((s, r) => s + r.received, 0);

  return {
    budget,
    received,
    // Recebeu mais do que orcou? Entao nao falta nada -- e o excedente ja
    // aparece em "Entrou". Um pendente negativo so confundiria.
    pending: Math.max(budget - received, 0),
    rows,
  };
}

/* ------------------------------------------------------------------ *
 * Parcelas -- o resumo
 * ------------------------------------------------------------------ */

export interface InstallmentSummary {
  /** Quantas compras parceladas ainda tem fatura por vencer. */
  purchases: number;
  /** Tudo o que falta pagar delas. */
  remaining: number;
  /** Quanto cai na proxima fatura. */
  nextMonth: number;
  nextMonthLabel: string;
}

const MESES_CURTOS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

/**
 * O bloco compacto de parcelas: total, quantas compras, e o que cai no mes que
 * vem. A lista por compra saiu do painel porque respondia uma pergunta que
 * ninguem faz todo dia -- o que se olha e "quanto disso me pega agora".
 */
export function installmentSummary(list: OpenInstallment[]): InstallmentSummary {
  const hoje = new Date();
  const proximo = new Date(Date.UTC(hoje.getFullYear(), hoje.getMonth() + 1, 1));
  const chave = `${proximo.getUTCFullYear()}-${String(proximo.getUTCMonth() + 1).padStart(2, '0')}`;

  const nextMonth = db
    .prepare(`
      SELECT COALESCE(SUM(amount), 0) AS v
        FROM transactions
       WHERE ignored = 0
         AND installment_key IS NOT NULL
         AND substr(effective_date, 1, 7) = ?
    `)
    .get(chave) as { v: number };

  return {
    purchases: list.length,
    remaining: list.reduce((s, i) => s + i.remainingAmount, 0),
    nextMonth: nextMonth.v,
    nextMonthLabel: `${MESES_CURTOS[proximo.getUTCMonth()]}/${String(proximo.getUTCFullYear()).slice(2)}`,
  };
}

/* ------------------------------------------------------------------ *
 * Categorizar
 * ------------------------------------------------------------------ */

export interface CategoryApplied {
  updated: number;
  /** Tipo novo, quando a categoria escolhida mudou o tipo do lancamento. */
  typeChanged: TxType | null;
}

/**
 * Aplica a categoria e deixa TIPO e SINAL coerentes com ela.
 *
 * A categoria manda no tipo porque o seletor da tela ja agrupa por tipo:
 * escolher "Poupanca > Carteira de investimentos" E dizer que aquilo e
 * poupanca. Antes so o `category_id` mudava, e sobrava um lancamento com
 * categoria de poupanca e tipo de receita -- contando como renda numa
 * categoria que diz o contrario.
 *
 * O sinal sai da direcao do dinheiro, que o tipo ANTERIOR ja conta:
 *
 *   era despesa -> saiu da conta para a carteira = aporte,  positivo
 *   era receita -> saiu da carteira para a conta = resgate, negativo
 *
 * E o que faz "vendi acao para pagar a fatura" entrar como poupanca negativa
 * em vez de renda -- que e exatamente o que aconteceu com o patrimonio.
 *
 * Reversivel: devolver para uma categoria de receita restaura tipo e valor
 * positivo, porque a regra so olha para o tipo da categoria de destino.
 */
export function applyCategory(ids: number[], categoryId: number | null): CategoryApplied {
  if (ids.length === 0) return { updated: 0, typeChanged: null };

  const alvo = categoryId
    ? (db.prepare('SELECT type FROM categories WHERE id = ?').get(categoryId) as
        | { type: TxType }
        | undefined)
    : undefined;

  // Guardado antes do UPDATE: e a unica forma de saber se o tipo mudou.
  const antes = alvo
    ? (db
        .prepare(`SELECT DISTINCT type FROM transactions WHERE id IN (${ids.map(() => '?').join(',')})`)
        .all(...ids) as { type: TxType }[])
    : [];

  const placeholders = ids.map(() => '?').join(',');
  const info = db
    .prepare(`
      UPDATE transactions
         SET category_id = ?,
             category_source = 'manual',
             type = COALESCE(?, type),
             amount = CASE
               WHEN ? IS NULL        THEN amount
               WHEN ? <> 'savings'   THEN ABS(amount)
               WHEN type = 'income'  THEN -ABS(amount)
               WHEN type = 'expense' THEN ABS(amount)
               ELSE amount
             END,
             updated_at = datetime('now')
       WHERE id IN (${placeholders})
    `)
    .run(categoryId, alvo?.type ?? null, alvo?.type ?? null, alvo?.type ?? null, ...ids);

  const mudou = alvo && antes.some((r) => r.type !== alvo.type) ? alvo.type : null;
  return { updated: info.changes, typeChanged: mudou };
}
