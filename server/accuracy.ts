/**
 * O placar da projeção: o que ela disse, e o que de fato aconteceu.
 *
 * Uma projeção que ninguém confere é adivinhação com cara de relatório. Este
 * módulo guarda cada projeção no dia em que ela foi feita e, quando o mês
 * fecha, coloca os dois números lado a lado.
 *
 * Duas naturezas de linha, e a honestidade está em não misturá-las — é a
 * mesma regra dos retratos da carteira em `snapshots.ts`:
 *
 *   live      gravada quando a projeção foi realmente calculada. É previsão:
 *             o app não sabia o que ia acontecer.
 *   backfill  refeita depois, com data de corte no fim do mês anterior. Só
 *             entra o que JÁ existia naquela data — uma parcela só conta se a
 *             compra já tinha sido feita (`purchase_date`). É reconstrução, e
 *             fica marcada como tal: o histórico não nasce vazio, mas também
 *             não finge que o app estava lá.
 *
 * O veredito sai sobre a DESPESA, não sobre a sobra. É o que a projeção de
 * fato calcula — orçado, média, contratado. A receita é o orçamento repetido
 * (ou a média), e nos meses reconstruídos ela nem sabe do 13º e das férias,
 * que só existem para frente; dar nota à sobra seria cobrar do módulo um erro
 * que não é dele. Receita e sobra aparecem ao lado, para leitura, sem nota.
 *
 * Uma ressalva que vale dizer em voz alta: o orçamento de um mês passado é
 * lido como ele está HOJE. Se você reescreveu o plano de março depois de
 * março, a reconstrução usa o plano reescrito. Linhas `live` não têm esse
 * problema — nasceram na data.
 */
import { db } from './db.ts';
import { monthRange, todayLocal } from './dates.ts';
import { addMonths, monthKeyOf, project, type ProjectedMonth } from './projection.ts';
import { dateCol, type DateMode, RENDA } from './queries.ts';

/*
 * A régua do veredito, sobre a despesa do mês:
 *
 *   até 10%   acertou -- erro que cabe dentro de um mês, dá para planejar com ele
 *   até 20%   quase   -- a ordem de grandeza está certa, o mês não
 *   acima     errou
 *
 * Dez por cento num mês de doze mil reais é mil e duzentos: aperta, mas não
 * quebra o plano. Vinte por cento já é um mês diferente do que foi projetado.
 * Os números aparecem na tela para que a nota não seja segredo do código.
 */
const ACERTOU = 0.10;
const QUASE = 0.20;

export type Verdict = 'acertou' | 'quase' | 'errou';

export interface MonthActual {
  /** AAAA-MM. */
  month: string;
  income: number;
  expense: number;
  savings: number;
  balance: number;
}

export interface ProjectionCheck {
  month: string;
  /** Data de corte da projeção usada — o que o app sabia até ali. */
  madeOn: string;
  /** Meses de antecedência: 1 = feita no mês anterior. */
  lead: number;
  source: 'live' | 'backfill';
  projected: {
    income: number;
    expense: number;
    savings: number;
    balance: number;
    committed: number;
  };
  actual: MonthActual;
  /** Realizado − projetado. Positivo = gastou mais do que a projeção dizia. */
  delta: { income: number; expense: number; balance: number };
  /** Erro relativo na despesa. É sobre ele que sai o veredito. */
  errorPct: number;
  verdict: Verdict;
}

export interface ScoreSummary {
  months: number;
  acertou: number;
  quase: number;
  errou: number;
  /** Erro absoluto MEDIANO na despesa. A mediana não se deixa levar por um mês fora da curva. */
  typicalError: number;
  /** Erro médio COM SINAL: positivo = a projeção erra para baixo. */
  bias: number;
  /** Quantos dos meses julgados vêm de reconstrução, não de previsão. */
  reconstructed: number;
  since: string | null;
}

const round = (n: number): number => Math.round(n * 100) / 100;

function currentMonth(): { year: number; month: number } {
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() + 1 };
}

/* ------------------------------------------------------------------ *
 * Gravar
 * ------------------------------------------------------------------ */

const upsert = (overwriteLive: boolean) =>
  db.prepare(`
    INSERT INTO projection_snapshots
      (target_month, made_month, mode, made_on, lead, income, expense, savings, balance, committed, source)
    VALUES
      (@target, @made, @mode, @madeOn, @lead, @income, @expense, @savings, @balance, @committed, @source)
    ON CONFLICT(target_month, made_month, mode) DO UPDATE SET
      made_on   = excluded.made_on,
      lead      = excluded.lead,
      income    = excluded.income,
      expense   = excluded.expense,
      savings   = excluded.savings,
      balance   = excluded.balance,
      committed = excluded.committed,
      source    = excluded.source
    ${overwriteLive ? '' : "WHERE projection_snapshots.source = 'backfill'"}
  `);

