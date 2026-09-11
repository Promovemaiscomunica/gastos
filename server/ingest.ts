/**
 * A camada agnostica de fonte.
 *
 * Tudo que entra no app -- Pluggy, OFX, CSV ou digitado na mao -- vira um
 * `IncomingTransaction` e passa por aqui. E o unico lugar que escreve na
 * tabela `transactions`. Trocar de agregador, ou perder o acesso a um, nao
 * toca em mais nada do sistema.
 */
import { createHash } from 'node:crypto';
import { db, getSetting, type TxType } from './db.ts';
import { addMonths, dueDateForBillMonth, effectiveDateFor, monthKey } from './dates.ts';
import { installmentKey, loadRules, matchRules, parseInstallment, stripInstallmentSuffix } from './categorize.ts';
import { isInternal } from './internal.ts';

export interface IncomingTransaction {
  /** Id estavel na origem (id do Pluggy, FITID do OFX). Ausente => geramos hash. */
  externalId?: string | null;
  accountId: number | null;
  date: string;
  description: string;
  descriptionRaw?: string | null;
  merchant?: string | null;
  /** Positivo = entrou dinheiro, negativo = saiu. A conversao para type acontece aqui. */
  signedAmount: number;
  /** Compra internacional: valor e moeda originais, so quando diferem da conta. */
  originalAmount?: number | null;
  originalCurrency?: string | null;
  source: string;
  /** Parcelas vindas da propria origem, quando ela informa (Pluggy manda). */
  installment?: { current: number; total: number; totalAmount?: number | null } | null;
  /** Dia da compra original. Numa parcelada e o mesmo nas 21 parcelas. */
  purchaseDate?: string | null;
  /** Fatura em que a parcela cai, como o emissor informa ("2027-08"). */
  billMonth?: string | null;
  /** Categoria sugerida pela origem, usada so quando nenhuma regra casa. */
  providerCategory?: string | null;
}

export interface IngestResult {
  inserted: number;
  updated: number;
  skipped: number;
}

function dedupeKeyFor(tx: IncomingTransaction): string {
  if (tx.externalId) return `${tx.source}:${tx.externalId}`;
  // Sem id estavel, a identidade e o conteudo. Data + conta + valor + descricao
  // e o suficiente para nao duplicar quando o mesmo extrato e importado 2x.
  const raw = [tx.accountId ?? 0, tx.date.slice(0, 10), tx.signedAmount.toFixed(2), tx.description]
    .join('|')
    .toLowerCase();
  return `${tx.source}:${createHash('sha1').update(raw).digest('hex').slice(0, 20)}`;
}



interface AccountDates {
  kind: string;
  closing_day: number | null;
  due_day: number | null;
}

/**
 * As tres datas de um lancamento.
 *
 *   date            o mes a que ESTA parcela pertence
 *   effective_date  quando o dinheiro sai (vencimento da fatura)
 *   purchase_date   o dia da compra inteira, igual em todas as parcelas
 *
 * O ponto delicado e que os emissores nao mandam a mesma coisa. O Nubank
 * manda uma transacao por fatura, ja com a data certa da parcela. O Mercado
 * Pago e o Itau mandam o plano inteiro de uma vez, todas as parcelas com a
 * data da compra -- e so o `billForecastDate` distingue uma da outra.
 *
 * Tratar os dois igual foi o que empilhou 21 parcelas num mes so. A regra
 * abaixo nao precisa saber de que banco veio: se a data recebida cai numa
 * fatura diferente da que o emissor declarou, entao ela e a data da compra
 * repetida, e o mes desta parcela e derivado dela.
 */
export function resolveDates(
  row: IncomingTransaction,
  inst: { current: number; total: number } | null,
  account: AccountDates | undefined,
  credit: boolean,
): { date: string; effective_date: string; purchase_date: string | null } {
  let date = row.date.slice(0, 10);
  const purchaseDate = row.purchaseDate?.slice(0, 10) ?? null;
  const billMonth = row.billMonth?.slice(0, 7) ?? null;

  const byClosing = () =>
    credit ? effectiveDateFor(date, account?.closing_day, account?.due_day) : date;

  if (inst && billMonth && credit && account?.due_day) {
    if (monthKey(byClosing()) !== billMonth) {
      // A data recebida nao pertence a fatura declarada: e a data da compra.
      date = addMonths(purchaseDate ?? date, inst.current - 1);
    }
    return {
      date,
      effective_date: dueDateForBillMonth(billMonth, account.due_day),
      purchase_date: purchaseDate ?? addMonths(date, -(inst.current - 1)),
    };
  }

  return {
    date,
    effective_date: byClosing(),
    // Sem o dia exato da compra, o mes dela ainda da para deduzir da parcela.
    purchase_date: purchaseDate ?? (inst ? addMonths(date, -(inst.current - 1)) : null),
  };
}

