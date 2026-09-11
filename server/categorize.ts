import { db, type RuleRow, type TxType } from './db.ts';

/** Tira acento, caixa e ruido de pontuacao para casar regra com descricao. */
export function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export interface Installment {
  current: number;
  total: number;
  /** Descricao sem o sufixo "- Parcela 7/10". */
  cleanDescription: string;
}

/**
 * Extrai parcelas do texto. Cobre os formatos que o Nubank e o Itau usam:
 * "Amazon - Parcela 5/10", "Adidas 3 de 12", "Kabum (7/10)", "PARC 02/06".
 */
export function parseInstallment(description: string): Installment | null {
  const patterns: RegExp[] = [
    /\s*[-–]?\s*parcela\s*(\d{1,2})\s*\/\s*(\d{1,2})\s*$/i,
    /\s*[-–]?\s*parc\.?\s*(\d{1,2})\s*\/\s*(\d{1,2})\s*$/i,
    /\s*\((\d{1,2})\s*\/\s*(\d{1,2})\)\s*$/,
    /\s*[-–]?\s*(\d{1,2})\s+de\s+(\d{1,2})\s*$/i,
    /\s*[-–]\s*(\d{1,2})\s*\/\s*(\d{1,2})\s*$/,
  ];

  for (const re of patterns) {
    const m = description.match(re);
    if (!m) continue;
    const current = Number(m[1]);
    const total = Number(m[2]);
    // 2/13 e parcela; 12/25 provavelmente e uma data no fim da descricao.
    if (total < 2 || total > 48 || current < 1 || current > total) continue;
    return { current, total, cleanDescription: description.replace(re, '').trim() };
  }
  return null;
}

/**
 * Remove o sufixo de parcela quando ja sabemos quais sao os numeros.
 *
 * Extratos reais escrevem a parcela de formas que nenhum regex generico cobre
 * com seguranca: "Pg *Loja Exemplo de 1/12", "SAMSUNG *Infra01/24". Quando o
 * banco informa current/total pelos metadados, da para remover exatamente
 * aquele sufixo -- sem risco de confundir com uma data no fim do texto.
 *
 * E indispensavel: se "…1/12" e "…2/12" nao virarem o mesmo texto, cada
 * parcela vira um grupo proprio e o total comprometido explode.
 */
export function stripInstallmentSuffix(description: string, current: number, total: number): string {
  // Montado por concatenacao, nao por template literal: num template `\s`
  // vira apenas "s" e o padrao inteiro deixa de funcionar silenciosamente.
  const source =
    '[\\s(]*[-–]?\\s*(parcela|parc\\.?)?\\s*0?' +
    current +
    '\\s*(\\/|\\s+de\\s+)\\s*0?' +
    total +
    '[\\s)]*$';

  const stripped = description.replace(new RegExp(source, 'i'), '').trim();
  // Sobra de separador quando a descricao era so "Loja - Parcela 3/10".
  return stripped.replace(/[\s\-–|]+$/, '').trim() || description;
}

/**
 * Chave que agrupa as parcelas da mesma compra. Sem ela, "Geladeira 8/12"
 * e so mais um gasto do mes; com ela, da pra ver os 4 meses que ainda vem.
 */
/**
 * O pedaco mais especifico da descricao.
 *
 * O Pluggy trunca o texto em tamanhos diferentes entre paginas, entao a mesma
 * compra chega como "MERCADOLIVRE*SUPERLOJA" e "MERCADOLIVRE*SUPE". Usar a
 * descricao inteira como chave partia o grupo em dois. A palavra mais longa
 * sobrevive ao corte -- e ainda pula prefixos de adquirente ("EC *", "MP *",
 * "PG *"), que sao curtos e nao identificam nada.
 */
export function merchantToken(description: string): string {
  const words = normalize(description).match(/[A-Z0-9]+/g) ?? [];
  let best = '';
  for (const w of words) if (w.length > best.length) best = w;
  return best || normalize(description);
}

/**
 * Agrupa as parcelas de uma mesma compra.
 *
 * A chave e (conta, mes da compra, total de parcelas, comerciante) -- nao a
 * descricao inteira, que varia com o truncamento, nem a data da parcela, que
 * por definicao muda a cada mes.
 */
export function installmentKey(
  description: string,
  total: number,
  accountId: number | null,
  purchaseDate?: string | null,
): string {
  const month = purchaseDate ? purchaseDate.slice(0, 7) : '?';
  return `${accountId ?? 0}:${month}:${total}:${merchantToken(description)}`;
}

/**
 * IOF chega como uma linha separada citando a compra original:
 *   IOF de "Steamgames.Com"
 * Devolve o nome citado para herdar a categoria da compra que o gerou.
 */
export function iofParent(description: string): string | null {
  const m = description.match(/^iof\s+de\s+["“](.+)["”]\s*$/i);
  return m?.[1] ?? null;
}

export interface MatchResult {
  categoryId: number;
  ruleId: number;
}

