/**
 * Sincronizacao Pluggy -> banco local.
 *
 * O papel deste arquivo e traduzir o formato do Pluggy para
 * `IncomingTransaction` e entregar para o `ingest`. Nenhuma decisao sobre
 * categoria, deduplicacao ou data efetiva mora aqui.
 */
import { db, setSetting, getSetting, type AccountRow } from './db.ts';
import * as pluggy from './pluggy.ts';
import { ingest, type IncomingTransaction } from './ingest.ts';
import { resolveIofCategories, repairInstallmentGroups } from './categorize.ts';
import { inheritInstallmentGroup } from './queries.ts';
import {
  reclassifyInternal,
  matchTransferPairs,
  matchCardPayments,
  matchCreditPixTransfers,
  matchBillPayments,
} from './internal.ts';
import { recordDailySnapshot, backfillCaixinhaSnapshots } from './snapshots.ts';
import { recordProjection } from './accuracy.ts';
import { project } from './projection.ts';

/**
 * O valor na moeda da conta.
 *
 * Compra internacional vem com `amount` na moeda de origem (US$ 21) e
 * `currencyCode` diferente do da conta; o valor em real que o cartao cobrou
 * esta em `amountInAccountCurrency`. Usar `amount` direto gravaria R$ 20 no
 * lugar dos ~R$ 110 -- e o erro cresce com o dolar. Em compra nacional
 * (`currencyCode` = moeda da conta) nada muda: seguimos com `amount`.
 */
function accountAmount(account: AccountRow, tx: pluggy.PluggyTransaction): number {
  const accountCurrency = account.currency ?? 'BRL';
  if (
    tx.currencyCode &&
    tx.currencyCode !== accountCurrency &&
    typeof tx.amountInAccountCurrency === 'number' &&
    Number.isFinite(tx.amountInAccountCurrency)
  ) {
    return tx.amountInAccountCurrency;
  }
  return tx.amount;
}

/**
 * O sinal do `amount` do Pluggy tem semantica oposta em cartao de credito:
 * numa conta, -100 e dinheiro saindo; num cartao, uma compra de 100 vem
 * positiva porque aumenta a divida da fatura.
 *
 * Se os seus numeros vierem invertidos depois da primeira sync, e aqui que
 * se corrige -- e vale conferir na primeira vez, porque varia por conector.
 */
function signedAmount(account: AccountRow, tx: pluggy.PluggyTransaction): number {
  const value = accountAmount(account, tx);
  if (account.kind === 'credit') {
    return -value; // compra positiva no Pluggy = despesa para nos
  }
  return value;
}

function dayOf(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.getUTCDate();
}

/**
 * Reconhece a instituicao pelo nome que o banco manda.
 *
 * Necessario porque, conectando via Meu Pluggy, `connector.name` e sempre
 * "MeuPluggy" -- o proxy, nao o banco. O nome real esta na conta, e vem
 * baguncado: "Nu Pagamentos S.A. - Instituicao de Pagamento", "itau".
 */
const INSTITUTIONS: [RegExp, string][] = [
  [/nu\s*pagamentos|nubank|\bnu\s*financeira\b/i, 'Nubank'],
  [/mercado\s*pago/i, 'Mercado Pago'],
  [/ita[uú]|unibanco/i, 'Itaú'],
  [/banco\s*inter|\binter\b/i, 'Inter'],
  [/\bc6\b/i, 'C6 Bank'],
  [/banco\s*do\s*brasil|\bbb\b/i, 'Banco do Brasil'],
  [/bradesco/i, 'Bradesco'],
  [/santander/i, 'Santander'],
  [/caixa/i, 'Caixa'],
  [/picpay/i, 'PicPay'],
  [/\bxp\b|xp\s*investimentos/i, 'XP'],
  [/\bbtg\b/i, 'BTG'],
  [/will\s*bank/i, 'Will Bank'],
  [/\bneon\b/i, 'Neon'],
  [/\bsafra\b/i, 'Safra'],
  [/sicoob/i, 'Sicoob'],
  [/sicredi/i, 'Sicredi'],
  [/\bpan\b/i, 'Banco Pan'],
];

function institutionFrom(text: string | null | undefined): string | null {
  if (!text) return null;
  for (const [re, name] of INSTITUTIONS) if (re.test(text)) return name;
  return null;
}