export function ingest(rows: IncomingTransaction[]): IngestResult {
  const rules = loadRules();
  const ownerName = getSetting('owner_name');
  const categoryByName = new Map<string, number>();
  for (const c of db.prepare('SELECT id, name FROM categories').all() as { id: number; name: string }[]) {
    categoryByName.set(c.name.toLowerCase(), c.id);
  }

  const accounts = new Map<number, { kind: string; closing_day: number | null; due_day: number | null }>();
  for (const a of db
    .prepare('SELECT id, kind, closing_day, due_day FROM accounts')
    .all() as { id: number; kind: string; closing_day: number | null; due_day: number | null }[]) {
    accounts.set(a.id, a);
  }

  const findExisting = db.prepare(
    `SELECT id, amount, description, date, effective_date, purchase_date, type
       FROM transactions WHERE dedupe_key = ?`,
  );

  const insert = db.prepare(`
    INSERT INTO transactions (
      dedupe_key, external_id, account_id, date, effective_date, purchase_date,
      description, description_raw, merchant, amount, type,
      original_amount, original_currency,
      category_id, category_source,
      installment_current, installment_total, installment_key, installment_amount,
      source, ignored
    ) VALUES (
      @dedupe_key, @external_id, @account_id, @date, @effective_date, @purchase_date,
      @description, @description_raw, @merchant, @amount, @type,
      @original_amount, @original_currency,
      @category_id, @category_source,
      @installment_current, @installment_total, @installment_key, @installment_amount,
      @source, @ignored
    )
  `);

  // Um lancamento pendente vira efetivado e o valor muda. So atualizamos o que
  // a origem controla; categoria escolhida na mao fica intocada.
  const update = db.prepare(`
    UPDATE transactions
       SET amount = @amount, description = @description, description_raw = @description_raw,
           date = @date, effective_date = @effective_date, purchase_date = @purchase_date,
           merchant = @merchant, installment_key = @installment_key,
           original_amount = @original_amount, original_currency = @original_currency,
           updated_at = datetime('now')
     WHERE id = @id
  `);

  const bumpHits = db.prepare('UPDATE rules SET hits = hits + 1 WHERE id = ?');

  const result: IngestResult = { inserted: 0, updated: 0, skipped: 0 };

  const run = db.transaction(() => {
    for (const row of rows) {
      const type: TxType = row.signedAmount >= 0 ? 'income' : 'expense';
      const amount = Math.abs(row.signedAmount);

      const account = row.accountId != null ? accounts.get(row.accountId) : undefined;
      const credit = account?.kind === 'credit';

      // Parcelas: a origem tem prioridade; senao lemos do texto ("- Parcela 7/10").
      const parsed = parseInstallment(row.description);
      const inst = row.installment ?? (parsed ? { current: parsed.current, total: parsed.total } : null);

      const { date, effective_date, purchase_date } = resolveDates(row, inst, account, credit);
      // O texto que agrupa as parcelas irmas. Sem limpar o sufixo, "…1/12" e
      // "…2/12" viram grupos diferentes e o comprometido futuro multiplica.
      const cleanDescription = inst
        ? stripInstallmentSuffix(parsed?.cleanDescription ?? row.description, inst.current, inst.total)
        : row.description;

      const dedupe_key = dedupeKeyFor(row);
      const existing = findExisting.get(dedupe_key) as
        | {
            id: number;
            amount: number;
            description: string;
            date: string;
            effective_date: string;
            purchase_date: string | null;
            type: string;
          }
        | undefined;

      /*
       * Poupanca e uma decisao sua, nao um dado do banco.
       *
       * O extrato so sabe que saiu dinheiro; que aquilo era um aporte para a
       * caixinha e voce quem disse. Reescrever `type` e `amount` aqui apagaria
       * essa decisao a cada sincronizacao -- inclusive o sinal, que e o que
       * distingue aplicacao de resgate.
       */
      if (existing?.type === 'savings') {
        result.skipped += 1;
        continue;
      }

      if (existing) {
        if (
          existing.amount === amount &&
          existing.description === row.description &&
          existing.date === date &&
          existing.effective_date === effective_date &&
          existing.purchase_date === purchase_date
        ) {
          result.skipped += 1;
          continue;
        }
        update.run({
          id: existing.id,
          amount,
          description: row.description,
          description_raw: row.descriptionRaw ?? null,
          date,
          effective_date,
          purchase_date,
          merchant: row.merchant ?? null,
          original_amount: row.originalAmount ?? null,
          original_currency: row.originalCurrency ?? null,
          installment_key: inst
            ? installmentKey(cleanDescription, inst.total, row.accountId, purchase_date)
            : null,
        });
        result.updated += 1;
        continue;
      }

      const match = matchRules(row.description, type, rules);
      let category_id: number | null = null;
      let category_source: 'none' | 'rule' | 'provider' = 'none';

      if (match) {
        category_id = match.categoryId;
        category_source = 'rule';
        bumpHits.run(match.ruleId);
      } else if (row.providerCategory) {
        const mapped = categoryByName.get(row.providerCategory.toLowerCase());
        if (mapped) {
          category_id = mapped;
          category_source = 'provider';
        }
      }

      insert.run({
        dedupe_key,
        external_id: row.externalId ?? null,
        account_id: row.accountId,
        date,
        effective_date,
        purchase_date,
        description: row.description,
        description_raw: row.descriptionRaw ?? null,
        merchant: row.merchant ?? null,
        amount,
        type,
        original_amount: row.originalAmount ?? null,
        original_currency: row.originalCurrency ?? null,
        category_id,
        category_source,
        installment_current: inst?.current ?? null,
        installment_total: inst?.total ?? null,
        installment_key: inst
          ? installmentKey(cleanDescription, inst.total, row.accountId, purchase_date)
          : null,
        installment_amount: row.installment?.totalAmount ?? null,
        installment_label: inst ? cleanDescription : null,
        source: row.source,
        ignored: isInternal(row.description, ownerName) ? 1 : 0,
      });
      result.inserted += 1;
    }
  });

  run();
  return result;
}
