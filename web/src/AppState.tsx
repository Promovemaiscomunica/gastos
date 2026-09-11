import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode,
} from 'react';
import type { Period } from './components/PeriodPicker.tsx';
import { buildUrl, parseRoute, titleFor, type Drill, type TabId } from './routes.ts';

export type { Drill, TabId } from './routes.ts';

/**
 * Como ler o período.
 *
 *   purchase  quando a compra aconteceu  → "quanto eu gastei em agosto"
 *   accrual   quando o dinheiro sai      → "quanto vou pagar em setembro"
 *
 * Nenhuma é mais certa; são perguntas diferentes. O padrão é `purchase`
 * porque é a pergunta do dia a dia.
 */
export type DateMode = 'purchase' | 'accrual';

interface AppStateValue {
  tab: TabId;
  /** Vai para uma tela. Empilha no histórico: o Voltar desfaz. */
  setTab: (t: TabId) => void;
  /**
   * Troca de tela SEM empilhar — para redirecionar. O primeiro uso manda para
   * as boas-vindas assim; com `setTab`, o Voltar devolveria ao Painel vazio e
   * o redirecionamento empurraria de novo, num vaivém.
   */
  replaceTab: (t: TabId) => void;
  period: Period;
  /** Troca o mês. Substitui a entrada do histórico em vez de empilhar. */
  setPeriod: (p: Period | ((prev: Period) => Period)) => void;
  mode: DateMode;
  setMode: (m: DateMode) => void;
  /** Navega para os lançamentos já filtrados. Empilha, como qualquer tela. */
  openTransactions: (drill?: Drill) => void;
  /** Os filtros de Lançamentos que estão na URL. Lidos na montagem da lista. */
  readDrill: () => Drill | null;
  /** Grava na URL o filtro que você mexeu em Lançamentos, sem empilhar. */
  syncFilters: (drill: Drill | null) => void;
  /**
   * Muda a cada navegação — clique, Voltar, Avançar — e nunca numa troca de
   * mês ou de filtro. É a `key` da tela: navegar remonta, filtrar não.
   */
  navKey: number;
}

const AppStateContext = createContext<AppStateValue | null>(null);

export function useAppState(): AppStateValue {
  const ctx = useContext(AppStateContext);
  if (!ctx) throw new Error('useAppState precisa estar dentro de <AppStateProvider>');
  return ctx;
}

const STORAGE_KEY = 'gastos:view';

/** Só o modo de leitura persiste entre sessões — o período vem da URL. */
function loadMode(): DateMode {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const saved = raw ? (JSON.parse(raw) as Partial<{ mode: DateMode }>) : null;
    return saved?.mode === 'accrual' ? 'accrual' : 'purchase';
  } catch {
    return 'purchase';
  }
}

function hereUrl(): string {
  return window.location.pathname + window.location.search;
}

/** Guarda a rolagem na entrada ATUAL, para o Voltar devolver você ao mesmo ponto. */
function rememberScroll(): void {
  const state = (window.history.state ?? {}) as Record<string, unknown>;
  window.history.replaceState({ ...state, scrollY: window.scrollY }, '');
}

/**
 * Tela, período e modo de leitura vivem aqui, não em cada aba — e a tela e o
 * período vivem na URL, espelhados aqui.
 *
 * A URL é a fonte: na carga, no Voltar e no Avançar é ela que diz onde você
 * está. Daqui para a URL, trocar de tela empilha e trocar de mês ou filtro
 * substitui. Os `ref`s acompanham o estado para os callbacks não lerem um
 * período velho — eles são criados uma vez e vivem a sessão inteira.
 */