/**
 * Guarda a projeção que acabou de ser calculada.
 *
 * Uma linha por mês projetado, com a chave no MÊS em que a projeção foi feita:
 * a tela é aberta dezenas de vezes, e o que interessa é o que o app dizia ao
 * fim daquele mês, não cada leitura. Reescrever a linha do mês corrente é o
 * comportamento certo — o mês ainda está acontecendo.
 */
export function recordProjection(months: ProjectedMonth[], mode: DateMode): void {
  if (months.length === 0) return;

  const { year, month } = currentMonth();
  const made = monthKeyOf(year, month);
  const madeOn = todayLocal();
  const stmt = upsert(true);

  const run = db.transaction((lista: ProjectedMonth[]) => {
    for (const m of lista) {
      stmt.run({
        target: monthKeyOf(m.year, m.month),
        made,
        mode,
        madeOn,
        lead: (m.year * 12 + m.month) - (year * 12 + month),
        income: round(m.income),
        expense: round(m.expense),
        savings: round(m.savings),
        balance: round(m.balance),
        committed: round(m.committed),
        source: 'live',
      });
    }
  });
  run(months);
}

/**
 * Reconstrói, para cada mês já fechado, a projeção que teria saído no fim do
 * mês anterior. Nunca toca numa linha `live`.
 *
 * Começa onde a média de 3 meses tem de onde sair: sem os meses fechados
 * anteriores, a "projeção" seria só o contratado, e reprová-la por isso seria
 * injusto com ela.
 */
export function backfillProjectionHistory(mode: DateMode, baselineMonths = 3): { rows: number } {
  const limites = db
    .prepare("SELECT MIN(date) AS first, MAX(date) AS last FROM transactions WHERE ignored = 0")
    .get() as { first: string | null; last: string | null };
  if (!limites.first) return { rows: 0 };

  const [fy, fm] = limites.first.split('-').map(Number) as [number, number];
  const hoje = currentMonth();

  // Primeiro alvo possível: aquele cujo corte (o mês anterior) já tem a janela
  // inteira da média atrás de si.
  const primeiro = addMonths(fy, fm, baselineMonths + 1);
  const ultimo = addMonths(hoje.year, hoje.month, -1); // último mês fechado

  const stmt = upsert(false);
  let rows = 0;

  const run = db.transaction(() => {
    let alvo = primeiro;
    while (alvo.year * 12 + alvo.month <= ultimo.year * 12 + ultimo.month) {
      const corte = addMonths(alvo.year, alvo.month, -1);
      const [previsto] = project(1, baselineMonths, mode, corte);
      if (previsto) {
        stmt.run({
          target: monthKeyOf(alvo.year, alvo.month),
          made: monthKeyOf(corte.year, corte.month),
          mode,
          madeOn: monthRange(corte.year, corte.month).to,
          lead: 1,
          income: round(previsto.income),
          expense: round(previsto.expense),
          savings: round(previsto.savings),
          balance: round(previsto.balance),
          committed: round(previsto.committed),
          source: 'backfill',
        });
        rows += 1;
      }
      alvo = addMonths(alvo.year, alvo.month, 1);
    }
  });
  run();

  return { rows };
}

/* ------------------------------------------------------------------ *
 * Conferir
 * ------------------------------------------------------------------ */

/**
 * O realizado de cada mês fechado.
 *
 * O mês corrente fica de fora de propósito: no dia 8, ele tem oito dias de
 * gasto e um mês de projeção — comparar os dois diria que a projeção errou
 * feio quando na verdade o mês nem começou a acontecer.
 *
 * A receita segue a mesma regra do resto do app (`RENDA`): reembolso passa
 * pelo caixa e não é renda.
 */
export function realizedMonths(mode: DateMode): MonthActual[] {
  const col = dateCol(mode, 't.');
  const { year, month } = currentMonth();

  const rows = db
    .prepare(`
      SELECT substr(${col}, 1, 7) AS month,
             SUM(CASE WHEN t.type = 'income'  AND ${RENDA} THEN t.amount ELSE 0 END) AS income,
             SUM(CASE WHEN t.type = 'expense' THEN t.amount ELSE 0 END) AS expense,
             SUM(CASE WHEN t.type = 'savings' THEN t.amount ELSE 0 END) AS savings
        FROM transactions t
        LEFT JOIN categories c ON c.id = t.category_id
       WHERE t.ignored = 0 AND ${col} < ?
       GROUP BY month
       ORDER BY month
    `)
    .all(`${monthKeyOf(year, month)}-01`) as {
    month: string;
    income: number;
    expense: number;
    savings: number;
  }[];

  return rows.map((r) => ({
    month: r.month,
    income: round(r.income),
    expense: round(r.expense),
    savings: round(r.savings),
    balance: round(r.income - r.expense - r.savings),
  }));
}

