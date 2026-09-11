/**
 * O alcance de cada regra: o que ela pega, o que ela rouba, o que rouba dela.
 *
 * A tabela `rules` guarda um contador `hits`, incrementado a cada vez que a
 * regra categoriza alguma coisa. Ele responde mal a pergunta que se faz olhando
 * para a tela: *esta regra serve para alguma coisa?*. `hits` é cumulativo —
 * reaplicar as regras conta tudo de novo, apagar um lançamento não desconta,
 * e uma regra que hoje é ofuscada por outra continua exibindo os acertos de
 * quando ela ainda vencia. Duas regras idênticas ("Loja Exemplo" existe
 * duas vezes no banco) mostram números diferentes por acidente de ordem.
 *
 * Aqui a conta é feita AGORA, contra os lançamentos que existem agora:
 *
 *   casa      a descrição bate com o padrão, e o tipo da regra é o do lançamento
 *   vence     casa E é a primeira regra ligada a casar, na ordem de prioridade
 *   protegido casa, venceria, mas a categoria foi escolhida na mão -- e o que
 *             você escolheu na mão nenhuma regra sobrescreve
 *   ofuscada  casa mas perde para outra regra; a tela diz o nome de quem pega
 *
 * A diferença entre "casa" e "vence" é a razão de a ordem existir. Sem ela,
 * uma regra específica escrita depois de uma genérica parece quebrada — e o
 * conserto (subir uma linha) fica invisível.
 *
 * Lançamentos ignorados (transferência entre contas suas, pagamento de fatura)
 * ficam de fora, como em todo o resto do app: contá-los aqui faria o número
 * desta tela não bater com o da lista de lançamentos.
 */
import { db, type RuleRow, type TxType } from './db.ts';
import { normalize } from './categorize.ts';

export interface RuleReach {
  matches: number;
  wins: number;
  manual: number;
  /** Vence, não é manual, e hoje está em outra categoria: reaplicar mudaria. */
  wouldChange: number;
  /**
   * Casa, mas quem pega antes manda para OUTRA categoria. É o único conflito
   * que muda algum número — perder para uma regra que aponta para a mesma
   * categoria é redundância, não erro.
   */
  lostToOther: number;
  /** Quem mais rouba os lançamentos desta regra. */
  shadowedBy: { id: number; pattern: string; count: number; categoryName: string; differs: boolean } | null;
  /** Padrão de regex inválido: a regra é ignorada pelo motor, em silêncio. */
  invalid: boolean;
}

export interface RuleWithReach extends RuleRow, RuleReach {
  category_name: string;
  category_color: string | null;
  category_icon: string | null;
}

interface TxRow {
  id: number;
  date: string;
  description: string;
  alias: string | null;
  amount: number;
  type: TxType;
  category_id: number | null;
  category_name: string | null;
  category_source: string;
}

function allRules(): (RuleRow & { category_name: string; category_color: string | null; category_icon: string | null })[] {
  return db
    .prepare(`
      SELECT r.*, c.name AS category_name, c.color AS category_color, c.icon AS category_icon
        FROM rules r
        JOIN categories c ON c.id = r.category_id
       ORDER BY r.priority ASC, r.id ASC
    `)
    .all() as never;
}

function allTransactions(): TxRow[] {
  return db
    .prepare(`
      SELECT t.id, t.date, t.description, t.alias, t.amount, t.type,
             t.category_id, c.name AS category_name, t.category_source
        FROM transactions t
        LEFT JOIN categories c ON c.id = t.category_id
       WHERE t.ignored = 0
       ORDER BY t.date DESC
    `)
    .all() as TxRow[];
}

/**
 * O padrão compilado uma vez só.
 *
 * Regra literal casa por substring do texto normalizado (sem acento, em caixa
 * alta) — a mesma normalização que o motor usa, senão a tela mostraria um
 * alcance que a categorização não repete. Regex inválido não derruba nada:
 * vira `null` e a regra aparece marcada na tela, que é melhor do que falhar
 * calada como acontecia até aqui.
 */
