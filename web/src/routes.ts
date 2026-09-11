/**
 * As rotas do app.
 *
 * A tela, o período e os filtros de Lançamentos moram na URL. Antes a aba era
 * só um estado em memória: o navegador não tinha histórico dentro do app — o
 * Voltar saía do site — e qualquer recarga caía no Painel.
 *
 * Três decisões:
 *
 *   1. Trocar de TELA empilha no histórico; trocar de MÊS ou de FILTRO
 *      substitui a entrada atual. O Voltar leva para a tela anterior, no mês em
 *      que você a deixou — em vez de desfazer seta de mês por seta de mês.
 *   2. O mês atual não vai na URL. "/" é sempre o Painel de hoje, e um link
 *      guardado não congela a tela num mês antigo. Qualquer outro mês vai.
 *   3. O modo de leitura (compra × competência) não vai. É preferência, não
 *      navegação: o Voltar não deveria trocar a leitura por baixo de você.
 *
 * Tudo aqui é função pura — sem `window` — para dar para testar a ida e a
 * volta entre URL e estado sem navegador.
 */
import type { TxType } from './api.ts';
import type { Period } from './components/PeriodPicker.tsx';

export type TabId =
  | 'dashboard' | 'transactions' | 'budget' | 'projection'
  | 'goals' | 'investments' | 'rules' | 'settings'
  // Fora do menu: as boas-vindas do primeiro uso e a central de ajuda.
  | 'welcome' | 'help';

/** Filtro de Lançamentos — vem de um clique no Painel, de um link ou do Voltar. */
export interface Drill {
  categoryId?: number | null;
  type?: TxType;
  uncategorized?: boolean;
  /** Filtro por conta — usado pelo alerta de fatura. */
  accountId?: number;
  /** Busca por texto — usado pelos alertas de assinatura. */
  search?: string;
  /** Piso de valor — usado pelo alerta de resgate, para achar a linha exata. */
  minAmount?: number;
  /** Mostrar também as transferências internas. */
  includeIgnored?: boolean;
  /**
   * Período de destino. Um alerta sobre um lançamento de agosto precisa levar
   * a tela para agosto — filtrar certo dentro do mês errado não mostra nada.
   * Na URL ele não vive dentro do filtro: vira `mes=` como em qualquer tela.
   */
  period?: Period;
}

/** Os caminhos em português, porque é assim que você lê a barra de endereço. */
export const TAB_PATH: Record<TabId, string> = {
  dashboard: '/',
  transactions: '/lancamentos',
  budget: '/orcamento',
  projection: '/projecao',
  goals: '/metas',
  investments: '/carteira',
  rules: '/regras',
  settings: '/contas',
  welcome: '/boas-vindas',
  help: '/ajuda',
};

const TAB_TITLE: Record<TabId, string> = {
  dashboard: 'Painel',
  transactions: 'Lançamentos',
  budget: 'Orçamento',
  projection: 'Projeção',
  goals: 'Metas',
  investments: 'Carteira',
  rules: 'Regras',
  settings: 'Contas',
  welcome: 'Boas-vindas',
  help: 'Ajuda',
};

/**
 * Título da aba do navegador. É o que aparece quando você segura o botão
 * Voltar — com todas as entradas chamadas "Gastos", o histórico não ajuda.
 */
export function titleFor(tab: TabId): string {
  return tab === 'dashboard' ? 'Gastos' : `${TAB_TITLE[tab]} · Gastos`;
}

const PATH_TAB = new Map<string, TabId>(
  (Object.entries(TAB_PATH) as [TabId, string][]).map(([t, p]) => [p, t]),
);
// Quem digitar /painel não merece uma tela vazia.
PATH_TAB.set('/painel', 'dashboard');

const TIPO_URL: Record<TxType, string> = { expense: 'despesa', income: 'receita', savings: 'poupanca' };
const TIPO_DA_URL = new Map<string, TxType>(
  (Object.entries(TIPO_URL) as [TxType, string][]).map(([t, s]) => [s, t]),
);

export function currentPeriod(now = new Date()): Period {
  return { year: now.getFullYear(), month: now.getMonth() + 1 };
}

function samePeriod(a: Period, b: Period): boolean {
  return a.year === b.year && a.month === b.month;
}

export interface Route {
  tab: TabId;
  period: Period;
  drill: Drill | null;
  /** O caminho existia? Falso para /qualquer-coisa, que cai no Painel. */
  known: boolean;
}

function positiveInt(v: string | null): number | undefined {
  if (!v) return undefined;
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

function parsePeriod(q: URLSearchParams): Period | null {
  const mes = q.get('mes')?.match(/^(\d{4})-(\d{2})$/);
  if (mes) {
    const month = Number(mes[2]);
    if (month >= 1 && month <= 12) return { year: Number(mes[1]), month };
  }
  const ano = q.get('ano');
  if (ano && /^\d{4}$/.test(ano)) return { year: Number(ano), month: null };
  return null;
}

function parseDrill(q: URLSearchParams): Drill | null {
  const d: Drill = {};
  const busca = q.get('busca')?.trim();
  if (busca) d.search = busca;
  const tipo = TIPO_DA_URL.get(q.get('tipo') ?? '');
  if (tipo) d.type = tipo;
  const categoria = positiveInt(q.get('categoria'));
  if (categoria) d.categoryId = categoria;
  const conta = positiveInt(q.get('conta'));
  if (conta) d.accountId = conta;
  const min = Number(q.get('min'));
  if (q.get('min') && Number.isFinite(min) && min > 0) d.minAmount = min;
  if (q.get('sem-categoria') === '1') d.uncategorized = true;
  if (q.get('internas') === '1') d.includeIgnored = true;
  return Object.keys(d).length > 0 ? d : null;
}

/**
 * URL → estado. Caminho desconhecido cai no Painel com `known: false`, para
 * quem chama poder corrigir a barra de endereço em vez de mostrar o Painel
 * debaixo de uma URL que não é dele.
 */
export function parseRoute(pathname: string, search: string, now = new Date()): Route {
  const path = (pathname.replace(/\/+$/, '') || '/').toLowerCase();
  const tab = PATH_TAB.get(path);
  const q = new URLSearchParams(search);
  return {
    tab: tab ?? 'dashboard',
    known: tab !== undefined,
    period: parsePeriod(q) ?? currentPeriod(now),
    drill: tab === 'transactions' ? parseDrill(q) : null,
  };
}

/** Estado → URL. O inverso exato de `parseRoute`, para a ida e volta fechar. */
export function buildUrl(tab: TabId, period: Period, drill: Drill | null, now = new Date()): string {
  const q = new URLSearchParams();
  if (!samePeriod(period, currentPeriod(now))) {
    if (period.month) q.set('mes', `${period.year}-${String(period.month).padStart(2, '0')}`);
    else q.set('ano', String(period.year));
  }
  if (tab === 'transactions' && drill) {
    if (drill.search) q.set('busca', drill.search);
    if (drill.type) q.set('tipo', TIPO_URL[drill.type]);
    if (drill.categoryId) q.set('categoria', String(drill.categoryId));
    if (drill.accountId) q.set('conta', String(drill.accountId));
    if (drill.minAmount) q.set('min', String(drill.minAmount));
    if (drill.uncategorized) q.set('sem-categoria', '1');
    if (drill.includeIgnored) q.set('internas', '1');
  }
  const s = q.toString();
  return TAB_PATH[tab] + (s ? `?${s}` : '');
}