export function AppStateProvider({ children }: { children: ReactNode }) {
  const initial = useRef(parseRoute(window.location.pathname, window.location.search)).current;

  const [tab, setTabState] = useState<TabId>(initial.tab);
  const [period, setPeriodState] = useState<Period>(initial.period);
  const [mode, setModeState] = useState<DateMode>(loadMode);
  const [navKey, setNavKey] = useState(0);

  const tabRef = useRef(initial.tab);
  const periodRef = useRef(initial.period);
  const drillRef = useRef<Drill | null>(initial.drill);

  // Carga: a URL vira canônica (/painel → /, caminho desconhecido → /,
  // parâmetro inválido some) e a rolagem passa a ser nossa. Sem o `manual`,
  // o navegador tenta restaurar a posição antes de os dados da tela chegarem.
  useEffect(() => {
    window.history.scrollRestoration = 'manual';
    const canonical = buildUrl(initial.tab, initial.period, initial.drill);
    if (canonical !== hereUrl() || !window.history.state) {
      window.history.replaceState({ scrollY: 0, ...(window.history.state ?? {}) }, '', canonical);
    }
  }, [initial]);

  useEffect(() => {
    document.title = titleFor(tab);
  }, [tab]);

  /** Empilha uma entrada nova. Não faz nada se a URL já é essa. */
  const push = useCallback((url: string): boolean => {
    if (url === hereUrl()) return false;
    rememberScroll();
    window.history.pushState({ scrollY: 0 }, '', url);
    return true;
  }, []);

  /** Substitui a entrada atual, preservando a rolagem guardada nela. */
  const replace = useCallback((url: string) => {
    if (url === hereUrl()) return;
    window.history.replaceState(window.history.state, '', url);
  }, []);

  const arrive = useCallback((next: TabId, drill: Drill | null) => {
    tabRef.current = next;
    drillRef.current = drill;
    setTabState(next);
    setNavKey((k) => k + 1);
    window.scrollTo(0, 0);
  }, []);

  const setTab = useCallback(
    (t: TabId) => {
      // A aba limpa: clicar em "Lançamentos" com a lista filtrada volta para a
      // lista inteira, como qualquer link de menu.
      if (push(buildUrl(t, periodRef.current, null))) arrive(t, null);
    },
    [push, arrive],
  );

  const replaceTab = useCallback(
    (t: TabId) => {
      replace(buildUrl(t, periodRef.current, null));
      arrive(t, null);
    },
    [replace, arrive],
  );

  const setPeriod = useCallback(
    (p: Period | ((prev: Period) => Period)) => {
      const next = typeof p === 'function' ? p(periodRef.current) : p;
      periodRef.current = next;
      setPeriodState(next);
      const drill = tabRef.current === 'transactions' ? drillRef.current : null;
      replace(buildUrl(tabRef.current, next, drill));
    },
    [replace],
  );

  const setMode = useCallback((m: DateMode) => {
    setModeState(m);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ mode: m }));
    } catch {
      // Navegador com armazenamento bloqueado: a preferência só não persiste.
    }
  }, []);

  const openTransactions = useCallback(
    (drill?: Drill) => {
      const { period: destino, ...filtro } = drill ?? {};
      const target = destino ?? periodRef.current;
      const clean = Object.keys(filtro).length > 0 ? (filtro as Drill) : null;
      if (!push(buildUrl('transactions', target, clean))) return;
      periodRef.current = target;
      setPeriodState(target);
      arrive('transactions', clean);
    },
    [push, arrive],
  );

  const readDrill = useCallback(() => drillRef.current, []);

  const syncFilters = useCallback(
    (drill: Drill | null) => {
      if (tabRef.current !== 'transactions') return;
      drillRef.current = drill;
      replace(buildUrl('transactions', periodRef.current, drill));
    },
    [replace],
  );

  // Voltar e Avançar: a URL manda. A tela remonta (navKey) e relê o que
  // precisar dela; a rolagem volta para onde você estava naquela entrada.
  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      const r = parseRoute(window.location.pathname, window.location.search);
      tabRef.current = r.tab;
      periodRef.current = r.period;
      drillRef.current = r.drill;
      setTabState(r.tab);
      setPeriodState(r.period);
      setNavKey((k) => k + 1);

      const y = typeof (e.state as { scrollY?: unknown } | null)?.scrollY === 'number'
        ? ((e.state as { scrollY: number }).scrollY)
        : 0;
      // Duas tentativas: logo depois do render, e de novo quando os dados da
      // tela costumam ter chegado — antes disso a página ainda não tem altura.
      requestAnimationFrame(() => window.scrollTo(0, y));
      window.setTimeout(() => window.scrollTo(0, y), 350);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const value = useMemo(
    () => ({
      tab, setTab, replaceTab, period, setPeriod, mode, setMode,
      openTransactions, readDrill, syncFilters, navKey,
    }),
    [tab, setTab, replaceTab, period, setPeriod, mode, setMode, openTransactions, readDrill, syncFilters, navKey],
  );

  return <AppStateContext.Provider value={value}>{children}</AppStateContext.Provider>;
}

export const MODE_LABEL: Record<DateMode, string> = {
  purchase: 'data da compra',
  accrual: 'competência',
};

/** Versao curta, para quando a barra aperta. Mesmo sentido, menos pixels. */
export const MODE_LABEL_SHORT: Record<DateMode, string> = {
  purchase: 'compra',
  accrual: 'fatura',
};

export const MODE_HELP: Record<DateMode, string> = {
  purchase: 'Agrupado pela data da compra — responde "quanto eu gastei neste mês".',
  accrual: 'Agrupado pela competência — responde "quanto vou pagar neste mês", com a fatura do cartão no vencimento.',
};
