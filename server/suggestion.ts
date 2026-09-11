/**
 * Quanto CABE em cada categoria, dado o que voce ganha.
 *
 * O orcamento existia como uma grade em branco: o app perguntava "quanto voce
 * quer gastar com Mercado?" sem oferecer nenhuma referencia, e uma pergunta
 * dessas so tem resposta boa depois de fazer a conta na mao. Aqui a conta ja
 * vem feita.
 *
 * O metodo tem tres passos, e cada um resolve um problema diferente:
 *
 * 1. A BASE e a renda de que da para depender. Renda fixa entra inteira;
 *    variavel entra pela MEDIANA dos meses fechados, nunca pelo ultimo mes --
 *    senao um novembro de R$ 6.500 vira orcamento de dezembro e a conta quebra
 *    em janeiro. Reembolso fica de fora: nao e renda, e devolucao.
 *
 * 2. A BASE se parte em tres bolsos (50/30/20 por padrao, ajustavel): o que
 *    voce pagaria mesmo sem renda, o resto, e o que sobra guardado. A regra e
 *    velha e generica de proposito -- o valor dela nao esta na precisao, esta
 *    em existir uma referencia antes de voce inventar uma.
 *
 * 3. Dentro do bolso, cada categoria recebe uma fatia PROPORCIONAL ao que ela
 *    costuma consumir. Dividir igualmente entre quinze categorias sugeriria
 *    R$ 300 para Mercado e R$ 300 para Jogos, e uma sugestao dessas se
 *    desqualifica sozinha. A proporcao vem da mediana de seis meses fechados:
 *    o app sugere a mesma distribuicao que voce ja pratica, corrigida no
 *    tamanho para caber na renda.
 *
 * Nada aqui escreve no orcamento. A sugestao e um numero ao lado do campo, e a
 * decisao continua sendo sua -- inclusive a de ignora-la, que as vezes e a
 * certa: um mes de mudanca nao cabe em nenhuma regra.
 */
import { db, getSetting, type TxType } from './db.ts';
import { median } from './plan.ts';

/** Meses fechados que alimentam a mediana da renda. */
const MESES_RENDA = 12;
/** Meses fechados que dao a proporcao entre categorias. */
const MESES_GASTO = 6;

export interface SuggestionBucket {
  /** Fracao da base, 0-1. */
  pct: number;
  /** Quanto a regra reserva para o bolso. */
  amount: number;
  /** Quanto voce gasta hoje nele, pela mediana. */
  current: number;
}

export interface CategorySuggestion {
  categoryId: number;
  /** Quanto a regra sugere para esta categoria neste mes. */
  suggested: number;
  /** A mediana mensal dela nos meses fechados. E o "hoje". */
  typical: number;
  bucket: 'essentials' | 'rest' | 'savings' | 'income';
}

export interface BudgetSuggestion {
  base: {
    /** Mediana da renda marcada como fixa. */
    fixed: number;
    /** Mediana da renda marcada como variavel. */
    variable: number;
    total: number;
    /** Quantos meses fechados entraram na mediana. */
    months: number;
  };
  essentials: SuggestionBucket;
  rest: SuggestionBucket;
  savings: SuggestionBucket;
  categories: CategorySuggestion[];
}

/** Primeiro dia do mes corrente: o corte entre fechado e em aberto. */
function inicioDoMes(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
}