/**
 * A instituicao de um item inteiro.
 *
 * Um item agrupa as contas de um banco so, entao basta uma conta reconhecivel
 * para nomear todas. E o que faz o cartao "croma-platinum" virar Nubank: ele
 * divide o item com a conta "Nu Pagamentos S.A.".
 */
export function resolveInstitution(accounts: pluggy.PluggyAccount[], fallback: string): string {
  for (const a of accounts) {
    const hit = institutionFrom(a.marketingName) ?? institutionFrom(a.name);
    if (hit) return hit;
  }
  return fallback;
}

function titleCase(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}

/** "croma-platinum", "itau": codigo interno, nao nome de produto. */
function isSlug(name: string): boolean {
  return /^[a-z0-9]+([-_][a-z0-9]+)*$/.test(name.trim());
}

/**
 * Nome legivel para a conta. Mantem o nome do banco quando ele ja e
 * descritivo ("Samsung Itau Visa") e monta um quando nao e.
 */
export function accountDisplayName(acc: pluggy.PluggyAccount, institution: string): string {
  const raw = (acc.name ?? '').trim();

  if (acc.type === 'CREDIT') {
    const useRaw =
      raw.length > 0 &&
      !isSlug(raw) &&
      raw.toLowerCase() !== institution.toLowerCase() &&
      /\s/.test(raw); // nome de produto de verdade tem mais de uma palavra
    if (useRaw) return raw;

    const parts = [
      institution,
      acc.creditData?.brand ? titleCase(acc.creditData.brand) : null,
      acc.creditData?.level ? titleCase(acc.creditData.level) : null,
    ].filter(Boolean);
    return parts.join(' ');
  }

  const suffix = acc.subtype === 'SAVINGS_ACCOUNT' ? 'Poupança' : 'Conta';
  return `${institution} ${suffix}`;
}

/** Cria ou atualiza a conta local a partir do que o Pluggy conhece. */
export function upsertAccount(acc: pluggy.PluggyAccount, connectorName: string): AccountRow {
  const kind = acc.type === 'CREDIT' ? 'credit' : 'bank';
  const closing = dayOf(acc.creditData?.balanceCloseDate);
  const due = dayOf(acc.creditData?.balanceDueDate);

  db.prepare(`
    INSERT INTO accounts (external_id, item_id, name, institution, kind, number, balance, currency,
                          closing_day, due_day, source, last_sync_at)
    VALUES (@external_id, @item_id, @name, @institution, @kind, @number, @balance, @currency,
            @closing_day, @due_day, 'pluggy', datetime('now'))
    ON CONFLICT(external_id) DO UPDATE SET
      name = excluded.name,
      institution = excluded.institution,
      balance = excluded.balance,
      -- so preenche dias de fechamento/vencimento se ainda nao houver valor:
      -- um ajuste manual seu vale mais que o palpite do agregador
      closing_day = COALESCE(accounts.closing_day, excluded.closing_day),
      due_day = COALESCE(accounts.due_day, excluded.due_day),
      last_sync_at = datetime('now')
  `).run({
    external_id: acc.id,
    item_id: acc.itemId,
    name: accountDisplayName(acc, connectorName),
    institution: connectorName,
    kind,
    number: acc.number ?? null,
    balance: acc.balance ?? null,
    currency: acc.currencyCode ?? 'BRL',
    closing_day: closing,
    due_day: due,
  });

  return db.prepare('SELECT * FROM accounts WHERE external_id = ?').get(acc.id) as AccountRow;
}

function toIncoming(account: AccountRow, tx: pluggy.PluggyTransaction): IncomingTransaction {
  const meta = tx.creditCardMetadata;
  const hasInstallment = Boolean(meta?.installmentNumber && meta?.totalInstallments);

  const accountCurrency = account.currency ?? 'BRL';
  const foreign = Boolean(tx.currencyCode && tx.currencyCode !== accountCurrency);

  return {
    externalId: tx.id,
    accountId: account.id,
    // A data crua, sem interpretacao: quem decide o que ela significa numa
    // parcelada e o ingest, que conhece o fechamento do cartao. O Nubank manda
    // aqui a data da parcela; o Mercado Pago e o Itau, a da compra.
    date: tx.date.slice(0, 10),
    description: tx.description,
    descriptionRaw: tx.descriptionRaw ?? null,
    merchant: tx.merchant?.name ?? tx.merchant?.businessName ?? null,
    signedAmount: signedAmount(account, tx),
    // Guarda de onde veio o numero quando a compra foi em outra moeda: US$ 21,52.
    originalAmount: foreign ? tx.amount : null,
    originalCurrency: foreign ? tx.currencyCode : null,
    source: 'pluggy',
    purchaseDate: meta?.purchaseDate?.slice(0, 10) ?? null,
    // Em qual fatura o emissor diz que esta parcela cai ("2027-08").
    billMonth: meta?.billForecastDate ?? null,
    installment: hasInstallment
      ? {
          current: meta!.installmentNumber!,
          total: meta!.totalInstallments!,
          totalAmount: meta!.totalAmount ?? null,
        }
      : null,
    providerCategory: tx.category ?? null,
  };
}

