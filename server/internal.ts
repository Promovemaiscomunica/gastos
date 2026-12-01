/**
 * Transferência entre contas suas não é receita nem despesa.
 *
 * Com três bancos conectados, o mesmo dinheiro aparece duas vezes: sai como
 * "Pix enviado Fulano de Tal" no Itaú e entra como "Transferência
 * Recebida|FULANO DE TAL SO" no Nubank. Sem tratar isso, receitas e
 * despesas incham na mesma proporção e todo número do app vira ficção.
 *
 * Dois detectores, do mais confiável para o menos:
 *
 *   1. nome do titular  o Pluggy informa o dono da conta. Um Pix cujo texto
 *                       cita o próprio titular é dinheiro trocando de bolso.
 *   2. pareamento       uma saída numa conta e uma entrada de valor idêntico
 *                       em outra, em até 3 dias, ambas com cara de
 *                       transferência. Pega o que o nome não pegou.
 *
 * O campo `ignored` tira essas linhas dos totais mas as mantém visíveis na
 * lista — some do relatório, não do histórico.
 */
import { db, getSetting } from './db.ts';
import { normalize } from './categorize.ts';

/** Movimentos que são só o dinheiro mudando de lugar dentro da sua vida. */
const INTERNAL_KEYWORDS =
  /(PAGAMENTO DE FATURA|PAGAMENTO FATURA|PAGAMENTO RECEBIDO|APLICACAO|RESGATE|TRANSFERENCIA ENTRE CONTAS|SALDO EM CONTA|RENDIMENTO RESGATE)/;

/** Palavras que marcam uma transferência de qualquer natureza. */
const TRANSFER_KEYWORDS = /(PIX|TRANSFERENCIA|TRANSFER|\bTED\b|\bDOC\b)/;

/**
 * Razões sociais de banco. Pagar a fatura do cartão do Itaú pela conta do
 * Nubank aparece como "Pagamento efetuado|ITAU UNIBANCO HOLDING S.A." — é a
 * quitação de uma dívida cujas compras já foram contadas uma a uma, não um
 * gasto novo. Só a razão social conta: uma compra em loja nunca vem assim.
 */
const BANK_ENTITIES =
  /(ITAU UNIBANCO|BANCO ITAU|NU PAGAMENTOS|NU FINANCEIRA|BANCO INTER|BANCO BRADESCO|BANCO SANTANDER|BANCO DO BRASIL|BANCO C6|BANCO ORIGINAL)/;

const PAYMENT_KEYWORDS = /(PAGAMENTO|FATURA|BOLETO)/;

/**
 * Pix no crédito: a Nubank credita a conta para custear um Pix pago no cartão.
 *
 * A linha "Valor adicionado na conta por cartão de crédito | Valor adicionado
 * para PIX no Crédito" não é receita — é dívida que vai aparecer na fatura. O
 * gasto de verdade é a cobrança no cartão (o valor + a taxa da Nubank). Este
 * crédito e o Pix que ele custeia se anulam dentro da conta, então some dos
 * totais como qualquer transferência interna.
 */
const PIX_CREDIT_FUNDING = /ADICIONAD[OA].*PIX NO CREDITO/;

/**
 * As duas primeiras palavras do nome do titular.
 *
 * Extratos truncam o nome ("FULANO DE TAL SO"), então comparar o nome
 * inteiro falha. Nome + sobrenome é específico o bastante para não confundir
 * com um parente de mesmo sobrenome.
 */
export function ownerKey(ownerName: string | null): string | null {
  if (!ownerName) return null;
  const parts = normalize(ownerName).split(' ').filter((p) => p.length > 1);
  if (parts.length < 2) return null;
  return `${parts[0]} ${parts[1]}`;
}

/**
 * O titular do jeito que o Itaú escreve num Pix, que muda com a época:
 * iniciais + último sobrenome ("F B C SOUZA") ou só as iniciais, às vezes
 * colado na data ("PIX RECEBIDO F B C S18/09").
 *
 * Nenhuma das duas formas traz as duas primeiras palavras do nome, então
 * `ownerKey` não pega, e o Pix que você manda para si mesma entrava como
 * cliente pagando. Só para nome com três partes ou mais: com uma inicial e o
 * sobrenome ("F SOUZA"), qualquer parente casaria.
 */