/** Primeiro dia do mes `n` meses antes do corrente. */
function mesesAtras(n: number): string {
  const now = new Date();
  const total = now.getFullYear() * 12 + now.getMonth() - n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}-01`;
}

/** As porcentagens dos tres bolsos. Somam 1; o padrao e a regra 50/30/20. */
function percentuais(): { essentials: number; rest: number; savings: number } {
  const ler = (chave: string, padrao: number) => {
    const v = Number(getSetting(chave) ?? '');
    return Number.isFinite(v) && v > 0 && v < 100 ? v / 100 : padrao;
  };
  const essentials = ler('budget.pctEssentials', 0.5);
  const rest = ler('budget.pctRest', 0.3);
  const savings = ler('budget.pctSavings', 0.2);
  /*
   * Normaliza em vez de recusar. Quem escreve 60/30/20 quis dizer "mais para
   * essenciais", nao "some 110% da minha renda" -- e devolver erro por causa
   * disso trocaria uma sugestao util por um formulario reclamando.
   */
  const soma = essentials + rest + savings;
  if (soma <= 0) return { essentials: 0.5, rest: 0.3, savings: 0.2 };
  return { essentials: essentials / soma, rest: rest / soma, savings: savings / soma };
}

/**
 * A mediana mensal de cada categoria nos ultimos meses fechados.
 *
 * Mediana e nao media porque um mes de viagem nao pode redefinir o normal de
 * Comida. Mes sem lancamento na categoria nao entra como zero: ele nao existe.
 */
function medianaPorCategoria(tipo: TxType, meses: number): Map<number, number> {
  const rows = db
    .prepare(`
      SELECT t.category_id AS id, substr(t.date, 1, 7) AS mes, SUM(t.amount) AS total
        FROM transactions t
        JOIN categories c ON c.id = t.category_id
       WHERE t.ignored = 0 AND t.type = ? AND t.category_id IS NOT NULL
         AND t.date >= ? AND t.date < ?
       GROUP BY t.category_id, mes
    `)
    .all(tipo, mesesAtras(meses), inicioDoMes()) as { id: number; mes: string; total: number }[];

  const porCategoria = new Map<number, number[]>();
  for (const r of rows) {
    const lista = porCategoria.get(r.id) ?? [];
    lista.push(r.total);
    porCategoria.set(r.id, lista);
  }

  const out = new Map<number, number>();
  for (const [id, valores] of porCategoria) out.set(id, median(valores));
  return out;
}

/** Mediana da renda mensal, separada por `income_kind`. */
function baseDeRenda(): BudgetSuggestion['base'] {
  const rows = db
    .prepare(`
      SELECT substr(t.date, 1, 7) AS mes,
             SUM(CASE WHEN COALESCE(c.income_kind, 'variable') = 'fixed' THEN t.amount ELSE 0 END) AS fixa,
             SUM(CASE WHEN COALESCE(c.income_kind, 'variable') = 'variable' THEN t.amount ELSE 0 END) AS variavel
        FROM transactions t
        LEFT JOIN categories c ON c.id = t.category_id
       WHERE t.ignored = 0 AND t.type = 'income'
         AND t.date >= ? AND t.date < ?
       GROUP BY mes
    `)
    .all(mesesAtras(MESES_RENDA), inicioDoMes()) as
    { mes: string; fixa: number; variavel: number }[];

  const fixed = median(rows.map((r) => r.fixa));
  const variable = median(rows.map((r) => r.variavel));
  return { fixed, variable, total: fixed + variable, months: rows.length };
}

/**
 * Reparte `total` entre `ids` na proporcao do que cada um consome hoje.
 *
 * Categoria sem historico recebe zero quando as irmas TEM historico: nao ha
 * base para sugerir numero ali, e chutar seria pior do que dizer "nao sei".
 *
 * Mas quando o bolso inteiro esta zerado, a proporcao nao existe e a resposta
 * certa deixa de ser zero. E o caso da poupanca de quem nunca guardou: o bolso
 * reserva R$ 2.000 e a unica categoria dele receberia R$ 0 -- justo a sugestao
 * que a pessoa mais precisa ver. Sem proporcao, divide igual.
 */
function repartir(
  total: number,
  ids: number[],
  tipico: Map<number, number>,
  bucket: CategorySuggestion['bucket'],
): CategorySuggestion[] {
  const pesos = ids.map((id) => tipico.get(id) ?? 0);
  const soma = pesos.reduce((s, v) => s + v, 0);
  return ids.map((id, i) => ({
    categoryId: id,
    typical: pesos[i] ?? 0,
    suggested: soma > 0 ? (total * (pesos[i] ?? 0)) / soma : total / ids.length,
    bucket,
  }));
}

export function budgetSuggestion(): BudgetSuggestion {
  const base = baseDeRenda();
  const pct = percentuais();

  const categorias = db
    .prepare('SELECT id, type, essential, income_kind FROM categories WHERE archived = 0')
    .all() as { id: number; type: TxType; essential: number; income_kind: string | null }[];

  const gastoTipico = medianaPorCategoria('expense', MESES_GASTO);
  const poupancaTipica = medianaPorCategoria('savings', MESES_GASTO);
  const rendaTipica = medianaPorCategoria('income', MESES_RENDA);

  const essenciais = categorias.filter((c) => c.type === 'expense' && c.essential === 1);
  const resto = categorias.filter((c) => c.type === 'expense' && c.essential !== 1);
  const poupanca = categorias.filter((c) => c.type === 'savings');
  /*
   * Reembolso fica de fora, igual na base. Ele nao e renda -- e dinheiro seu
   * voltando -- e sugerir "orce R$ 2.000 de reembolso" convidaria a contar
   * duas vezes o mesmo dinheiro no plano do mes.
   */
  const receitas = categorias.filter(
    (c) => c.type === 'income' && c.income_kind !== 'reimbursement',
  );

  const somaDe = (lista: { id: number }[], mapa: Map<number, number>) =>
    lista.reduce((s, c) => s + (mapa.get(c.id) ?? 0), 0);

  const alvo = {
    essentials: base.total * pct.essentials,
    rest: base.total * pct.rest,
    savings: base.total * pct.savings,
  };

  return {
    base,
    essentials: {
      pct: pct.essentials, amount: alvo.essentials, current: somaDe(essenciais, gastoTipico),
    },
    rest: { pct: pct.rest, amount: alvo.rest, current: somaDe(resto, gastoTipico) },
    savings: {
      pct: pct.savings, amount: alvo.savings, current: somaDe(poupanca, poupancaTipica),
    },
    categories: [
      ...repartir(alvo.essentials, essenciais.map((c) => c.id), gastoTipico, 'essentials'),
      ...repartir(alvo.rest, resto.map((c) => c.id), gastoTipico, 'rest'),
      ...repartir(alvo.savings, poupanca.map((c) => c.id), poupancaTipica, 'savings'),
      /*
       * Receita nao entra em bolso nenhum: a sugestao dela e a propria mediana
       * observada. Ratear a base entre as categorias de renda seria circular.
       */
      ...receitas.map((c) => ({
        categoryId: c.id,
        typical: rendaTipica.get(c.id) ?? 0,
        suggested: rendaTipica.get(c.id) ?? 0,
        bucket: 'income' as const,
      })),
    ],
  };
}