interface SnapshotRow {
  target_month: string;
  made_on: string;
  lead: number;
  source: 'live' | 'backfill';
  income: number;
  expense: number;
  savings: number;
  balance: number;
  committed: number;
}

/**
 * Uma projeção por mês fechado, e sempre a de MENOR antecedência.
 *
 * A tela guarda a projeção de todos os meses do horizonte — a de março existe
 * feita em setembro (seis meses antes) e feita em fevereiro (um mês antes).
 * Julgar março pela de setembro e abril pela de março compararia coisas
 * diferentes, e a nota diria mais sobre o horizonte sorteado do que sobre a
 * projeção. Então: o menor `lead` primeiro e, entre iguais, a previsão de
 * verdade na frente da reconstrução.
 */
function bestPerMonth(mode: DateMode, before: string): Map<string, SnapshotRow> {
  const rows = db
    .prepare(`
      SELECT target_month, made_on, lead, source, income, expense, savings, balance, committed
        FROM projection_snapshots
       WHERE mode = ? AND target_month < ?
       ORDER BY target_month,
                lead ASC,
                CASE source WHEN 'live' THEN 0 ELSE 1 END,
                made_on DESC
    `)
    .all(mode, before) as SnapshotRow[];

  const best = new Map<string, SnapshotRow>();
  for (const r of rows) if (!best.has(r.target_month)) best.set(r.target_month, r);
  return best;
}

function verdictFor(errorPct: number): Verdict {
  const e = Math.abs(errorPct);
  if (e <= ACERTOU) return 'acertou';
  if (e <= QUASE) return 'quase';
  return 'errou';
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const meio = Math.floor(s.length / 2);
  return s.length % 2 ? s[meio]! : (s[meio - 1]! + s[meio]!) / 2;
}

/**
 * O placar completo: reconstrói o que falta, confere mês a mês e resume.
 *
 * Reconstruir aqui (e não num script à parte) é o que faz o histórico existir
 * na primeira vez que a tela abre. É idempotente: linha `live` nunca é tocada,
 * e a reconstrução só reescreve a si mesma.
 */
export function scoreboard(mode: DateMode): {
  checks: ProjectionCheck[];
  summary: ScoreSummary;
  actuals: MonthActual[];
} {
  backfillProjectionHistory(mode);

  const { year, month } = currentMonth();
  const actuals = realizedMonths(mode);
  const porMes = new Map(actuals.map((a) => [a.month, a]));
  const best = bestPerMonth(mode, monthKeyOf(year, month));

  const checks: ProjectionCheck[] = [];
  for (const [alvo, snap] of best) {
    const real = porMes.get(alvo);
    if (!real || snap.expense <= 0) continue; // sem realizado, não há o que julgar

    const errorPct = (real.expense - snap.expense) / snap.expense;
    checks.push({
      month: alvo,
      madeOn: snap.made_on,
      lead: snap.lead,
      source: snap.source,
      projected: {
        income: snap.income,
        expense: snap.expense,
        savings: snap.savings,
        balance: snap.balance,
        committed: snap.committed,
      },
      actual: real,
      delta: {
        income: round(real.income - snap.income),
        expense: round(real.expense - snap.expense),
        balance: round(real.balance - snap.balance),
      },
      errorPct,
      verdict: verdictFor(errorPct),
    });
  }

  checks.sort((a, b) => a.month.localeCompare(b.month));

  const erros = checks.map((c) => c.errorPct);
  const summary: ScoreSummary = {
    months: checks.length,
    acertou: checks.filter((c) => c.verdict === 'acertou').length,
    quase: checks.filter((c) => c.verdict === 'quase').length,
    errou: checks.filter((c) => c.verdict === 'errou').length,
    typicalError: median(erros.map(Math.abs)),
    bias: erros.length ? erros.reduce((s, e) => s + e, 0) / erros.length : 0,
    reconstructed: checks.filter((c) => c.source === 'backfill').length,
    since: checks[0]?.month ?? null,
  };

  return { checks, summary, actuals };
}