function compile(rule: RuleRow): { test: (haystack: string) => boolean; invalid: boolean } {
  if (rule.is_regex) {
    try {
      const re = new RegExp(rule.pattern, 'i');
      return { test: (h) => re.test(h), invalid: false };
    } catch {
      return { test: () => false, invalid: true };
    }
  }
  const needle = normalize(rule.pattern);
  return { test: (h) => h.includes(needle), invalid: false };
}

interface Compiled {
  rule: RuleRow & { category_name: string; category_color: string | null; category_icon: string | null };
  test: (haystack: string) => boolean;
  invalid: boolean;
}

function prepare(): { rules: Compiled[]; txs: (TxRow & { haystack: string })[] } {
  const rules = allRules().map((rule) => ({ rule, ...compile(rule) }));
  const txs = allTransactions().map((t) => ({ ...t, haystack: normalize(t.description) }));
  return { rules, txs };
}

export interface RulesOverview {
  rules: RuleWithReach[];
  totals: {
    /** Lançamentos considerados (fora os ignorados). */
    transactions: number;
    /** Quantos as regras pegam hoje, se rodassem agora. */
    covered: number;
    /** Categoria escolhida na mão: fora do alcance de qualquer regra. */
    manual: number;
    /** Sem categoria e sem regra que os pegue -- o trabalho que sobra. */
    orphans: number;
  };
}

/** Todas as regras, na ordem em que rodam, com o alcance de cada uma. */
export function rulesOverview(): RulesOverview {
  const { rules, txs } = prepare();
  const totals = { transactions: txs.length, covered: 0, manual: 0, orphans: 0 };

  const reach = new Map<number, RuleReach & { ladroes: Map<number, number> }>();
  for (const { rule, invalid } of rules) {
    reach.set(rule.id, {
      matches: 0, wins: 0, manual: 0, wouldChange: 0, lostToOther: 0, shadowedBy: null, invalid,
      ladroes: new Map(),
    });
  }

  for (const t of txs) {
    const manual = t.category_source === 'manual';
    if (manual) totals.manual += 1;

    const casaram: Compiled[] = [];
    for (const c of rules) {
      if (c.rule.type !== t.type) continue;
      if (c.test(t.haystack)) casaram.push(c);
    }
    const vencedora = casaram.find((c) => c.rule.enabled === 1) ?? null;

    if (!manual) {
      if (vencedora) totals.covered += 1;
      else if (t.category_id === null) totals.orphans += 1;
    }
    if (casaram.length === 0) continue;

    for (const c of casaram) {
      const r = reach.get(c.rule.id)!;
      r.matches += 1;
      if (vencedora && c.rule.id === vencedora.rule.id) {
        if (manual) r.manual += 1;
        else {
          r.wins += 1;
          if (t.category_id !== c.rule.category_id) r.wouldChange += 1;
        }
      } else if (vencedora) {
        r.ladroes.set(vencedora.rule.id, (r.ladroes.get(vencedora.rule.id) ?? 0) + 1);
        if (vencedora.rule.category_id !== c.rule.category_id) r.lostToOther += 1;
      }
    }
  }

  const porId = new Map(rules.map((c) => [c.rule.id, c.rule]));

  const comAlcance = rules.map(({ rule }) => {
    const r = reach.get(rule.id)!;
    /*
     * Entre as ladras, a que interessa nomear é a que muda a categoria — ela
     * explica um número diferente na tela. Perder para uma regra que aponta
     * para a mesma categoria é redundância: aparece, mas só depois.
     */
    const candidatas = [...r.ladroes].map(([id, count]) => {
      const ladra = porId.get(id);
      return {
        id,
        count,
        pattern: ladra?.pattern ?? '?',
        categoryName: ladra?.category_name ?? '?',
        differs: ladra?.category_id !== rule.category_id,
      };
    });
    const relevantes = candidatas.some((c) => c.differs)
      ? candidatas.filter((c) => c.differs)
      : candidatas;
    const shadowedBy: RuleReach['shadowedBy'] =
      relevantes.sort((a, b) => b.count - a.count)[0] ?? null;
    return {
      ...rule,
      matches: r.matches,
      wins: r.wins,
      manual: r.manual,
      wouldChange: r.wouldChange,
      lostToOther: r.lostToOther,
      invalid: r.invalid,
      shadowedBy,
    };
  });

  return { rules: comAlcance, totals };
}