export function ownerAbbreviations(ownerName: string | null): string[] {
  if (!ownerName) return [];
  const parts = normalize(ownerName).split(' ').filter((p) => p.length > 1);
  if (parts.length < 3) return [];
  const initials = parts.map((p) => p[0]);
  return [[...initials.slice(0, -1), parts[parts.length - 1]].join(' '), initials.join(' ')];
}

export function isInternal(description: string, ownerName: string | null): boolean {
  const text = normalize(description);
  if (INTERNAL_KEYWORDS.test(text)) return true;
  if (PIX_CREDIT_FUNDING.test(text)) return true;

  const key = ownerKey(ownerName);
  if (key && TRANSFER_KEYWORDS.test(text) && text.includes(key)) return true;
  if (TRANSFER_KEYWORDS.test(text) && ownerAbbreviations(ownerName).some((a) => text.includes(a))) {
    return true;
  }

  if (PAYMENT_KEYWORDS.test(text) && BANK_ENTITIES.test(text)) return true;

  return false;
}

/**
 * Reavalia a marcação de todas as transações. Roda depois de cada sync,
 * porque o nome do titular pode só ter sido descoberto agora.
 *
 * O que você decidiu na mão fica de fora — nos dois sentidos. Sem isso, esta
 * função é destrutiva: ela desmarca tudo que a heurística não reconhece, e
 * um pagamento de fatura escondido por você voltava aos totais na
 * sincronização seguinte, sem aviso.
 */
export function reclassifyInternal(): { marked: number; unmarked: number } {
  const owner = getSetting('owner_name');

  /*
   * Lancamentos ja marcados como poupanca ficam de fora.
   *
   * "Aplicacao RDB" casa com INTERNAL_KEYWORDS, entao sem esta excecao a
   * primeira sincronizacao depois de classificar a caixinha jogaria tudo de
   * volta para `ignored` -- e a taxa de poupanca voltaria a zero sozinha, sem
   * ninguem entender por que.
   */
  const rows = db
    .prepare(
      "SELECT id, description, ignored FROM transactions WHERE type <> 'savings' AND ignored_source <> 'manual'",
    )
    .all() as { id: number; description: string; ignored: number }[];

  const update = db.prepare('UPDATE transactions SET ignored = ? WHERE id = ?');
  let marked = 0;
  let unmarked = 0;

  const run = db.transaction(() => {
    for (const row of rows) {
      const should = isInternal(row.description, owner) ? 1 : 0;
      if (should === row.ignored) continue;
      update.run(should, row.id);
      if (should) marked += 1;
      else unmarked += 1;
    }
  });
  run();

  return { marked, unmarked };
}

/**
 * Pareia saída e entrada de mesmo valor em contas diferentes.
 *
 * Restrições deliberadamente apertadas para não engolir um gasto real: valor
 * idêntico, contas distintas, até 3 dias de diferença, e as duas descrições
 * precisam parecer transferência. Cada linha é usada no máximo uma vez.
 */
export function matchTransferPairs(windowDays = 3): { pairs: number } {
  const candidates = db
    .prepare(`
      SELECT id, account_id, type, amount, effective_date, description
        FROM transactions
       WHERE ignored = 0 AND account_id IS NOT NULL AND ignored_source <> 'manual'
       ORDER BY effective_date
    `)
    .all() as {
    id: number;
    account_id: number;
    type: string;
    amount: number;
    effective_date: string;
    description: string;
  }[];

  const transferish = candidates.filter((c) => TRANSFER_KEYWORDS.test(normalize(c.description)));
  const expenses = transferish.filter((c) => c.type === 'expense');
  const incomes = transferish.filter((c) => c.type === 'income');

  const usedIncome = new Set<number>();
  const toMark: number[] = [];

  for (const out of expenses) {
    const outTime = Date.parse(out.effective_date);
    const match = incomes.find((inc) => {
      if (usedIncome.has(inc.id)) return false;
      if (inc.account_id === out.account_id) return false;
      if (Math.abs(inc.amount - out.amount) > 0.001) return false;
      const days = Math.abs(Date.parse(inc.effective_date) - outTime) / 86_400_000;
      return days <= windowDays;
    });
    if (!match) continue;
    usedIncome.add(match.id);
    toMark.push(out.id, match.id);
  }

  const update = db.prepare('UPDATE transactions SET ignored = 1 WHERE id = ?');
  const run = db.transaction(() => {
    for (const id of toMark) update.run(id);
  });
  run();

  return { pairs: toMark.length / 2 };
}

