/**
 * Histórico e evolução da carteira.
 *
 * A tabela `investments` guarda só o retrato de agora — cada sync apaga e
 * reinsere. Para responder "está rendendo?" é preciso guardar o passado, e é
 * isso que os snapshots fazem: uma linha por dia.
 *
 * Duas naturezas de dado, e a honestidade está em não misturá-las:
 *
 *   market    FIIs, ações, CDB. O Pluggy não devolve cotação de ontem, então
 *             o mercado só tem história DAQUI PRA FRENTE — um retrato por sync.
 *   caixinha  a reserva em RDB. Some do extrato como `type='savings'` (aporte
 *             positivo, resgate negativo), então dá para RECONSTRUIR o saldo
 *             para trás: parte do saldo atual que você informa e desfaz os
 *             fluxos, dia a dia. Retroativo de verdade.
 *
 * Por isso o retrato reconstruído tem `market = NULL`: inventar um valor de
 * mercado para uma data sem cotação enganaria mais do que informar.
 */
import { db, getSetting, setSetting } from './db.ts';
import { todayLocal as today } from './dates.ts';

const ANCHOR_VALUE = 'caixinha_balance';
const ANCHOR_DATE = 'caixinha_balance_date';

interface Flow {
  date: string;
  amount: number;
}

/*
 * Só os fluxos da RESERVA. Poupança em categoria de carteira (venda de FII,
 * aporte em ação) é outro dinheiro: somar os dois fazia a venda de um FII em
 * julho aparecer como resgate da caixinha, e a história da reserva inteira
 * saía errada. O filtro é pela flag `savings_kind`, não pelo nome.
 */
const RESERVA = `
  FROM transactions t
  LEFT JOIN categories c ON c.id = t.category_id
 WHERE t.type = 'savings' AND COALESCE(c.savings_kind, 'reserve') <> 'wallet'`;

function savingsFlows(): Flow[] {
  return db.prepare(`SELECT t.date, t.amount ${RESERVA} ORDER BY t.date`).all() as Flow[];
}

/** Última data com aporte/resgate — âncora natural do "saldo é de quando?". */
function lastSavingsDate(): string {
  const row = db.prepare(`SELECT MAX(t.date) AS d ${RESERVA}`).get() as { d: string | null };
  return row.d ?? today();
}

/**
 * Define o saldo atual da caixinha. É a única informação que o extrato não
 * tem: o resgate mostra quanto saiu, nunca quanto sobrou rendendo lá dentro.
 */
export function setCaixinhaBalance(value: number, asOf?: string): void {
  setSetting(ANCHOR_VALUE, String(value));
  setSetting(ANCHOR_DATE, asOf ?? lastSavingsDate());
}

/**
 * Saldo da caixinha hoje: a âncora mais os fluxos que aconteceram depois dela.
 * Sem âncora informada, assume 0 na última data de fluxo — que é o caso de
 * quem resgatou tudo.
 */
export function caixinhaCurrent(): number {
  const anchorValue = Number(getSetting(ANCHOR_VALUE) ?? '0');
  const anchorDate = getSetting(ANCHOR_DATE) ?? lastSavingsDate();
  const after = (
    db.prepare(`SELECT COALESCE(SUM(t.amount), 0) AS s ${RESERVA} AND t.date > ?`).get(anchorDate) as {
      s: number;
    }
  ).s;
  return round(anchorValue + after);
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

export interface SnapshotPoint {
  date: string;
  /** Valor de mercado (renda variável + fixa do Pluggy). NULL quando reconstruído. */
  market: number | null;
  /** Reserva em RDB reconstruída dos fluxos. */
  caixinha: number;
  /** market + caixinha. NULL quando o mercado é desconhecido. */
  total: number | null;
  source: 'live' | 'backfill';
}

/**
 * Reconstrói o saldo da caixinha ao fim de cada dia em que houve movimento.
 *
 * Roda para trás a partir do saldo atual: o saldo antes do primeiro registro é
 * o atual menos a soma de todos os fluxos; daí segue somando dia a dia até
 * fechar exatamente no saldo de hoje.
 */
export function caixinhaSeries(): { date: string; caixinha: number }[] {
  const flows = savingsFlows();
  if (flows.length === 0) return [];

  const current = caixinhaCurrent();
  const totalNet = flows.reduce((s, f) => s + f.amount, 0);

  let bal = current - totalNet; // saldo antes do primeiro registro
  const byDate = new Map<string, number>();
  for (const f of flows) byDate.set(f.date, (byDate.get(f.date) ?? 0) + f.amount);

  const points: { date: string; caixinha: number }[] = [];
  for (const [date, delta] of [...byDate.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    bal = round(bal + delta);
    points.push({ date, caixinha: bal });
  }
  return points;
}

/**
 * Grava o retrato de hoje: mercado do Pluggy + caixinha atual.
 *
 * Chamado a cada sync. Um dia = uma linha (o último retrato do dia vence), para
 * não encher a série de ruído quando você sincroniza várias vezes.
 */
export function recordDailySnapshot(): void {
  const day = today();
  const mkt = db
    .prepare('SELECT COALESCE(SUM(balance), 0) AS s, COUNT(*) AS c FROM investments WHERE balance > 0')
    .get() as { s: number; c: number };
  const caixinha = caixinhaCurrent();
  const market = round(mkt.s);
  const total = round(market + caixinha);

  db.prepare(`
    INSERT INTO investment_snapshots (date, market, caixinha, total, positions, source)
    VALUES (@date, @market, @caixinha, @total, @positions, 'live')
    ON CONFLICT(date) DO UPDATE SET
      market = excluded.market,
      caixinha = excluded.caixinha,
      total = excluded.total,
      positions = excluded.positions,
      source = 'live'
  `).run({ date: day, market, caixinha, total, positions: mkt.c });
}

/**
 * Semeia o histórico da caixinha para trás. Reconstrução, não invenção: só a
 * caixinha, com mercado NULL. Nunca sobrescreve um retrato `live`.
 */
export function backfillCaixinhaSnapshots(): { rows: number } {
  const series = caixinhaSeries();
  if (series.length === 0) return { rows: 0 };

  const upsert = db.prepare(`
    INSERT INTO investment_snapshots (date, market, caixinha, total, positions, source)
    VALUES (@date, NULL, @caixinha, NULL, 0, 'backfill')
    ON CONFLICT(date) DO UPDATE SET caixinha = excluded.caixinha
      WHERE investment_snapshots.source = 'backfill'
  `);
  // Refaz a reconstrução inteira em vez de só atualizar: se um fluxo deixou de
  // contar (a venda de FII que saiu da reserva), o dia dele precisa sumir da
  // série, e um upsert nunca apaga. Retratos `live` não são tocados.
  const run = db.transaction((pts: typeof series) => {
    db.prepare("DELETE FROM investment_snapshots WHERE source = 'backfill'").run();
    for (const p of pts) upsert.run(p);
  });
  run(series);
  return { rows: series.length };
}

export function snapshotHistory(): SnapshotPoint[] {
  return db
    .prepare(`
      SELECT date, market, caixinha, total, source
        FROM investment_snapshots
       ORDER BY date
    `)
    .all() as SnapshotPoint[];
}