export type MatchStatus = 'vence' | 'protegido' | 'ofuscada' | 'nenhuma';

export interface RuleMatch {
  id: number;
  date: string;
  description: string;
  amount: number;
  type: TxType;
  categoryId: number | null;
  categoryName: string | null;
  categorySource: string;
  status: MatchStatus;
  /** Em `ofuscada`: a regra que pega o lançamento antes desta. */
  winner: { id: number; pattern: string; categoryName: string } | null;
  /** Reaplicar mudaria a categoria deste lançamento. */
  changes: boolean;
}

/** Os lançamentos que uma regra pega hoje, e o que acontece com cada um. */
export function ruleMatches(ruleId: number, limit = 300): { total: number; items: RuleMatch[] } {
  const { rules, txs } = prepare();
  const alvo = rules.find((c) => c.rule.id === ruleId);
  if (!alvo) return { total: 0, items: [] };

  const items: RuleMatch[] = [];
  let total = 0;

  for (const t of txs) {
    if (alvo.rule.type !== t.type || !alvo.test(t.haystack)) continue;
    total += 1;
    if (items.length >= limit) continue;

    const vencedora = rules.find(
      (c) => c.rule.enabled === 1 && c.rule.type === t.type && c.test(t.haystack),
    );
    const manual = t.category_source === 'manual';
    const venceu = vencedora?.rule.id === alvo.rule.id;

    const status: MatchStatus = manual
      ? 'protegido'
      : venceu
        ? 'vence'
        : vencedora
          ? 'ofuscada'
          : 'nenhuma';

    items.push({
      id: t.id,
      date: t.date,
      description: t.alias ?? t.description,
      amount: t.amount,
      type: t.type,
      categoryId: t.category_id,
      categoryName: t.category_name,
      categorySource: t.category_source,
      status,
      winner:
        status === 'ofuscada' && vencedora
          ? {
              id: vencedora.rule.id,
              pattern: vencedora.rule.pattern,
              categoryName: vencedora.rule.category_name,
            }
          : null,
      changes: status === 'vence' && t.category_id !== alvo.rule.category_id,
    });
  }

  return { total, items };
}

/**
 * O que um padrão AINDA NÃO SALVO pegaria.
 *
 * Escrever regra às cegas é como escrever SQL sem rodar: "ALIMENT" parece
 * inofensivo até você descobrir que ele casa com "ALIMENTOS PARA CAES". Como
 * regra nova nasce no topo da ordem, ela vence tudo o que casa — menos o que
 * está protegido pela sua escolha manual.
 */
export function previewPattern(
  pattern: string,
  isRegex: boolean,
  type: TxType,
  categoryId: number | null,
  limit = 8,
): {
  matches: number;
  wins: number;
  manual: number;
  changes: number;
  invalid: boolean;
  samples: { id: number; date: string; description: string; amount: number; categoryName: string | null }[];
} {
  const fake = { pattern, is_regex: isRegex ? 1 : 0, type } as RuleRow;
  const { test, invalid } = compile(fake);
  const txs = allTransactions();

  let matches = 0;
  let manual = 0;
  let changes = 0;
  const samples: { id: number; date: string; description: string; amount: number; categoryName: string | null }[] = [];

  if (!invalid && pattern.trim()) {
    for (const t of txs) {
      if (t.type !== type || !test(normalize(t.description))) continue;
      matches += 1;
      if (t.category_source === 'manual') manual += 1;
      else if (categoryId !== null && t.category_id !== categoryId) changes += 1;
      if (samples.length < limit) {
        samples.push({
          id: t.id,
          date: t.date,
          description: t.alias ?? t.description,
          amount: t.amount,
          categoryName: t.category_name,
        });
      }
    }
  }

  return { matches, wins: matches - manual, manual, changes, invalid, samples };
}