export interface SyncSummary {
  items: number;
  accounts: number;
  inserted: number;
  updated: number;
  skipped: number;
  /** Posicoes de investimento gravadas. */
  investments: number;
  errors: string[];
  /**
   * O que o usuario precisa saber e nao e falha -- conexao que nao aceita ser
   * disparada na hora, por exemplo. Separado de `errors` porque um aviso
   * pintado de vermelho ensina a ignorar o vermelho.
   */
  notes: string[];
}

export interface StoredItem {
  item_id: string;
  connector: string | null;
  status: string | null;
  added_at: string;
  last_sync_at: string | null;
}

export function storedItems(): StoredItem[] {
  return db.prepare('SELECT * FROM pluggy_items ORDER BY added_at').all() as StoredItem[];
}

/**
 * Guarda uma conexao. O itemId chega pelo onSuccess do widget Connect;
 * PLUGGY_ITEM_IDS no .env serve como atalho para quem ja tem os ids.
 */
export function rememberItem(itemId: string, connector?: string | null, status?: string | null): void {
  db.prepare(`
    INSERT INTO pluggy_items (item_id, connector, status) VALUES (?, ?, ?)
    ON CONFLICT(item_id) DO UPDATE SET
      connector = COALESCE(excluded.connector, pluggy_items.connector),
      status    = COALESCE(excluded.status, pluggy_items.status)
  `).run(itemId, connector ?? null, status ?? null);
}

export function forgetItem(itemId: string): void {
  db.prepare('DELETE FROM pluggy_items WHERE item_id = ?').run(itemId);
}

/** Ids do .env que ainda nao estao no banco. */
export function importItemIdsFromEnv(): number {
  const raw = process.env.PLUGGY_ITEM_IDS;
  if (!raw) return 0;
  let added = 0;
  for (const id of raw.split(',').map((s) => s.trim()).filter(Boolean)) {
    const exists = db.prepare('SELECT 1 FROM pluggy_items WHERE item_id = ?').get(id);
    if (!exists) {
      rememberItem(id);
      added += 1;
    }
  }
  return added;
}

/**
 * Sincroniza as conexoes guardadas localmente.
 * `from` limita a janela; sem ele, puxa os ultimos 24 meses.
 */
