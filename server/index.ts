/**
 * Servidor local. Escuta so em 127.0.0.1 -- nada disso fica exposto na rede.
 */
import 'dotenv/config';
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, dirname, join } from 'node:path';
import Database from 'better-sqlite3';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

import { db, dbPath, getSetting, setSetting, type AccountRow, type CategoryRow, type TxType } from './db.ts';
import { seed } from './seed.ts';
import { applyRules, resolveIofCategories } from './categorize.ts';
import { ingest } from './ingest.ts';
import { parseFile, asCreditCardExpenses } from './importers/ofx.ts';
import { syncAll, storedItems, rememberItem, forgetItem, importItemIdsFromEnv, refreshInvestments } from './sync.ts';
import * as pluggy from './pluggy.ts';
import {
  availableYears, breakdown, kpis, monthlySeries, openInstallments,
  previousPeriod, topMerchants, recurring, dateCol,
  expectedIncome, installmentSummary, expandInstallmentGroup, inheritInstallmentGroup,
  applyCategory,
} from './queries.ts';
import { effectiveDateFor } from './dates.ts';
import { plan, essentialMonthlyTypical } from './plan.ts';
import {
  WORK_REGIMES, adoptExistingDatabase, checklist, dismissChecklist, payDays, profile, updateProfile,
} from './profile.ts';
import { alerts, dismissAlert, restoreAlerts } from './alerts.ts';
import { labor } from './labor.ts';
import { budgetSuggestion } from './suggestion.ts';
import { portfolio } from './investments.ts';
import { setCaixinhaBalance, caixinhaCurrent, backfillCaixinhaSnapshots, recordDailySnapshot } from './snapshots.ts';
import { matchBillPayments, billPaymentSuggestions } from './internal.ts';
import { project } from './projection.ts';
import {
  rulesOverview, ruleMatches, previewPattern, reorderRules, insertRuleAtTop, applyRule,
} from './rules.ts';
import { recordProjection, scoreboard } from './accuracy.ts';

const here = dirname(fileURLToPath(import.meta.url));
const app = Fastify({ logger: { transport: undefined, level: 'warn' }, bodyLimit: 20 * 1024 * 1024 });

/*
 * No app instalado a API atende numa porta local, e qualquer outro programa no
 * mesmo PC poderia chamá-la e ler os seus dados. O Electron gera um token
 * aleatório por sessão e o injeta em toda requisição da janela; sem ele, nada
 * responde. No modo de desenvolvimento não há token.
 *
 * Toda requisição, e não só as de /api: conferir o prefixo na URL crua deixava
 * passar /%61pi/status, que o roteador decodifica para /api/status antes de
 * casar a rota. Sem olhar o caminho, não há grafia que fure.
 */
const SESSION_TOKEN = process.env.GASTOS_TOKEN;
if (SESSION_TOKEN) {
  app.addHook('onRequest', async (req, reply) => {
    if (req.headers['x-gastos-token'] !== SESSION_TOKEN) {
      return reply.code(401).send({ error: 'Acesso negado' });
    }
  });
}

seed(); // idempotente: so insere o que ainda nao existe
adoptExistingDatabase(); // banco com dado nao e primeiro uso

const txType = z.enum(['income', 'expense', 'savings']);

/**
 * Como ler o periodo. `purchase` = quando comprei; `accrual` = quando pago.
 * Padrao `purchase`: e a pergunta do dia a dia.
 */
const dateMode = z.enum(['purchase', 'accrual']).default('purchase');

// --- Categorias -------------------------------------------------------------

/**
 * A lista vem com o uso de cada categoria (quantos lancamentos, quanto soma,
 * quando foi a ultima vez). E o que permite decidir na tela o que arquivar e
 * o que consolidar -- arquivar as cegas e como apagar sem olhar.
 *
 * Lancamentos ignorados nao contam: eles ja foram excluidos de todo o resto.
 */
app.get('/api/categories', async (req) => {
  const q = z.object({ includeArchived: z.coerce.boolean().default(false) }).parse(req.query);
  return db
    .prepare(`
      SELECT c.*,
             COUNT(t.id)                  AS uses,
             COALESCE(SUM(ABS(t.amount)), 0) AS total,
             MAX(t.date)                  AS last_used
        FROM categories c
        LEFT JOIN transactions t ON t.category_id = c.id AND t.ignored = 0
       WHERE (? = 1 OR c.archived = 0)
       GROUP BY c.id
       ORDER BY c.type, c.sort_order, c.name
    `)
    .all(q.includeArchived ? 1 : 0);
});

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Cor deve ser um hex como #1971c2');
const iconName = z.string().regex(/^[a-z0-9-]{1,40}$/, 'Ícone inválido');

/** Data no formato do input nativo. Usada em mais de uma rota. */
const DATA_ISO = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use o formato AAAA-MM-DD');
/**
 * O que uma entrada significa. Só faz sentido em categorias de receita, e a
 * diferença muda número: `reimbursement` sai da renda que as metas, a taxa de
 * poupança e o comprometimento usam como denominador.
 */
const incomeKind = z.enum(['fixed', 'variable', 'reimbursement']);