/* ------------------------------------------------------------------ *
 * Ordem
 * ------------------------------------------------------------------ */

/**
 * Reescreve as prioridades como 10, 20, 30… na ordem recebida.
 *
 * O banco tem hoje 88 regras espremidas em sete valores de prioridade (5, 10,
 * 15, 20, 25, 30, 40, 45, 50, 60), com dezenas empatadas dentro de cada um --
 * e empate se resolve por `id`, que é a ordem em que você criou, não a que
 * você quer. Renumerar dá a cada regra um lugar próprio e torna "subir uma
 * linha" uma operação que significa alguma coisa.
 */
export function reorderRules(ids: number[]): { rules: number } {
  const existentes = new Set(
    (db.prepare('SELECT id FROM rules').all() as { id: number }[]).map((r) => r.id),
  );
  const ordem = ids.filter((id) => existentes.has(id));

  // Quem não veio na lista vai para o fim, na ordem atual -- assim uma tela
  // desatualizada não apaga a posição de uma regra que ela não conhecia.
  const resto = (
    db.prepare('SELECT id FROM rules ORDER BY priority ASC, id ASC').all() as { id: number }[]
  )
    .map((r) => r.id)
    .filter((id) => !ordem.includes(id));

  const final = [...ordem, ...resto];
  const update = db.prepare('UPDATE rules SET priority = ? WHERE id = ?');
  const run = db.transaction(() => {
    final.forEach((id, i) => update.run((i + 1) * 10, id));
  });
  run();
  return { rules: final.length };
}

/** Renumera mantendo a ordem atual. Usado depois de inserir uma regra. */
export function renumberRules(): void {
  const ids = (
    db.prepare('SELECT id FROM rules ORDER BY priority ASC, id ASC').all() as { id: number }[]
  ).map((r) => r.id);
  reorderRules(ids);
}

/**
 * Cria uma regra no TOPO da ordem.
 *
 * Uma regra que você acabou de escrever é mais específica do que as genéricas
 * que já estavam lá — foi por elas terem errado que você a escreveu. Nascer no
 * meio da fila faria a regra nova não pegar nada e parecer quebrada.
 */
export function insertRuleAtTop(input: {
  pattern: string;
  isRegex: boolean;
  categoryId: number;
  type: TxType;
}): number {
  const info = db
    .prepare('INSERT INTO rules (pattern, is_regex, category_id, type, priority) VALUES (?, ?, ?, ?, ?)')
    .run(input.pattern, input.isRegex ? 1 : 0, input.categoryId, input.type, -1);
  renumberRules();
  return info.lastInsertRowid as number;
}

/**
 * Aplica UMA regra: só onde ela vence e o lançamento não é manual.
 *
 * É o mesmo resultado que reaplicar tudo daria para estes lançamentos, mas
 * limitado ao que a tela acabou de mostrar — dá para conferir uma regra sem
 * mexer nas outras oitenta e sete.
 */
export function applyRule(ruleId: number): { updated: number } {
  const { items } = ruleMatches(ruleId, Number.MAX_SAFE_INTEGER);
  const alvo = db.prepare('SELECT category_id FROM rules WHERE id = ?').get(ruleId) as
    | { category_id: number }
    | undefined;
  if (!alvo) return { updated: 0 };

  const update = db.prepare(
    "UPDATE transactions SET category_id = ?, category_source = 'rule', updated_at = datetime('now') WHERE id = ?",
  );
  const bump = db.prepare('UPDATE rules SET hits = hits + 1 WHERE id = ?');

  let updated = 0;
  const run = db.transaction(() => {
    for (const item of items) {
      if (item.status !== 'vence' || !item.changes) continue;
      update.run(alvo.category_id, item.id);
      updated += 1;
    }
    if (updated > 0) bump.run(ruleId);
  });
  run();

  return { updated };
}