export async function syncAll(opts: { from?: string; refresh?: boolean } = {}): Promise<SyncSummary> {
  const summary: SyncSummary = {
    items: 0, accounts: 0, inserted: 0, updated: 0, skipped: 0, investments: 0,
    errors: [], notes: [],
  };

  const logId = db
    .prepare("INSERT INTO sync_log (source, status) VALUES ('pluggy', 'running')")
    .run().lastInsertRowid as number;

  const from =
    opts.from ??
    new Date(Date.now() - 730 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  try {
    importItemIdsFromEnv();
    const items = storedItems();
    summary.items = items.length;

    if (items.length === 0) {
      summary.errors.push(
        'Nenhuma conexão cadastrada. Use "Conectar banco" em Contas & Sync para criar uma.',
      );
    }

    for (const stored of items) {
      const itemId = stored.item_id;
      try {
        const disparou = opts.refresh ? await pluggy.refreshItem(itemId) : false;

        const item = await pluggy.getItem(itemId);
        const connectorName = item.connector?.name ?? stored.connector ?? 'Desconhecido';

        /*
         * Conexao que coleta no proprio horario: "Sincronizar" le o que ja
         * existe, nao vai ao banco agora. Dizer isso importa -- sem a frase, o
         * usuario clica esperando as compras de hoje e recebe as de ontem sem
         * entender por que.
         */
        if (opts.refresh && !disparou) {
          const quando = item.lastUpdatedAt
            ? new Date(item.lastUpdatedAt).toLocaleString('pt-BR', {
                day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
              })
            : 'data desconhecida';
          summary.notes.push(
            `${connectorName} atualiza no horário dele; li o que foi coletado em ${quando}.`,
          );
        }
        db.prepare(
          "UPDATE pluggy_items SET connector = ?, status = ?, last_sync_at = datetime('now') WHERE item_id = ?",
        ).run(connectorName, item.status ?? null, itemId);

        const accounts = await pluggy.listAccounts(itemId);

        // Via Meu Pluggy o conector e sempre "MeuPluggy"; o banco de verdade
        // sai do conjunto de contas do item.
        // Guarda o nome do titular na primeira vez que aparecer: e o que
        // permite reconhecer Pix entre contas suas como transferencia interna.
        if (!getSetting('owner_name')) {
          const owner = accounts.find((a) => typeof a.owner === 'string' && a.owner.trim().length > 3);
          if (owner?.owner) setSetting('owner_name', owner.owner.trim());
        }

        const institution = resolveInstitution(accounts, connectorName);
        if (institution !== connectorName) {
          db.prepare('UPDATE pluggy_items SET connector = ? WHERE item_id = ?').run(institution, itemId);
        }

        for (const acc of accounts) {
          const local = upsertAccount(acc, institution);
          summary.accounts += 1;

          const txs = await pluggy.listTransactions(acc.id, from);
          const result = ingest(txs.map((t) => toIncoming(local, t)));
          summary.inserted += result.inserted;
          summary.updated += result.updated;
          summary.skipped += result.skipped;
        }

        summary.investments += await syncInvestments(itemId, institution);
      } catch (err) {
        // Um banco fora do ar nao pode impedir a sincronizacao dos outros.
        const name = stored.connector ?? itemId;
        summary.errors.push(`${name}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    resolveIofCategories();
    repairInstallmentGroups();
    // Depois do reparo: a chave do grupo precisa estar certa para a parcela
    // nova achar as irmas de quem herdar o apelido e a categoria.
    inheritInstallmentGroup();
    // O nome do titular pode ter sido descoberto so agora; e o pareamento
    // precisa de todas as contas ja carregadas para achar os dois lados.
    reclassifyInternal();
    matchTransferPairs();
    // Fatura paga com conta do app: o crédito no cartão não é receita e o
    // débito na conta não é gasto novo -- as compras já contaram uma a uma.
    matchCardPayments();
    // Pix pago no crédito: some a saída da conta, porque o gasto real é a
    // cobrança do cartão (valor + taxa), não o Pix que a conta só repassou.
    matchCreditPixTransfers();
    // Depois dos dois: o total de uma fatura so esta correto quando as
    // transferencias internas do proprio cartao ja sairam da conta.
    matchBillPayments();

    // Com as posicoes e os fluxos ja carregados: guarda o retrato de hoje e
    // reconstroi o historico da caixinha para tras.
    recordDailySnapshot();
    backfillCaixinhaSnapshots();

    // E guarda a projecao do dia, nas duas leituras de periodo. A tela tambem
    // grava quando e aberta, mas depender disso deixaria buraco no historico
    // justamente nos meses em que voce nao passou por la -- e um mes sem
    // projecao gravada so pode ser reconstruido depois, nunca previsto.
    for (const modo of ['purchase', 'accrual'] as const) {
      recordProjection(project(12, 3, modo), modo);
    }

    db.prepare(`
      UPDATE sync_log SET finished_at = datetime('now'), status = ?, inserted = ?, updated = ?, skipped = ?, message = ?
       WHERE id = ?
    `).run(
      summary.errors.length ? 'partial' : 'ok',
      summary.inserted,
      summary.updated,
      summary.skipped,
      summary.errors.join(' | ') || null,
      logId,
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    db.prepare(
      "UPDATE sync_log SET finished_at = datetime('now'), status = 'error', message = ? WHERE id = ?",
    ).run(message, logId);
    throw err;
  }

  return summary;
}

/* ------------------------------------------------------------------ *
 * Investimentos
 * ------------------------------------------------------------------ */

/**
 * Guarda as posicoes de investimento do item.
 *
 * Substitui as posicoes daquele item inteiras a cada sync, e nao faz merge:
 * uma posicao vendida some da resposta do Pluggy, e mantê-la no banco daria
 * um patrimonio que nao existe mais. O historico de quanto voce tinha em cada
 * data nao mora aqui -- para isso existe o extrato do proprio investimento.
 */
async function syncInvestments(itemId: string, institution: string): Promise<number> {
  const posicoes = await pluggy.listInvestments(itemId);

  const apagar = db.prepare('DELETE FROM investments WHERE item_id = ?');
  const inserir = db.prepare(`
    INSERT INTO investments (
      id, item_id, institution, name, code, isin, issuer, type, subtype,
      quantity, unit_value, balance, status, quote_date, due_date, updated_at
    ) VALUES (
      @id, @item_id, @institution, @name, @code, @isin, @issuer, @type, @subtype,
      @quantity, @unit_value, @balance, @status, @quote_date, @due_date, datetime('now')
    )
  `);

  const gravar = db.transaction((lista: typeof posicoes) => {
    apagar.run(itemId);
    for (const p of lista) {
      inserir.run({
        id: p.id,
        item_id: itemId,
        institution,
        name: p.name,
        code: p.code ?? null,
        isin: p.isin ?? null,
        issuer: (p as unknown as { issuer?: string | null }).issuer ?? null,
        type: p.type,
        subtype: p.subtype ?? null,
        quantity: p.quantity ?? null,
        unit_value: p.value ?? null,
        balance: p.balance ?? 0,
        status: p.status ?? null,
        quote_date: p.date ? p.date.slice(0, 10) : null,
        due_date: p.dueDate ? p.dueDate.slice(0, 10) : null,
      });
    }
  });

  gravar(posicoes);
  await syncInvestmentMovements(itemId, posicoes);
  return posicoes.length;
}

/**
 * Proventos, compras e vendas de cada posicao.
 *
 * Upsert por id e nunca apaga: a posicao que zera some do Pluggy, mas o que
 * ela pagou e por quanto foi vendida continuam sendo a sua historia. Ticker e
 * emissor vao junto na linha pelo mesmo motivo.
 *
 * Um pedido por posicao, em lotes de cinco -- sequencial demais deixa o sync
 * lento, paralelo demais esbarra no limite da API.
 */
async function syncInvestmentMovements(
  itemId: string,
  posicoes: pluggy.PluggyInvestment[],
): Promise<number> {
  const upsert = db.prepare(`
    INSERT INTO investment_movements (
      id, investment_id, item_id, code, name, issuer, type, subtype,
      kind, date, quantity, unit_value, amount, description, updated_at
    ) VALUES (
      @id, @investment_id, @item_id, @code, @name, @issuer, @type, @subtype,
      @kind, @date, @quantity, @unit_value, @amount, @description, datetime('now')
    )
    ON CONFLICT(id) DO UPDATE SET
      kind = excluded.kind, date = excluded.date, quantity = excluded.quantity,
      unit_value = excluded.unit_value, amount = excluded.amount,
      description = excluded.description, updated_at = datetime('now')
  `);

  let total = 0;
  for (let i = 0; i < posicoes.length; i += 5) {
    const lote = posicoes.slice(i, i + 5);
    const resultados = await Promise.all(
      lote.map((p) => pluggy.listInvestmentTransactions(p.id).catch(() => [])),
    );
    const gravar = db.transaction(() => {
      lote.forEach((p, j) => {
        for (const m of resultados[j]!) {
          upsert.run({
            id: m.id,
            investment_id: p.id,
            item_id: itemId,
            code: p.code ?? null,
            name: p.name ?? null,
            issuer: (p as unknown as { issuer?: string | null }).issuer ?? null,
            type: p.type,
            subtype: p.subtype ?? null,
            kind: m.type,
            date: (m.date ?? '').slice(0, 10),
            quantity: m.quantity ?? null,
            unit_value: m.value ?? null,
            amount: Math.abs(m.amount ?? 0),
            description: m.description ?? null,
          });
          total += 1;
        }
      });
    });
    gravar();
  }
  return total;
}

/**
 * Atualiza so a carteira: posicoes, movimentacoes e o retrato do dia.
 *
 * O botao "Atualizar" da Carteira chamava a sincronizacao inteira -- extrato de
 * sete contas, regras, pareamento de transferencias -- para responder uma
 * pergunta sobre seis papeis. Isto faz so a parte que a tela usa.
 */
export async function refreshInvestments(): Promise<{ positions: number }> {
  let positions = 0;
  for (const stored of storedItems()) {
    const institution = stored.connector ?? 'Desconhecido';
    positions += await syncInvestments(stored.item_id, institution);
  }
  recordDailySnapshot();
  backfillCaixinhaSnapshots();
  return { positions };
}