/**
 * Tira dos totais a saída de um Pix pago no crédito.
 *
 * `isInternal` já esconde o crédito que a Nubank injeta na conta ("Valor
 * adicionado ... PIX no Crédito"). Falta a outra perna: a "Transferência
 * enviada" que sai da mesma conta, no mesmo instante e pelo mesmo valor. As
 * duas se anulam — quem paga o Pix é a fatura do cartão, com o valor e a taxa.
 * Se a saída continuasse contando, o mesmo real sairia duas vezes: uma na
 * conta, outra no cartão.
 *
 * Ao contrário de `matchTransferPairs`, aqui as duas pernas moram na MESMA
 * conta, então aquele detector nunca as pega. Restrições apertadas contra o
 * falso positivo: mesma conta, valor idêntico ao centavo, até dois dias, e a
 * saída precisa ter cara de transferência. Cada crédito casa com uma saída.
 */
export function matchCreditPixTransfers(windowDays = 2): { marked: number } {
  const fundings = (
    db
      .prepare(`
        SELECT id, account_id AS accountId, amount, effective_date AS date, description
          FROM transactions
         WHERE type = 'income' AND account_id IS NOT NULL
      `)
      .all() as {
      id: number;
      accountId: number;
      amount: number;
      date: string;
      description: string;
    }[]
  ).filter((f) => PIX_CREDIT_FUNDING.test(normalize(f.description)));

  if (fundings.length === 0) return { marked: 0 };

  const outflows = db
    .prepare(`
      SELECT id, account_id AS accountId, amount, effective_date AS date, description
        FROM transactions
       WHERE type = 'expense' AND account_id IS NOT NULL
         AND ignored = 0 AND ignored_source <> 'manual'
       ORDER BY effective_date
    `)
    .all() as {
    id: number;
    accountId: number;
    amount: number;
    date: string;
    description: string;
  }[];

  const transferOut = outflows.filter((o) => TRANSFER_KEYWORDS.test(normalize(o.description)));

  const used = new Set<number>();
  const toMark: number[] = [];

  for (const f of fundings) {
    const fundTime = Date.parse(f.date);
    const hit = transferOut.find((o) => {
      if (used.has(o.id)) return false;
      if (o.accountId !== f.accountId) return false;
      if (Math.abs(o.amount - f.amount) > 0.001) return false;
      return Math.abs(Date.parse(o.date) - fundTime) / 86_400_000 <= windowDays;
    });
    if (!hit) continue;
    used.add(hit.id);
    toMark.push(hit.id);
  }

  const update = db.prepare("UPDATE transactions SET ignored = 1, ignored_source = 'auto' WHERE id = ?");
  const run = db.transaction(() => {
    for (const id of toMark) update.run(id);
  });
  run();

  return { marked: toMark.length };
}

/**
 * Como o cartão registra a fatura que você pagou: "PAGAMENTO DEBITO
 * AUTOMATICO" (Itaú), "PAGAMENTO 012345678" (Sicredi), "Pagamento recebido"
 * (Mercado Pago). Só vale dentro de conta de cartão: numa conta corrente,
 * "PAGAMENTO PIX ..." é dinheiro saindo para alguém.
 */
const CARD_PAYMENT = /^(PAGAMENTO|PAGTO)\b/;

/**
 * Tira dos totais as duas pontas de uma fatura paga com conta do app.
 *
 * Ponta do cartão: o crédito "PAGAMENTO ..." entrava como receita, e era só
 * fatura quitada. Nunca é receita, por isso sai mesmo sem par.
 *
 * Ponta da conta: o débito da fatura ("DEB.CTA.FATURA", "Débito automático
 * Fatura...", Pix para o emissor) contava como despesa por cima das compras
 * do cartão, que já entraram uma a uma. `matchBillPayments` só pega quando o
 * valor fecha com o total calculado da fatura; aqui o par é o próprio crédito
 * no cartão: mesmo valor ao centavo, até `windowDays` de distância, uma vez só.
 *
 * Fatura de cartão que não está no app (o débito não acha crédito nenhum)
 * continua despesa: é o único registro daquele gasto.
 */
