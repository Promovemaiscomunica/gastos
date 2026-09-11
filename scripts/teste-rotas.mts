/**
 * Ida e volta entre URL e estado.
 *
 * As rotas são a ponte entre o que o navegador guarda (a URL) e o que a tela
 * mostra. Se `parseRoute(buildUrl(x))` não devolver `x`, o Voltar leva para
 * uma tela diferente da que você deixou — que é exatamente o defeito que elas
 * vieram corrigir.
 */
import { buildUrl, parseRoute, type Drill, type TabId } from '../web/src/routes.ts';
import type { Period } from '../web/src/components/PeriodPicker.tsx';

// Data fixa: "o mês atual" é setembro de 2026, e o teste não muda de mês.
const HOJE = new Date(2026, 8, 10);
const SET26: Period = { year: 2026, month: 9 };

let ok = 0;
let total = 0;
/** JSON com as chaves ordenadas: a ordem em que o objeto foi montado não é parte do valor. */
function estavel(v: unknown): string {
  return JSON.stringify(v, (_k, x) =>
    x && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([p], [q]) => p.localeCompare(q)))
      : x,
  );
}

function igual(nome: string, obtido: unknown, esperado: unknown) {
  total += 1;
  const a = estavel(obtido);
  const b = estavel(esperado);
  if (a === b) ok += 1;
  console.log(`${a === b ? 'ok  ' : 'ERRO'} ${nome}${a === b ? '' : `\n       obtido   ${a}\n       esperado ${b}`}`);
}

const r = (url: string) => {
  const [path, qs = ''] = url.split('?');
  return parseRoute(path!, qs ? `?${qs}` : '', HOJE);
};

// --- Da URL para o estado --------------------------------------------------
igual('/ é o Painel do mês atual', r('/'), { tab: 'dashboard', known: true, period: SET26, drill: null });
igual('/painel também', r('/painel').tab, 'dashboard');
igual('barra no fim não importa', r('/carteira/').tab, 'investments');
igual('maiúscula não importa', r('/CARTEIRA').tab, 'investments');
igual('caminho desconhecido cai no Painel, marcado', [r('/xyz').tab, r('/xyz').known], ['dashboard', false]);
igual('mês na URL', r('/metas?mes=2026-08').period, { year: 2026, month: 8 });
igual('ano inteiro', r('/orcamento?ano=2025').period, { year: 2025, month: null });
igual('mês inválido volta ao atual', r('/metas?mes=2026-13').period, SET26);
igual(
  'filtros de Lançamentos',
  r('/lancamentos?mes=2026-08&busca=unimed&tipo=despesa&categoria=5&conta=2&min=100&sem-categoria=1&internas=1').drill,
  { search: 'unimed', type: 'expense', categoryId: 5, accountId: 2, minAmount: 100, uncategorized: true, includeIgnored: true },
);
igual('filtro inválido é ignorado', r('/lancamentos?tipo=xyz&categoria=abc&min=-3').drill, null);
igual('filtro fora de Lançamentos não vale', r('/carteira?busca=x').drill, null);

// --- Do estado para a URL -------------------------------------------------
igual('mês atual não vai na URL', buildUrl('investments', SET26, null, HOJE), '/carteira');
igual('outro mês vai', buildUrl('goals', { year: 2026, month: 8 }, null, HOJE), '/metas?mes=2026-08');
igual('ano inteiro vai como ano', buildUrl('budget', { year: 2026, month: null }, null, HOJE), '/orcamento?ano=2026');
igual('categoria nula não vira filtro', buildUrl('transactions', SET26, { categoryId: null, type: 'expense' }, HOJE), '/lancamentos?tipo=despesa');
igual('filtro só em Lançamentos', buildUrl('rules', SET26, { search: 'x' }, HOJE), '/regras');

// --- Ida e volta ------------------------------------------------------------
const casos: { tab: TabId; period: Period; drill: Drill | null }[] = [
  { tab: 'dashboard', period: SET26, drill: null },
  { tab: 'dashboard', period: { year: 2025, month: 12 }, drill: null },
  { tab: 'projection', period: { year: 2027, month: null }, drill: null },
  { tab: 'transactions', period: { year: 2026, month: 7 }, drill: { search: 'Loja *Exemplo & cia', type: 'savings' } },
  { tab: 'transactions', period: SET26, drill: { categoryId: 230, type: 'income', minAmount: 2037 } },
  { tab: 'transactions', period: SET26, drill: { uncategorized: true } },
];
for (const c of casos) {
  const url = buildUrl(c.tab, c.period, c.drill, HOJE);
  const volta = r(url);
  igual(`ida e volta ${url}`, { tab: volta.tab, period: volta.period, drill: volta.drill }, c);
}

console.log(`\n${ok}/${total} passaram`);
if (ok !== total) process.exit(1);