app.post('/api/categories', async (req, reply) => {
  const body = z
    .object({
      name: z.string().min(1),
      type: txType,
      color: hexColor.optional(),
      icon: iconName.nullish(),
      essential: z.boolean().default(false),
      incomeKind: incomeKind.default('variable'),
    })
    .parse(req.body);

  // Entra no fim da lista do seu tipo, nao no fim de todas.
  const next = db
    .prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM categories WHERE type = ?')
    .get(body.type) as { n: number };

  try {
    const info = db
      .prepare(
        `INSERT INTO categories (name, type, sort_order, color, icon, essential, income_kind)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        body.name, body.type, next.n, body.color ?? '#868e96', body.icon ?? null,
        body.essential ? 1 : 0,
        // Só receita carrega essa classificação; em despesa ela não significa nada.
        body.type === 'income' ? body.incomeKind : null,
      );
    return { id: info.lastInsertRowid };
  } catch {
    return reply.code(409).send({ error: 'Já existe uma categoria com esse nome e tipo.' });
  }
});

/** Nome do campo na API -> coluna no banco. Explicito, para nao virar SQL cego. */
const CATEGORY_FIELDS = {
  name: 'name',
  color: 'color',
  icon: 'icon',
  essential: 'essential',
  incomeKind: 'income_kind',
  archived: 'archived',
  sortOrder: 'sort_order',
} as const;


app.patch('/api/categories/:id', async (req, reply) => {
  const { id } = z.object({ id: z.coerce.number() }).parse(req.params);
  const body = z
    .object({
      name: z.string().min(1).optional(),
      color: hexColor.optional(),
      icon: iconName.nullish(),
      essential: z.boolean().optional(),
      incomeKind: incomeKind.optional(),
      archived: z.boolean().optional(),
      sortOrder: z.number().int().optional(),
    })
    .parse(req.body);
  // Mexeu no essencial: o passo "marcar os gastos essenciais" esta feito.
  if (body.essential !== undefined) setSetting('profile.essentialsReviewed', '1');

  const fields: string[] = [];
  const values: unknown[] = [];
  for (const [key, column] of Object.entries(CATEGORY_FIELDS)) {
    const v = (body as Record<string, unknown>)[key];
    if (v === undefined) continue;
    fields.push(`${column} = ?`);
    values.push(typeof v === 'boolean' ? (v ? 1 : 0) : v);
  }
  if (fields.length === 0) return { ok: true };

  try {
    db.prepare(`UPDATE categories SET ${fields.join(', ')} WHERE id = ?`).run(...values, id);
  } catch {
    return reply.code(409).send({ error: 'Já existe uma categoria com esse nome e tipo.' });
  }
  return { ok: true };
});

/**
 * Consolidar duas categorias. Move lancamentos, regras e orcamento para o
 * destino e arquiva a origem -- nada e apagado, e o historico continua
 * somando no lugar certo.
 *
 * Orcamento e o unico caso com conflito possivel (UNIQUE ano/mes/categoria):
 * quando os dois tem valor no mesmo mes, os valores se somam.
 */
app.post('/api/categories/:id/merge', async (req, reply) => {
  const { id } = z.object({ id: z.coerce.number() }).parse(req.params);
  const { targetId } = z.object({ targetId: z.coerce.number() }).parse(req.body);
  if (id === targetId) return reply.code(400).send({ error: 'Escolha uma categoria diferente.' });

  const from = db.prepare('SELECT * FROM categories WHERE id = ?').get(id) as CategoryRow | undefined;
  const to = db.prepare('SELECT * FROM categories WHERE id = ?').get(targetId) as CategoryRow | undefined;
  if (!from || !to) return reply.code(404).send({ error: 'Categoria não encontrada.' });
  if (from.type !== to.type) {
    return reply.code(400).send({ error: 'Só dá para juntar categorias do mesmo tipo.' });
  }

  const run = db.transaction(() => {
    const moved = db
      .prepare("UPDATE transactions SET category_id = ?, updated_at = datetime('now') WHERE category_id = ?")
      .run(targetId, id).changes;
    const rules = db.prepare('UPDATE rules SET category_id = ? WHERE category_id = ?').run(targetId, id).changes;
    db.prepare(`
      INSERT INTO budgets (year, month, category_id, amount)
        SELECT year, month, ?, amount FROM budgets WHERE category_id = ?
      ON CONFLICT(year, month, category_id) DO UPDATE SET amount = budgets.amount + excluded.amount
    `).run(targetId, id);
    db.prepare('DELETE FROM budgets WHERE category_id = ?').run(id);
    db.prepare('UPDATE categories SET archived = 1 WHERE id = ?').run(id);
    return { moved, rules };
  });

  return { ok: true, target: to.name, ...run() };
});

// --- Metas e reserva --------------------------------------------------------

app.get('/api/plan', async (req) => {
  const q = z.object({ mode: dateMode }).parse(req.query);
  return { ...plan(q.mode), labor: labor() };
});

const goalBody = z.object({
  name: z.string().min(1),
  kind: z.enum(['reserve', 'goal']).default('goal'),
  targetAmount: z.number().positive().nullish(),
  reserveMonths: z.number().int().min(1).max(36).nullish(),
  targetDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use o formato AAAA-MM-DD').nullish(),
  savedAmount: z.number().min(0).default(0),
  priority: z.boolean().default(false),
  color: hexColor.nullish(),
  icon: iconName.nullish(),
  notes: z.string().nullish(),
});

app.post('/api/goals', async (req, reply) => {
  const body = goalBody.parse(req.body);

  // So existe uma reserva: ela e o piso do plano, nao uma meta entre outras.
  if (body.kind === 'reserve') {
    const existing = db
      .prepare("SELECT id FROM goals WHERE kind = 'reserve' AND archived = 0")
      .get() as { id: number } | undefined;
    if (existing) {
      return reply.code(409).send({ error: 'Já existe uma reserva. Edite a que existe.' });
    }
  } else if (!body.targetAmount) {
    return reply.code(400).send({ error: 'Uma meta precisa de valor alvo.' });
  }

  const info = db
    .prepare(`
      INSERT INTO goals (name, kind, target_amount, reserve_months, target_date,
                         saved_amount, priority, color, icon, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      body.name,
      body.kind,
      body.kind === 'goal' ? body.targetAmount ?? null : null,
      body.kind === 'reserve' ? body.reserveMonths ?? 6 : null,
      body.targetDate ?? null,
      body.savedAmount,
      body.priority ? 1 : 0,
      body.color ?? null,
      body.icon ?? null,
      body.notes ?? null,
    );
  return { id: info.lastInsertRowid };
});

/** Nome do campo na API -> coluna no banco. */
const GOAL_FIELDS = {
  name: 'name',
  targetAmount: 'target_amount',
  reserveMonths: 'reserve_months',
  targetDate: 'target_date',
  savedAmount: 'saved_amount',
  priority: 'priority',
  color: 'color',
  icon: 'icon',
  notes: 'notes',
  archived: 'archived',
} as const;

app.patch('/api/goals/:id', async (req, reply) => {
  const { id } = z.object({ id: z.coerce.number() }).parse(req.params);
  const body = goalBody
    .partial()
    .extend({ archived: z.boolean().optional() })
    .omit({ kind: true })
    .parse(req.body);

  const fields: string[] = [];
  const values: unknown[] = [];
  for (const [key, column] of Object.entries(GOAL_FIELDS)) {
    const v = (body as Record<string, unknown>)[key];
    if (v === undefined) continue;
    fields.push(`${column} = ?`);
    values.push(typeof v === 'boolean' ? (v ? 1 : 0) : v);
  }
  if (fields.length === 0) return { ok: true };

  const info = db
    .prepare(`UPDATE goals SET ${fields.join(', ')}, updated_at = datetime('now') WHERE id = ?`)
    .run(...values, id);
  if (info.changes === 0) return reply.code(404).send({ error: 'Meta não encontrada.' });
  return { ok: true };
});

app.delete('/api/goals/:id', async (req) => {
  const { id } = z.object({ id: z.coerce.number() }).parse(req.params);
  db.prepare('DELETE FROM goals WHERE id = ?').run(id);
  return { ok: true };
});

// --- Contas -----------------------------------------------------------------

app.get('/api/accounts', async () => {
  return db
    .prepare(`
      SELECT *, COALESCE(custom_name, name) AS name, name AS bank_name
        FROM accounts WHERE archived = 0
       ORDER BY institution, kind DESC, name
    `)
    .all();
});

app.post('/api/accounts', async (req) => {
  const body = z
    .object({
      name: z.string().min(1),
      kind: z.enum(['bank', 'credit']),
      institution: z.string().optional(),
      closing_day: z.number().int().min(1).max(31).nullable().optional(),
      due_day: z.number().int().min(1).max(31).nullable().optional(),
    })
    .parse(req.body);

  const info = db
    .prepare(
      `INSERT INTO accounts (name, kind, institution, closing_day, due_day, source)
       VALUES (?, ?, ?, ?, ?, 'manual')`,
    )
    .run(body.name, body.kind, body.institution ?? null, body.closing_day ?? null, body.due_day ?? null);
  return { id: info.lastInsertRowid };
});

/**
 * Mudar fechamento/vencimento recalcula a data efetiva das transacoes do
 * cartao -- senao o historico fica com a competencia errada.
 */
app.patch('/api/accounts/:id', async (req) => {
  const { id } = z.object({ id: z.coerce.number() }).parse(req.params);
  const body = z
    .object({
      name: z.string().min(1).optional(),
      closing_day: z.number().int().min(1).max(31).nullable().optional(),
      due_day: z.number().int().min(1).max(31).nullable().optional(),
    })
    .parse(req.body);

  const fields: string[] = [];
  const values: unknown[] = [];
  for (const [k, v] of Object.entries(body)) {
    if (v === undefined) continue;
    // Apelido vai para `custom_name`: `name` pertence a sincronizacao.
    fields.push(`${k === 'name' ? 'custom_name' : k} = ?`);
    values.push(v);
  }
  if (fields.length === 0) return { ok: true, recalculated: 0 };

  db.prepare(`UPDATE accounts SET ${fields.join(', ')} WHERE id = ?`).run(...values, id);

  const recalculated = recalcEffectiveDates(id);
  return { ok: true, recalculated };
});

function recalcEffectiveDates(accountId: number): number {
  const account = db.prepare('SELECT * FROM accounts WHERE id = ?').get(accountId) as AccountRow | undefined;
  if (!account) return 0;

  const rows = db
    .prepare('SELECT id, date FROM transactions WHERE account_id = ?')
    .all(accountId) as { id: number; date: string }[];

  const update = db.prepare('UPDATE transactions SET effective_date = ? WHERE id = ?');
  let n = 0;

  const run = db.transaction(() => {
    for (const row of rows) {
      const eff =
        account.kind === 'credit'
          ? effectiveDateFor(row.date, account.closing_day, account.due_day)
          : row.date;
      update.run(eff, row.id);
      n += 1;
    }
  });
  run();
  return n;
}

// --- Transacoes -------------------------------------------------------------

/** Colunas que a UI pode ordenar. Lista fechada: o valor entra na SQL. */
const SORTABLE = {
  effective_date: 't.effective_date',
  date: 't.date',
  amount: 't.amount',
  description: 't.description',
  category: 'c.name',
  account: 'a.name',
} as const;

app.get('/api/transactions', async (req) => {
  const q = z
    .object({
      year: z.coerce.number().optional(),
      month: z.coerce.number().min(1).max(12).optional(),
      categoryId: z.coerce.number().optional(),
      accountId: z.coerce.number().optional(),
      type: txType.optional(),
      source: z.string().optional(),
      uncategorized: z.coerce.boolean().optional(),
      /** Por padrao transferencias internas ficam fora da lista. */
      includeIgnored: z.coerce.boolean().default(false),
      onlyInstallments: z.coerce.boolean().optional(),
      minAmount: z.coerce.number().optional(),
      maxAmount: z.coerce.number().optional(),
      search: z.string().optional(),
      mode: dateMode,
      sort: z.enum(['effective_date', 'date', 'amount', 'description', 'category', 'account'])
        .default('date'),
      dir: z.enum(['asc', 'desc']).default('desc'),
      limit: z.coerce.number().min(1).max(500).default(100),
      offset: z.coerce.number().min(0).default(0),
    })
    .parse(req.query);

  const where: string[] = ['1 = 1'];
  const params: unknown[] = [];

  const periodCol = dateCol(q.mode);

  if (q.year) {
    where.push(`${periodCol} BETWEEN ? AND ?`);
    if (q.month) {
      const m = String(q.month).padStart(2, '0');
      const last = new Date(Date.UTC(q.year, q.month, 0)).getUTCDate();
      params.push(`${q.year}-${m}-01`, `${q.year}-${m}-${last}`);
    } else {
      params.push(`${q.year}-01-01`, `${q.year}-12-31`);
    }
  }
  if (q.categoryId) {
    where.push('t.category_id = ?');
    params.push(q.categoryId);
  }
  if (q.accountId) {
    where.push('t.account_id = ?');
    params.push(q.accountId);
  }
  if (q.type) {
    where.push('t.type = ?');
    params.push(q.type);
  }
  if (q.source) {
    where.push('t.source = ?');
    params.push(q.source);
  }
  if (q.uncategorized) where.push('t.category_id IS NULL');
  if (q.onlyInstallments) where.push('t.installment_total IS NOT NULL');
  if (!q.includeIgnored) where.push('t.ignored = 0');
  if (q.minAmount !== undefined) {
    where.push('t.amount >= ?');
    params.push(q.minAmount);
  }
  if (q.maxAmount !== undefined) {
    where.push('t.amount <= ?');
    params.push(q.maxAmount);
  }
  if (q.search) {
    where.push('(t.description LIKE ? OR t.merchant LIKE ? OR t.alias LIKE ?)');
    params.push(`%${q.search}%`, `%${q.search}%`, `%${q.search}%`);
  }

  const clause = where.join(' AND ');
  const from = `
    FROM transactions t
    LEFT JOIN categories c ON c.id = t.category_id
    LEFT JOIN accounts a   ON a.id = t.account_id
   WHERE ${clause}`;

  const totals = db
    .prepare(`
      SELECT COUNT(*) AS total,
             COALESCE(SUM(CASE WHEN t.type = 'income'  THEN t.amount END), 0) AS income,
             COALESCE(SUM(CASE WHEN t.type = 'expense' THEN t.amount END), 0) AS expense
      ${from}
    `)
    .get(...params) as { total: number; income: number; expense: number };

  const order = `${SORTABLE[q.sort]} ${q.dir === 'asc' ? 'ASC' : 'DESC'}`;

  const rows = db
    .prepare(`
      SELECT t.*, c.name AS category_name, a.name AS account_name, a.kind AS account_kind
      ${from}
       ORDER BY ${order}, t.id DESC
       LIMIT ? OFFSET ?
    `)
    .all(...params, q.limit, q.offset);

  return { rows, total: totals.total, income: totals.income, expense: totals.expense };
});

/**
 * Edicao em massa. Categorizar 400 Pix um a um e inviavel -- com selecao
 * multipla vira um clique, e opcionalmente vira regra para os proximos.
 */
app.post('/api/transactions/bulk', async (req) => {
  const body = z
    .object({
      ids: z.array(z.number()).min(1).max(2000),
      categoryId: z.number().nullable().optional(),
      ignored: z.boolean().optional(),
      type: txType.optional(),
      alias: z.string().nullable().optional(),
      /**
       * Parcela editada leva as irmãs junto. É o padrão porque a compra é uma
       * só; desligar existe para o caso raro de você querer separar uma
       * parcela específica do resto.
       */
      applyToGroup: z.boolean().default(true),
    })
    .parse(req.body);

  // Categoria e apelido descrevem a COMPRA, então valem para o grupo inteiro.
  // `ignored` e `type` não: eles falam de uma linha específica no extrato.
  const groupIds = body.applyToGroup ? expandInstallmentGroup(body.ids) : body.ids;
  const groupPlaceholders = groupIds.map(() => '?').join(',');
  const placeholders = body.ids.map(() => '?').join(',');
  let updated = 0;

  /*
   * A categoria manda no tipo, e o tipo manda no sinal.
   *
   * O seletor da tela ja agrupa as categorias por tipo ("Poupanca > Reserva de
   * emergencia"), entao escolher uma categoria de poupanca E dizer que aquilo e
   * poupanca. Antes so o `category_id` mudava, e sobrava um lancamento com
   * categoria de poupanca e tipo de receita -- contando como renda numa
   * categoria que diz o contrario.
   *
   * O sinal sai da direcao do dinheiro, que o tipo ANTERIOR ja conta:
   *
   *   era despesa -> saiu da conta para a carteira   = aporte,  positivo
   *   era receita -> saiu da carteira para a conta   = resgate, negativo
   *
   * E por isso que vender acao para pagar fatura nao vira renda: entra como
   * poupanca negativa, que e exatamente o que aconteceu com o seu patrimonio.
   */
  let typeChanged: TxType | null = null;

  const run = db.transaction(() => {
    if (body.categoryId !== undefined) {
      const r = applyCategory(groupIds, body.categoryId);
      updated = r.updated;
      typeChanged = r.typeChanged;
    }
    if (body.alias !== undefined) {
      // String vazia é "tirei o apelido", não um apelido em branco.
      const alias = body.alias?.trim() ? body.alias.trim() : null;
      db.prepare(
        `UPDATE transactions SET alias = ?, updated_at = datetime('now')
          WHERE id IN (${groupPlaceholders})`,
      ).run(alias, ...groupIds);
      updated = Math.max(updated, groupIds.length);
    }
    if (body.ignored !== undefined) {
      // ignored_source = 'manual': a reavaliacao que roda a cada sync passa
      // longe do que voce decidiu aqui.
      db.prepare(
        `UPDATE transactions SET ignored = ?, ignored_source = 'manual' WHERE id IN (${placeholders})`,
      ).run(body.ignored ? 1 : 0, ...body.ids);
      updated = Math.max(updated, body.ids.length);
    }
    if (body.type) {
      // Mesma regra de sinal da troca por categoria, para os dois caminhos
      // chegarem no mesmo lugar.
      db.prepare(
        `UPDATE transactions
            SET type = ?,
                amount = CASE
                  WHEN ? <> 'savings'   THEN ABS(amount)
                  WHEN type = 'income'  THEN -ABS(amount)
                  WHEN type = 'expense' THEN ABS(amount)
                  ELSE amount
                END
          WHERE id IN (${placeholders})`,
      ).run(body.type, body.type, ...body.ids);
      updated = Math.max(updated, body.ids.length);
    }
  });
  run();

  return { updated, group: groupIds.length, typeChanged };
});

app.post('/api/transactions', async (req) => {
  const body = z
    .object({
      date: z.string(),
      description: z.string().min(1),
      amount: z.number().positive(),
      type: txType,
      categoryId: z.number().nullable().optional(),
      accountId: z.number().nullable().optional(),
      notes: z.string().optional(),
    })
    .parse(req.body);

  const result = ingest([
    {
      accountId: body.accountId ?? null,
      date: body.date,
      description: body.description,
      signedAmount: body.type === 'income' ? body.amount : -body.amount,
      source: 'manual',
    },
  ]);

  if (body.categoryId) {
    const row = db
      .prepare('SELECT id FROM transactions ORDER BY id DESC LIMIT 1')
      .get() as { id: number };
    db.prepare("UPDATE transactions SET category_id = ?, category_source = 'manual' WHERE id = ?").run(
      body.categoryId,
      row.id,
    );
  }
  return result;
});

/**
 * Corrigir a categoria de uma transacao. `createRule` transforma a correcao
 * numa regra: e assim que a categorizacao automatica melhora com o uso.
 */
app.patch('/api/transactions/:id', async (req) => {
  const { id } = z.object({ id: z.coerce.number() }).parse(req.params);
  const body = z
    .object({
      categoryId: z.number().nullable().optional(),
      type: txType.optional(),
      ignored: z.boolean().optional(),
      notes: z.string().optional(),
      alias: z.string().nullable().optional(),
      applyToGroup: z.boolean().default(true),
      createRule: z.boolean().optional(),
      rulePattern: z.string().optional(),
    })
    .parse(req.body);

  const tx = db.prepare('SELECT * FROM transactions WHERE id = ?').get(id) as
    | { description: string; type: TxType }
    | undefined;
  if (!tx) return { ok: false, error: 'Transação não encontrada' };

  // As parcelas da mesma compra andam juntas em categoria e apelido.
  const groupIds = body.applyToGroup ? expandInstallmentGroup([id]) : [id];
  const groupPlaceholders = groupIds.map(() => '?').join(',');

  let typeChanged: TxType | null = null;
  if (body.categoryId !== undefined) {
    typeChanged = applyCategory(groupIds, body.categoryId).typeChanged;
  }
  if (body.alias !== undefined) {
    const alias = body.alias?.trim() ? body.alias.trim() : null;
    db.prepare(
      `UPDATE transactions SET alias = ?, updated_at = datetime('now')
        WHERE id IN (${groupPlaceholders})`,
    ).run(alias, ...groupIds);
  }
  if (body.type) db.prepare('UPDATE transactions SET type = ? WHERE id = ?').run(body.type, id);
  if (body.ignored !== undefined)
    db.prepare("UPDATE transactions SET ignored = ?, ignored_source = 'manual' WHERE id = ?").run(
      body.ignored ? 1 : 0,
      id,
    );
  if (body.notes !== undefined)
    db.prepare('UPDATE transactions SET notes = ? WHERE id = ?').run(body.notes, id);

  let ruleId: number | null = null;
  let applied = 0;
  if (body.createRule && body.categoryId) {
    const pattern = (body.rulePattern ?? tx.description).trim();
    // Nasce no TOPO da ordem: foi uma regra generica errando que fez voce
    // criar esta. A regra nasce com o tipo da CATEGORIA, não com o que o
    // lançamento tinha antes: uma regra que aponta para poupança e diz ser de
    // receita aplicaria a categoria sem o ajuste de sinal.
    ruleId = insertRuleAtTop({
      pattern,
      isRegex: false,
      categoryId: body.categoryId,
      type: typeChanged ?? body.type ?? tx.type,
    });
    applied = applyRules({ onlyUncategorized: true }).updated;
  }

  return { ok: true, ruleId, applied, group: groupIds.length, typeChanged };
});

// --- Regras -----------------------------------------------------------------

/**
 * A lista vem com o ALCANCE de cada regra -- quantos lancamentos ela casa,
 * em quantos ela vence, e quem pega os outros antes dela. E a diferenca entre
 * "esta regra existe" e "esta regra serve para alguma coisa".
 */
app.get('/api/rules', async () => rulesOverview());

/** O que um padrao pegaria, antes de virar regra. */
app.get('/api/rules/preview', async (req) => {
  const q = z
    .object({
      pattern: z.string().default(''),
      isRegex: z.coerce.boolean().default(false),
      categoryId: z.coerce.number().optional(),
      limit: z.coerce.number().min(1).max(50).default(8),
    })
    .parse(req.query);

  const cat = q.categoryId
    ? (db.prepare('SELECT type FROM categories WHERE id = ?').get(q.categoryId) as { type: TxType } | undefined)
    : undefined;
  if (!cat) return { matches: 0, wins: 0, manual: 0, changes: 0, invalid: false, samples: [] };

  return previewPattern(q.pattern, q.isRegex, cat.type, q.categoryId ?? null, q.limit);
});

app.post('/api/rules', async (req, reply) => {
  const body = z
    .object({
      pattern: z.string().min(1),
      isRegex: z.boolean().default(false),
      categoryId: z.number(),
    })
    .parse(req.body);

  // O tipo da regra sai da CATEGORIA, nunca do que a tela mandou: uma regra
  // que aponta para uma categoria de poupanca e diz ser de receita nao casa
  // com lancamento nenhum, e falha calada.
  const cat = db.prepare('SELECT type FROM categories WHERE id = ?').get(body.categoryId) as
    | { type: TxType }
    | undefined;
  if (!cat) return reply.code(400).send({ error: 'Categoria inexistente.' });

  const id = insertRuleAtTop({ ...body, type: cat.type });
  return { id, ...applyRules({ onlyUncategorized: true }) };
});

/** Editar uma regra existente. So o que veio no corpo muda. */
app.patch('/api/rules/:id', async (req, reply) => {
  const { id } = z.object({ id: z.coerce.number() }).parse(req.params);
  const body = z
    .object({
      pattern: z.string().min(1).optional(),
      isRegex: z.boolean().optional(),
      categoryId: z.number().optional(),
      enabled: z.boolean().optional(),
    })
    .parse(req.body ?? {});

  const atual = db.prepare('SELECT * FROM rules WHERE id = ?').get(id) as
    | { id: number; category_id: number }
    | undefined;
  if (!atual) return reply.code(404).send({ error: 'Regra nao encontrada.' });

  if (body.pattern !== undefined) {
    db.prepare('UPDATE rules SET pattern = ? WHERE id = ?').run(body.pattern.trim(), id);
  }
  if (body.isRegex !== undefined) {
    db.prepare('UPDATE rules SET is_regex = ? WHERE id = ?').run(body.isRegex ? 1 : 0, id);
  }
  if (body.enabled !== undefined) {
    db.prepare('UPDATE rules SET enabled = ? WHERE id = ?').run(body.enabled ? 1 : 0, id);
  }
  if (body.categoryId !== undefined) {
    const cat = db.prepare('SELECT type FROM categories WHERE id = ?').get(body.categoryId) as
      | { type: TxType }
      | undefined;
    if (!cat) return reply.code(400).send({ error: 'Categoria inexistente.' });
    // Categoria e tipo andam juntos, pelo mesmo motivo da criacao.
    db.prepare('UPDATE rules SET category_id = ?, type = ? WHERE id = ?').run(body.categoryId, cat.type, id);
  }

  return { ok: true };
});

/** A ordem inteira de uma vez: a tela manda os ids na ordem que voce arrumou. */
app.post('/api/rules/reorder', async (req) => {
  const body = z.object({ ids: z.array(z.number()) }).parse(req.body);
  return reorderRules(body.ids);
});

/** Os lancamentos que esta regra pega hoje, e o que acontece com cada um. */
app.get('/api/rules/:id/matches', async (req) => {
  const { id } = z.object({ id: z.coerce.number() }).parse(req.params);
  const q = z.object({ limit: z.coerce.number().min(1).max(500).default(300) }).parse(req.query);
  return ruleMatches(id, q.limit);
});

/** Aplica uma regra so, onde ela vence. */
app.post('/api/rules/:id/apply', async (req) => {
  const { id } = z.object({ id: z.coerce.number() }).parse(req.params);
  return applyRule(id);
});

app.delete('/api/rules/:id', async (req) => {
  const { id } = z.object({ id: z.coerce.number() }).parse(req.params);
  db.prepare('DELETE FROM rules WHERE id = ?').run(id);
  return { ok: true };
});

app.post('/api/rules/apply', async (req) => {
  const body = z.object({ all: z.boolean().default(false) }).parse(req.body ?? {});
  const result = applyRules({ onlyUncategorized: !body.all });
  const iof = resolveIofCategories();
  return { updated: result.updated + iof.updated };
});

// --- Orcamento --------------------------------------------------------------

/**
 * Quanto caberia em cada categoria, dada a renda.
 *
 * Rota propria e nao um campo dentro de /budgets porque a sugestao nao depende
 * do ano escolhido: ela sai do historico fechado e vale para qualquer mes que
 * voce esteja orcando.
 */
app.get('/api/budgets/suggestion', async () => budgetSuggestion());

app.get('/api/budgets', async (req) => {
  const { year } = z.object({ year: z.coerce.number() }).parse(req.query);
  return db
    .prepare(`
      SELECT b.*, c.name AS category_name, c.type AS type FROM budgets b
        JOIN categories c ON c.id = b.category_id
       WHERE b.year = ?
    `)
    .all(year);
});

app.put('/api/budgets', async (req) => {
  const body = z
    .object({
      year: z.number(),
      month: z.number().min(1).max(12),
      categoryId: z.number(),
      amount: z.number().min(0),
      /** Replica o valor deste mes ate dezembro -- planejar o ano em um clique. */
      untilDecember: z.boolean().default(false),
    })
    .parse(req.body);

  const upsert = db.prepare(`
    INSERT INTO budgets (year, month, category_id, amount) VALUES (?, ?, ?, ?)
    ON CONFLICT(year, month, category_id) DO UPDATE SET amount = excluded.amount
  `);

  const run = db.transaction(() => {
    const last = body.untilDecember ? 12 : body.month;
    for (let m = body.month; m <= last; m += 1) upsert.run(body.year, m, body.categoryId, body.amount);
  });
  run();

  return { ok: true };
});

// --- Relatorios -------------------------------------------------------------

app.get('/api/dashboard', async (req) => {
  const q = z
    .object({
      year: z.coerce.number().default(new Date().getFullYear()),
      month: z.coerce.number().min(1).max(12).nullable().optional(),
      mode: dateMode,
    })
    .parse(req.query);

  const month = q.month ?? null;
  const prev = previousPeriod(q.year, month);
  const mode = q.mode;
  const parcelas = openInstallments(mode);

  return {
    year: q.year,
    month,
    mode,
    kpis: kpis(q.year, month, mode),
    // O essencial do mes tipico, nao o do periodo escolhido: e o que dimensiona
    // a reserva. O do periodo continua dentro de `kpis`.
    essentialTypical: essentialMonthlyTypical(mode),
    // Um numero sozinho nao diz nada; comparado com o mes anterior, diz.
    previous: kpis(prev.year, prev.month, mode),
    breakdown: breakdown(q.year, month, mode),
    series: monthlySeries(q.year, mode),
    installments: parcelas,
    installmentSummary: installmentSummary(parcelas),
    // O que o orcamento diz que ainda entra: sem isso o dia 4 do mes parece
    // um mes de fome porque o salario ainda nao caiu.
    // Com os dias do seu perfil: "previsto" sem data e so metade da resposta.
    expected: { ...expectedIncome(q.year, month, mode), payDays: payDays() },
    merchants: topMerchants(q.year, month, mode),
    recurring: recurring(3, mode),
    years: availableYears(),
  };
});

// --- Importacao de arquivo --------------------------------------------------

app.post('/api/import', async (req, reply) => {
  const body = z
    .object({
      filename: z.string(),
      content: z.string(),
      accountId: z.number().nullable().default(null),
      /** Fatura de cartao em CSV vem com compras positivas; inverte o sinal. */
      creditCardBill: z.boolean().default(false),
    })
    .parse(req.body);

  try {
    let rows = parseFile(body.filename, body.content, body.accountId);
    if (body.creditCardBill) rows = asCreditCardExpenses(rows);
    if (rows.length === 0) {
      return reply.code(400).send({ error: 'Nenhum lançamento reconhecido no arquivo.' });
    }

    const result = ingest(rows);
    resolveIofCategories();
    // Parcela nova de uma compra que voce ja apelidou/categorizou herda tudo.
    inheritInstallmentGroup();

    db.prepare(
      `INSERT INTO sync_log (source, status, finished_at, inserted, updated, skipped, message)
       VALUES ('import', 'ok', datetime('now'), ?, ?, ?, ?)`,
    ).run(result.inserted, result.updated, result.skipped, body.filename);

    return { ...result, parsed: rows.length };
  } catch (err) {
    return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
  }
});

// --- Pluggy -----------------------------------------------------------------

app.get('/api/pluggy/status', async () => {
  if (!pluggy.hasCredentials()) {
    return { configured: false, items: [] as unknown[] };
  }

  importItemIdsFromEnv();
  const stored = storedItems();

  // Consulta o status ao vivo de cada conexao guardada. Uma conexao com
  // problema nao pode impedir a listagem das outras.
  const items = await Promise.all(
    stored.map(async (s) => {
      try {
        const live = await pluggy.getItem(s.item_id);
        return {
          id: s.item_id,
          status: live.status,
          // `s.connector` guarda a instituicao real resolvida na sincronizacao;
          // `live.connector.name` seria sempre "MeuPluggy".
          connector: s.connector ?? live.connector?.name ?? null,
          lastUpdatedAt: live.lastUpdatedAt ?? null,
          error: null as string | null,
        };
      } catch (err) {
        return {
          id: s.item_id,
          status: 'ERRO',
          connector: s.connector,
          lastUpdatedAt: s.last_sync_at,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }),
  );

  return { configured: true, items };
});

/**
 * Token para o widget Connect rodar no browser. Vale 30 minutos e so da
 * acesso ao item que ele mesmo criar -- o clientSecret fica no servidor.
 */
app.post('/api/pluggy/connect-token', async (_req, reply) => {
  if (!pluggy.hasCredentials()) {
    return reply.code(400).send({ error: 'Credenciais do Pluggy não configuradas no .env.' });
  }
  try {
    return { accessToken: await pluggy.createConnectToken('gastos-local') };
  } catch (err) {
    return reply.code(502).send({ error: err instanceof Error ? err.message : String(err) });
  }
});

/** O widget devolve o itemId no onSuccess; e aqui que ele fica guardado. */
app.post('/api/pluggy/items', async (req, reply) => {
  const body = z
    .object({ itemId: z.string().min(10), connector: z.string().nullable().optional() })
    .parse(req.body);

  rememberItem(body.itemId, body.connector ?? null);

  try {
    const live = await pluggy.getItem(body.itemId);
    rememberItem(body.itemId, live.connector?.name ?? null, live.status ?? null);
    return { ok: true, connector: live.connector?.name ?? null, status: live.status };
  } catch (err) {
    // O item foi guardado; so nao deu para confirmar o status agora.
    return reply.code(202).send({
      ok: true,
      warning: err instanceof Error ? err.message : String(err),
    });
  }
});

app.delete('/api/pluggy/items/:itemId', async (req) => {
  const { itemId } = z.object({ itemId: z.string() }).parse(req.params);
  forgetItem(itemId);
  return { ok: true };
});

// --- Projecao ---------------------------------------------------------------

app.get('/api/projection', async (req) => {
  const q = z
    .object({
      months: z.coerce.number().min(1).max(24).default(6),
      baseline: z.coerce.number().min(1).max(12).default(3),
      mode: dateMode,
    })
    .parse(req.query);
  const months = project(q.months, q.baseline, q.mode);
  // Guardar aqui e nao num botao: a projecao so vira historico se alguem a
  // registrar no dia em que ela foi feita, e o dia em que ela foi feita e
  // exatamente este. Uma linha por mes de origem -- reabrir a tela nao polui.
  recordProjection(months, q.mode);
  return { months };
});

/**
 * O placar: o que a projecao disse dos meses que ja fecharam, e o que de fato
 * aconteceu. Vem junto o realizado mes a mes, que e o passado do grafico.
 */
app.get('/api/projection/history', async (req) => {
  const q = z.object({ mode: dateMode }).parse(req.query);
  return scoreboard(q.mode);
});

app.post('/api/pluggy/sync', async (req, reply) => {
  const body = z
    .object({ from: z.string().optional(), refresh: z.boolean().default(false) })
    .parse(req.body ?? {});

  if (!pluggy.hasCredentials()) {
    return reply.code(400).send({
      error: 'Credenciais do Pluggy não configuradas. Preencha PLUGGY_CLIENT_ID e PLUGGY_CLIENT_SECRET no .env.',
    });
  }

  try {
    return await syncAll(body);
  } catch (err) {
    return reply.code(502).send({ error: err instanceof Error ? err.message : String(err) });
  }
});

/**
 * Estado do sistema para a barra superior: de quando sao os numeros da tela.
 * Sem isto, dado velho parece dado atual.
 */
app.get('/api/status', async () => {
  const contas = db
    .prepare(`
      SELECT COUNT(*) AS accounts, COUNT(DISTINCT institution) AS institutions
        FROM accounts WHERE archived = 0
    `)
    .get() as { accounts: number; institutions: number };
  const ultimo = db
    .prepare("SELECT MAX(finished_at) AS at FROM sync_log WHERE status = 'ok'")
    .get() as { at: string | null };
  return { ...contas, lastSync: ultimo.at, years: availableYears() };
});

/* --- Trabalho: o que o extrato nao conta ------------------------------- */

/**
 * Quatro campos, todos opcionais, cada um destravando uma conta.
 *
 * O extrato traz o salario LIQUIDO. FGTS e 8% do bruto e o 13o tem desconto
 * sobre o bruto -- sem o bruto informado, o app diz que nao sabe em vez de
 * chutar aliquota.
 */
const LABOR_KEYS = {
  grossSalary: 'labor.grossSalary',
  admission: 'labor.admission',
  vacationMonth: 'labor.vacationMonth',
  /** Mes 1-12 em que o periodo aquisitivo de ferias reinicia. */
  vacationReset: 'labor.vacationReset',
  /** JSON: [{ start, days, advance13 }]. */
  vacations: 'labor.vacations',
  /** Saldo real do FGTS, conferido no app da Caixa. */
  fgtsBalance: 'labor.fgtsBalance',
  sellVacationDays: 'labor.sellVacationDays',
  birthday: 'labor.birthday',
  fgtsAnniversary: 'labor.fgtsAnniversary',
} as const;

/** Chaves que guardam booleano; o resto vai como texto. */
const LABOR_BOOL = new Set(['sellVacationDays', 'fgtsAnniversary']);

function laborSettings(): Record<string, string | null> {
  return Object.fromEntries(
    Object.entries(LABOR_KEYS).map(([campo, chave]) => [campo, getSetting(chave)]),
  );
}

app.get('/api/labor', async () => ({ ...labor(), settings: laborSettings() }));

app.patch('/api/labor', async (req) => {
  const body = z
    .object({
      grossSalary: z.number().positive().nullish(),
      admission: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use o formato AAAA-MM-DD').nullish(),
      vacationMonth: z.string().regex(/^\d{4}-\d{2}$/, 'use o formato AAAA-MM').nullish(),
      vacationReset: z.number().int().min(1).max(12).nullish(),
      /*
       * A lista chega validada e sai como JSON. Guardar em settings e nao numa
       * tabela porque sao tres campos por linha e meia duzia de linhas por
       * ano: uma tabela aqui custaria migracao e nao compraria consulta
       * nenhuma -- nada no app filtra ferias por SQL.
       */
      vacations: z
        .array(
          z.object({
            start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use o formato AAAA-MM-DD'),
            days: z.number().int().min(1).max(30),
            advance13: z.boolean().default(false),
          }),
        )
        .max(30)
        .nullish(),
      fgtsBalance: z.number().nonnegative().nullish(),
      sellVacationDays: z.boolean().nullish(),
      birthday: DATA_ISO.nullish(),
      fgtsAnniversary: z.boolean().nullish(),
    })
    .parse(req.body);

  for (const [campo, chave] of Object.entries(LABOR_KEYS)) {
    const valor = body[campo as keyof typeof LABOR_KEYS];
    if (valor === undefined) continue;
    if (valor === null || valor === '') { db.prepare('DELETE FROM settings WHERE key = ?').run(chave); continue; }
    if (campo === 'vacations') { setSetting(chave, JSON.stringify(valor)); continue; }
    if (LABOR_BOOL.has(campo)) {
      // 'sellVacationDays' guarda os dias vendidos, nao um sim/nao: o dia em
      // que a lei permitir vender outra quantidade, o dado ja cabe.
      setSetting(chave, campo === 'sellVacationDays' ? (valor ? '10' : '0') : valor ? '1' : '0');
      continue;
    }
    setSetting(chave, String(valor));
  }

  return { ...labor(), settings: laborSettings() };
});
app.get('/api/investments', async () => portfolio());

// So a carteira: posicoes, movimentacoes e o retrato do dia. O botao da tela
// Carteira nao precisa reprocessar o extrato de sete contas.
app.post('/api/investments/refresh', async () => refreshInvestments());

/**
 * Saldo atual da caixinha (RDB).
 *
 * O extrato mostra quanto entrou e saiu, nunca quanto sobrou rendendo lá
 * dentro. Só você sabe o saldo de hoje — daí o app reconstrói o resto para
 * trás. GET devolve o valor em uso; POST ancora um novo e refaz a série.
 */
app.get('/api/investments/caixinha', async () => ({ balance: caixinhaCurrent() }));

app.post('/api/investments/caixinha', async (req) => {
  const body = z.object({ balance: z.number().min(0) }).parse(req.body);
  setCaixinhaBalance(body.balance);
  backfillCaixinhaSnapshots();
  recordDailySnapshot();
  return { ok: true, balance: caixinhaCurrent() };
});

app.get('/api/sync-log', async () => {
  return db.prepare('SELECT * FROM sync_log ORDER BY id DESC LIMIT 20').all();
});

/**
 * Pagamento de fatura: o que o app resolve sozinho e o que precisa de você.
 *
 * GET devolve a fila de decisão — despesas para instituição financeira que
 * ainda contam nos totais. POST roda o casamento exato (valor da fatura ×
 * data do vencimento) sob demanda, para não esperar a próxima sincronização.
 */
app.get('/api/internal/bill-suggestions', async () => billPaymentSuggestions());

app.post('/api/internal/bill-payments', async () => {
  const resultado = matchBillPayments();
  return { ok: true, ...resultado };
});

// --- Alertas ----------------------------------------------------------------

/**
 * Os alertas sao sempre sobre AGORA, nao sobre o periodo escolhido na barra.
 *
 * Um alerta de estouro so serve enquanto o mes esta aberto; ler agosto em
 * setembro nao gera acao nenhuma. Por isso a rota nao aceita ano e mes -- so
 * o modo de leitura, que muda em qual mes uma compra de cartao pesa.
 */
app.get('/api/alerts', async (req) => {
  const q = z.object({ mode: dateMode }).parse(req.query);
  return alerts(q.mode);
});

app.post('/api/alerts/dismiss', async (req) => {
  const body = z.object({ id: z.string().min(1), signature: z.string().min(1) }).parse(req.body);
  dismissAlert(body.id, body.signature);
  return { ok: true };
});

app.post('/api/alerts/restore', async () => restoreAlerts());

/**
 * Erro de validacao e culpa do pedido, nao do servidor.
 *
 * Todas as rotas validam com `.parse()`, que lanca. Sem isto, um campo mal
 * preenchido virava 500 com o JSON interno do zod na tela -- a interface
 * mostrava "Erro 500" onde devia dizer qual campo esta errado.
 */
app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
  if (err instanceof z.ZodError) {
    const campo = err.issues[0]?.path.join('.');
    const detalhe = err.issues[0]?.message ?? 'valor inválido';
    return reply.code(400).send({ error: campo ? `${campo}: ${detalhe}` : detalhe });
  }
  app.log.error(err);
  return reply.code(err.statusCode ?? 500).send({ error: err.message || 'Erro interno' });
});

// --- Front ------------------------------------------------------------------

/* --- Versao e atualizacao do app instalado ------------------------------------ */

interface DesktopUpdate {
  status: 'idle' | 'downloading' | 'ready' | 'current' | 'error';
  version: string | null;
  progress: number;
  error: string | null;
}

const ON_CLOSE = ['ask', 'tray', 'quit'] as const;

interface DesktopSettings {
  openAtLogin: boolean;
  startMinimized: boolean;
  onClose: (typeof ON_CLOSE)[number];
}

function desktopShell() {
  return (globalThis as {
    __gastosDesktop?: {
      version?: string;
      update?: DesktopUpdate;
      installUpdate?: () => void;
      settings?: { get(): DesktopSettings; set(patch: Partial<DesktopSettings>): DesktopSettings };
    };
  }).__gastosDesktop;
}

/**
 * O estado da atualizacao automatica, mantido pelo processo do Electron. No
 * modo de desenvolvimento nao ha Electron: desktop false, e nada a mostrar.
 */
app.get('/api/app/update', async () => {
  const d = desktopShell();
  if (!d?.update) return { desktop: false };
  return { desktop: true, current: d.version ?? null, ...d.update };
});

app.post('/api/app/update/install', async (_req, reply) => {
  const d = desktopShell();
  if (d?.update?.status !== 'ready' || !d.installUpdate) {
    return reply.code(409).send({ error: 'Nenhuma atualização pronta para instalar.' });
  }
  // Responde antes de fechar: o app reabre ja na versao nova.
  setTimeout(() => d.installUpdate?.(), 300);
  return { ok: true };
});

/**
 * Opcoes da janela do app instalado: abrir com o Windows (e se ja abre
 * escondido na bandeja) e o que o X faz. Quem guarda e o processo do Electron;
 * no modo de desenvolvimento nao ha janela, e nada a configurar.
 */
app.get('/api/app/settings', async () => {
  const d = desktopShell();
  if (!d?.settings) return { desktop: false };
  return { desktop: true, ...d.settings.get() };
});

app.put('/api/app/settings', async (req, reply) => {
  const d = desktopShell();
  if (!d?.settings) return reply.code(409).send({ error: 'Essas opções só existem no app instalado.' });
  const body = z
    .object({
      openAtLogin: z.boolean().optional(),
      startMinimized: z.boolean().optional(),
      onClose: z.enum(ON_CLOSE).optional(),
    })
    .parse(req.body);
  return { desktop: true, ...d.settings.set(body) };
});

/* --- Perfil e primeiros passos ----------------------------------------------- */

/**
 * O que as boas-vindas perguntam: nome, como voce recebe, em que dias. O
 * regime nao e cosmetico -- decide se 13o, ferias e FGTS entram nas contas.
 */
app.get('/api/profile', async () => profile());

app.put('/api/profile', async (req) => {
  const body = z
    .object({
      name: z.string().trim().max(40).nullish(),
      regime: z.enum(WORK_REGIMES).nullish(),
      payDays: z.array(z.number().int().min(1).max(31)).max(6).nullish(),
      onboardingDone: z.boolean().optional(),
      essentialsReviewed: z.boolean().optional(),
    })
    .parse(req.body);
  return updateProfile(body);
});

app.get('/api/checklist', async () => checklist());

app.post('/api/checklist/dismiss', async () => {
  dismissChecklist();
  return { ok: true };
});

/* --- Credencial do Pluggy ------------------------------------------------- */

/**
 * No app instalado não existe .env: cada pessoa informa a própria credencial,
 * ela é testada contra o Pluggy antes de salvar e fica cifrada no PC. A tela
 * só recebe de volta se está configurada e o começo do id — o segredo nunca
 * volta para o navegador.
 */
app.get('/api/pluggy/credentials', async () => {
  const c = pluggy.credentials();
  return {
    configured: c !== null,
    source: c?.source ?? null,
    clientId: c ? `${c.clientId.slice(0, 8)}…` : null,
  };
});

app.put('/api/pluggy/credentials', async (req, reply) => {
  const body = z
    .object({ clientId: z.string().trim().min(8), clientSecret: z.string().trim().min(8) })
    .parse(req.body);
  if (!(await pluggy.testCredentials(body.clientId, body.clientSecret))) {
    return reply.code(400).send({
      error: 'O Pluggy recusou essa credencial. Confira o Client ID e o Client Secret no dashboard.',
    });
  }
  pluggy.saveCredentials(body.clientId, body.clientSecret);
  return { ok: true };
});

app.delete('/api/pluggy/credentials', async () => {
  pluggy.clearCredentials();
  return { ok: true };
});

/* --- Backup e restauração --------------------------------------------------- */

/**
 * O banco inteiro num arquivo. `VACUUM INTO` gera uma cópia consistente mesmo
 * com o app aberto — copiar o .db direto pegaria o WAL pela metade.
 *
 * É também o caminho para os dados de hoje entrarem no app instalado: backup
 * aqui, restauração lá.
 */
app.get('/api/backup', async (_req, reply) => {
  const tmp = join(tmpdir(), `gastos-backup-${Date.now()}.db`);
  db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
  const arquivo = readFileSync(tmp);
  rmSync(tmp, { force: true });
  const nome = `gastos-backup-${new Date().toISOString().slice(0, 10)}.db`;
  return reply
    .header('Content-Type', 'application/octet-stream')
    .header('Content-Disposition', `attachment; filename="${nome}"`)
    .send(arquivo);
});

/**
 * Restaura um backup. O arquivo é conferido — é SQLite e tem as tabelas do
 * app — e fica ao lado do banco como `.restore`; a troca acontece na próxima
 * abertura, em `db.ts`. No app instalado ele reinicia sozinho; no modo dev,
 * o servidor precisa ser reiniciado à mão.
 */
app.post('/api/backup/restore', async (req, reply) => {
  const { content } = z.object({ content: z.string().min(100) }).parse(req.body);
  const arquivo = Buffer.from(content, 'base64');

  if (arquivo.subarray(0, 16).toString('binary') !== 'SQLite format 3\u0000') {
    return reply.code(400).send({ error: 'Esse arquivo não é um banco SQLite.' });
  }

  const tmp = join(tmpdir(), `gastos-restore-${Date.now()}.db`);
  writeFileSync(tmp, arquivo);
  try {
    const teste = new Database(tmp, { readonly: true, fileMustExist: true });
    const tabelas = (teste.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as {
      name: string;
    }[]).map((t) => t.name);
    teste.close();
    if (!tabelas.includes('transactions') || !tabelas.includes('categories')) {
      return reply.code(400).send({ error: 'Esse arquivo não é um backup do Gastos.' });
    }
  } catch {
    return reply.code(400).send({ error: 'O arquivo está corrompido ou não é um backup do Gastos.' });
  } finally {
    rmSync(tmp, { force: true });
  }

  writeFileSync(`${dbPath}.restore`, arquivo);

  const desktop = (globalThis as { __gastosDesktop?: { relaunch(): void } }).__gastosDesktop;
  if (desktop) setTimeout(() => desktop.relaunch(), 400);
  return { ok: true, restart: desktop ? 'auto' : 'manual' };
});

// No app instalado o front vem de dentro do pacote, não da pasta do projeto.
const distDir = process.env.GASTOS_DIST ? resolve(process.env.GASTOS_DIST) : resolve(here, '../dist');
if (existsSync(distDir)) {
  await app.register(fastifyStatic, { root: distDir });
  app.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith('/api')) return reply.code(404).send({ error: 'Rota não encontrada' });
    return reply.sendFile('index.html');
  });
}

const port = Number(process.env.PORT ?? 3001);
await app.listen({ port, host: '127.0.0.1' });
console.log(`API em http://localhost:${port}`);
if (!existsSync(distDir)) console.log('Front em http://localhost:5173 (vite)');