export function matchCardPayments(windowDays = 3): { marked: number } {
  const cardSide = (
    db
      .prepare(`
        SELECT t.id, t.amount, t.effective_date AS date, t.description
          FROM transactions t
          JOIN accounts a ON a.id = t.account_id
         WHERE a.kind = 'credit' AND t.type = 'income' AND t.ignored_source <> 'manual'
         ORDER BY t.effective_date
      `)
      .all() as { id: number; amount: number; date: string; description: string }[]
  ).filter((c) => CARD_PAYMENT.test(normalize(c.description)));

  if (cardSide.length === 0) return { marked: 0 };

  const bankSide = db
    .prepare(`
      SELECT t.id, t.amount, t.effective_date AS date
        FROM transactions t
        JOIN accounts a ON a.id = t.account_id
       WHERE a.kind = 'bank' AND t.type = 'expense'
         AND t.ignored = 0 AND t.ignored_source <> 'manual'
       ORDER BY t.effective_date
    `)
    .all() as { id: number; amount: number; date: string }[];

  const used = new Set<number>();
  const toMark: number[] = [];

  for (const card of cardSide) {
    toMark.push(card.id);
    const cardTime = Date.parse(card.date);
    const hit = bankSide.find((b) => {
      if (used.has(b.id)) return false;
      if (Math.abs(b.amount - card.amount) > 0.001) return false;
      return Math.abs(Date.parse(b.date) - cardTime) / 86_400_000 <= windowDays;
    });
    if (!hit) continue;
    used.add(hit.id);
    toMark.push(hit.id);
  }

  const update = db.prepare("UPDATE transactions SET ignored = 1, ignored_source = 'auto' WHERE id = ?");
  const run = db.transaction(() => {
    for (const id of toMark) update.run(id);
  });
  run();

  return { marked: toMark.length };
}

/**
 * Instituicoes financeiras que aparecem como "destinatario" quando voce paga
 * uma fatura. Lista separada de `BANK_ENTITIES` de proposito: aqui entram
 * carteiras e adquirentes que tambem emitem cartao, e que ninguem quer ver
 * dentro do detector automatico de transferencia interna -- comprar algo
 * dentro do app do Mercado Pago tambem cita "MERCADO PAGO".
 *
 * Por isso esta lista so alimenta SUGESTAO. Nada aqui esconde nada sozinho.
 */
const FINANCIAL_ENTITIES = new RegExp(
  `${BANK_ENTITIES.source}|(MERCADO PAGO|PAGSEGURO|PAGBANK|PICPAY|WILL FINANCEIRA|MIDWAY|BANCO PAN|CREFISA|SAMSUNG ITAU|BANCO SAFRA|BANCO BMG|BANCO DIGIO|DIGIO)`,
);

/** Qualquer coisa com cara de movimentacao de dinheiro, nao de compra. */
const MONEY_MOVE = new RegExp(`${TRANSFER_KEYWORDS.source}|${PAYMENT_KEYWORDS.source}`);

/**
 * Esconde pagamentos de fatura que batem *exatamente* com uma fatura sua.
 *
 * O problema: as compras do cartão já entraram uma a uma. Quando a fatura é
 * paga por outra conta, o mesmo dinheiro é contado de novo, e o mês incha sem
 * que nada de errado tenha acontecido. Foi assim que agosto/2026 apareceu com
 * R$ 10 mil quando o gasto real era menor.
 *
 * O detector de transferência interna já pega os casos em que o extrato diz
 * "Pagamento efetuado|ITAU UNIBANCO". Mas ele depende da palavra "pagamento"
 * aparecer junto da razão social, e vários bancos mandam só uma das duas.
 *
 * Aqui o critério é aritmético, não textual: uma despesa em outra conta com o
 * valor exato de uma fatura sua, na janela do vencimento. Coincidir ao centavo
 * com o total de uma fatura é forte demais para ser acaso — a única saída de
 * R$ 312,40 que existe é a fatura de R$ 312,40.
 *
 * Três travas contra o falso positivo:
 *
 *   1. conta diferente   pagar a fatura debitando o próprio cartão não existe
 *   2. cara de dinheiro  Pix, transferência, pagamento, boleto — não compra
 *   3. uso único         cada fatura casa com um pagamento, e vice-versa
 *
 * Marca como `auto`: se um dia o critério mudar, a reavaliação corrige. O que
 * você confirmar na tela vira `manual` e fica imune.
 */