/**
 * Roda as regras em ordem de prioridade e devolve a primeira que casar.
 * Regra literal casa por substring; regra regex casa pelo padrao.
 */
export function matchRules(description: string, type: TxType, rules: RuleRow[]): MatchResult | null {
  const haystack = normalize(description);

  for (const rule of rules) {
    if (!rule.enabled || rule.type !== type) continue;
    if (rule.is_regex) {
      let re: RegExp;
      try {
        re = new RegExp(rule.pattern, 'i');
      } catch {
        continue; // regra invalida escrita na UI nao derruba a categorizacao
      }
      if (re.test(haystack)) return { categoryId: rule.category_id, ruleId: rule.id };
    } else if (haystack.includes(normalize(rule.pattern))) {
      return { categoryId: rule.category_id, ruleId: rule.id };
    }
  }
  return null;
}

export function loadRules(): RuleRow[] {
  return db
    .prepare('SELECT * FROM rules WHERE enabled = 1 ORDER BY priority ASC, id ASC')
    .all() as RuleRow[];
}

/**
 * Reclassifica transacoes ainda nao ajustadas na mao. Uma categoria escolhida
 * por voce (`category_source = 'manual'`) nunca e sobrescrita por regra.
 */
export function applyRules(opts: { onlyUncategorized?: boolean } = {}): { updated: number } {
  const rules = loadRules();
  if (rules.length === 0) return { updated: 0 };

  const where = opts.onlyUncategorized
    ? "category_id IS NULL AND category_source <> 'manual'"
    : "category_source <> 'manual'";

  const rows = db
    .prepare(`SELECT id, description, type FROM transactions WHERE ${where}`)
    .all() as { id: number; description: string; type: TxType }[];

  const update = db.prepare(
    "UPDATE transactions SET category_id = ?, category_source = 'rule', updated_at = datetime('now') WHERE id = ?",
  );
  const bumpHits = db.prepare('UPDATE rules SET hits = hits + 1 WHERE id = ?');

  let updated = 0;
  const run = db.transaction(() => {
    for (const row of rows) {
      const match = matchRules(row.description, row.type, rules);
      if (!match) continue;
      update.run(match.categoryId, row.id);
      bumpHits.run(match.ruleId);
      updated += 1;
    }
  });
  run();

  return { updated };
}

/** Herda a categoria da compra citada nas linhas de IOF que sobraram sem regra. */
export function resolveIofCategories(): { updated: number } {
  const orphans = db
    .prepare("SELECT id, description, type FROM transactions WHERE category_id IS NULL AND description LIKE 'IOF de %'")
    .all() as { id: number; description: string; type: TxType }[];

  const findParent = db.prepare(
    `SELECT category_id FROM transactions
      WHERE category_id IS NOT NULL AND type = ? AND description LIKE ?
      ORDER BY date DESC LIMIT 1`,
  );
  const update = db.prepare(
    "UPDATE transactions SET category_id = ?, category_source = 'rule', updated_at = datetime('now') WHERE id = ?",
  );

  let updated = 0;
  const run = db.transaction(() => {
    for (const row of orphans) {
      const parentName = iofParent(row.description);
      if (!parentName) continue;
      const parent = findParent.get(row.type, `%${parentName}%`) as { category_id: number } | undefined;
      if (!parent) continue;
      update.run(parent.category_id, row.id);
      updated += 1;
    }
  });
  run();

  return { updated };
}

/**
 * Recalcula a chave e o rotulo de agrupamento das parcelas ja gravadas.
 *
 * Necessario porque a chave depende de como o sufixo de parcela e limpo, e
 * essa limpeza melhorou depois que os dados reais chegaram. Sem isso, cada
 * parcela continuaria sendo um grupo proprio e o total comprometido ficaria
 * multiplicado pelo numero de parcelas ja pagas.
 */
export function repairInstallmentGroups(): { repaired: number; groups: number } {
  const rows = db
    .prepare(`
      SELECT id, account_id, description, purchase_date,
             installment_current, installment_total, installment_key
        FROM transactions
       WHERE installment_current IS NOT NULL AND installment_total IS NOT NULL
    `)
    .all() as {
    id: number;
    account_id: number | null;
    description: string;
    purchase_date: string | null;
    installment_current: number;
    installment_total: number;
    installment_key: string | null;
  }[];

  const update = db.prepare(
    'UPDATE transactions SET installment_key = ?, installment_label = ? WHERE id = ?',
  );

  const keys = new Set<string>();
  let repaired = 0;

  const run = db.transaction(() => {
    for (const row of rows) {
      const parsed = parseInstallment(row.description);
      const label = stripInstallmentSuffix(
        parsed?.cleanDescription ?? row.description,
        row.installment_current,
        row.installment_total,
      );
      const key = installmentKey(label, row.installment_total, row.account_id, row.purchase_date);
      keys.add(key);
      if (key !== row.installment_key) repaired += 1;
      update.run(key, label, row.id);
    }
  });
  run();

  return { repaired, groups: keys.size };
}