export function matchBillPayments(windowDays = 8): { marked: number } {
  const bills = db
    .prepare(`
      SELECT t.account_id AS accountId, t.effective_date AS due,
             ROUND(SUM(t.amount), 2) AS total
        FROM transactions t
        JOIN accounts a ON a.id = t.account_id
       WHERE a.kind = 'credit' AND t.type = 'expense' AND t.ignored = 0
       GROUP BY t.account_id, t.effective_date
      HAVING total > 0
    `)
    .all() as { accountId: number; due: string; total: number }[];

  if (bills.length === 0) return { marked: 0 };

  const candidates = db
    .prepare(`
      SELECT id, account_id AS accountId, amount, effective_date AS date, description
        FROM transactions
       WHERE type = 'expense' AND ignored = 0 AND ignored_source <> 'manual'
         AND account_id IS NOT NULL
       ORDER BY effective_date
    `)
    .all() as {
    id: number;
    accountId: number;
    amount: number;
    date: string;
    description: string;
  }[];

  const payments = candidates.filter((c) => MONEY_MOVE.test(normalize(c.description)));

  const usedPayment = new Set<number>();
  const toMark: number[] = [];

  for (const bill of bills) {
    const dueTime = Date.parse(bill.due);
    const hit = payments.find((p) => {
      if (usedPayment.has(p.id)) return false;
      if (p.accountId === bill.accountId) return false;
      if (Math.abs(p.amount - bill.total) > 0.02) return false;
      return Math.abs(Date.parse(p.date) - dueTime) / 86_400_000 <= windowDays;
    });
    if (!hit) continue;
    usedPayment.add(hit.id);
    toMark.push(hit.id);
  }

  const update = db.prepare("UPDATE transactions SET ignored = 1, ignored_source = 'auto' WHERE id = ?");
  const run = db.transaction(() => {
    for (const id of toMark) update.run(id);
  });
  run();

  return { marked: toMark.length };
}

export interface BillPaymentSuggestion {
  id: number;
  date: string;
  amount: number;
  description: string;
  accountName: string;
  /** Frase curta explicando por que a linha caiu na fila. */
  reason: string;
}

/**
 * A fila de decisão: despesas para instituição financeira que ainda contam.
 *
 * O que o match exato não resolve sobra aqui. Um caso: R$ 1.500,00 para
 * "ITAU UNIBANCO HOLDING S.A." que não fecha com nenhuma fatura do Itaú — ou
 * é pagamento parcial, ou o cartão não está todo dentro do app. Nenhuma conta
 * prova o que é, e por isso nada acontece sozinho.
 *
 * A pergunta que a tela faz é simples e você é a única pessoa que sabe
 * responder: *esse dinheiro paga uma dívida que já está contada aqui?*
 */
export function billPaymentSuggestions(): BillPaymentSuggestion[] {
  const rows = db
    .prepare(`
      SELECT t.id, t.date AS date, t.amount, t.description,
             COALESCE(NULLIF(TRIM(a.custom_name), ''), a.name, 'Sem conta') AS accountName
        FROM transactions t
        LEFT JOIN accounts a ON a.id = t.account_id
       WHERE t.type = 'expense' AND t.ignored = 0 AND t.ignored_source <> 'manual'
       ORDER BY t.date DESC
    `)
    .all() as Omit<BillPaymentSuggestion, 'reason'>[];

  return rows
    .filter((r) => FINANCIAL_ENTITIES.test(normalize(r.description)))
    .map((r) => ({
      ...r,
      reason: 'Pagamento para instituição financeira que ainda conta como despesa.',
    }));
}

