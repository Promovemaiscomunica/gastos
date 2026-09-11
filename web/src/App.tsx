import { useEffect, useState } from 'react';
import { Bell, CircleHelp, Download, Keyboard, Moon, RefreshCw, Search, Sun, User, X } from 'lucide-react';
import Dashboard from './pages/Dashboard.tsx';
import Transactions from './pages/Transactions.tsx';
import Budget from './pages/Budget.tsx';
import Projection from './pages/Projection.tsx';
import Goals from './pages/Goals.tsx';
import Investments from './pages/Investments.tsx';
import Rules from './pages/Rules.tsx';
import Settings from './pages/Settings.tsx';
import Help from './pages/Help.tsx';
import Onboarding from './pages/Onboarding.tsx';
import { IconButton, Spinner, ToastProvider, useTheme, useToast } from './components/ui.tsx';
import TopBar from './components/TopBar.tsx';
import { AppStateProvider, useAppState, type TabId } from './AppState.tsx';
import { api, type Profile } from './api.ts';
import { useShortcuts } from './hooks/useShortcuts.ts';

/*
 * Os rótulos ficaram curtos de propósito. Na barra de 46px, "Dashboard" e
 * "Contas & Sync" empurravam o período e o estado do sistema para fora em
 * telas normais — e ícone junto do texto, nessa altura, vira ruído.
 */
const TABS = [
  { id: 'dashboard', label: 'Painel' },
  { id: 'transactions', label: 'Lançamentos' },
  { id: 'budget', label: 'Orçamento' },  // absorveu "Categorias": a categoria é a linha do orçamento
  { id: 'projection', label: 'Projeção' },
  { id: 'goals', label: 'Metas' },
  { id: 'investments', label: 'Carteira' },
  { id: 'rules', label: 'Regras' },
  { id: 'settings', label: 'Contas' },
] as const;

const SHORTCUTS_HELP: [string, string][] = [
  ['1 … 9', 'Ir para a aba correspondente'],
  ['m', 'Trocar entre data da compra e competência'],
  ['← →', 'Período anterior / seguinte'],
  ['/', 'Focar a busca (em Lançamentos)'],
  ['u', 'Filtrar só os sem categoria'],
  ['a', 'Selecionar tudo na página'],
  ['Esc', 'Limpar seleção ou fechar'],
  ['d', 'Alternar tema claro / escuro'],
  ['?', 'Mostrar esta ajuda'],
];

export default function App() {
  return (
    <AppStateProvider>
      <ToastProvider>
        <Shell />
      </ToastProvider>
    </AppStateProvider>
  );
}

function Shell() {
  const { tab, setTab, replaceTab, period, setPeriod, mode, setMode, openTransactions, navKey } = useAppState();
  const [helpOpen, setHelpOpen] = useState(false);
  const { dark, toggle } = useTheme();
  const [perfil, setPerfil] = useState<Profile | null>(null);
  const [conferido, setConferido] = useState(false);

  // A cada navegação relê o perfil — o nome do avatar pode ter mudado em
  // Contas. E quem ainda não passou pelas boas-vindas vai para lá, sem
  // empilhar: o Voltar não pode devolver a um Painel vazio que redireciona
  // de novo. A Ajuda fica de fora, para dar para lê-la no meio do caminho.
  useEffect(() => {
    let alive = true;
    api
      .profile()
      .then((p) => {
        if (!alive) return;
        setPerfil(p);
        if (!p.onboardingDone && tab !== 'welcome' && tab !== 'help') replaceTab('welcome');
      })
      .catch(() => {})
      .finally(() => alive && setConferido(true));
    return () => {
      alive = false;
    };
  }, [navKey, tab, replaceTab]);

  useShortcuts([
    ...TABS.map((t, i) => ({
      key: String(i + 1),
      description: `Ir para ${t.label}`,
      run: () => setTab(t.id),
    })),
    { key: 'd', description: 'Alternar tema', run: toggle },
    {
      key: 'm',
      description: 'Trocar leitura do período',
      run: () => setMode(mode === 'purchase' ? 'accrual' : 'purchase'),
    },
    { key: '?', description: 'Ajuda de atalhos', run: () => setHelpOpen(true) },
    {
      key: 'escape',
      description: 'Fechar',
      run: () => setHelpOpen(false),
      allowInInput: true,
    },
  ]);

  // Antes de saber se é o primeiro uso, nada: o Painel vazio piscaria antes
  // de dar lugar às boas-vindas.
  if (!conferido) {
    return (
      <div className="grid min-h-dvh place-items-center">
        <Spinner />
      </div>
    );
  }

  // O primeiro uso ocupa a tela toda: menu, período e sincronizar ainda não
  // significam nada para quem não tem dado nenhum.
  if (tab === 'welcome') return <Onboarding key={navKey} />;

  return (
    <div className="min-h-dvh">
      <a
        href="#conteudo"
        className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:bg-surface focus:px-3 focus:py-2 focus:text-sm"
      >
        Pular para o conteúdo
      </a>

      <TopBar
        tabs={TABS}
        active={tab}
        onTab={(id) => setTab(id as TabId)}
        period={period}
        onPeriod={setPeriod}
        right={
          <>
            <UpdateButton />
            <SearchButton onClick={() => openTransactions()} />
            <SyncButton />
            <span aria-hidden className="mx-0.5 hidden h-5 w-px bg-white/15 sm:block" />
            <NotificationsBell mode={mode} onOpen={() => setTab('dashboard')} />
            <Avatar name={perfil?.name ?? null} onOpen={() => setTab('settings')} />
          </>
        }
        subRight={
          <>
            <HeadButton
              onClick={() => setTab('help')}
              label="Ajuda e guias"
              icon={<CircleHelp className="size-4" aria-hidden />}
              variant="sub"
            />
            {/* Atalho de teclado só faz sentido onde há teclado. */}
            <HeadButton
              onClick={() => setHelpOpen(true)}
              label="Atalhos de teclado (?)"
              icon={<Keyboard className="size-4" aria-hidden />}
              variant="sub"
              className="hidden sm:inline-flex"
            />
            <HeadButton
              onClick={toggle}
              label={dark ? 'Tema claro (d)' : 'Tema escuro (d)'}
              icon={dark ? <Sun className="size-4" aria-hidden /> : <Moon className="size-4" aria-hidden />}
              variant="sub"
            />
          </>
        }
      />

      {/* Todas as telas usam a mesma medida: sangram até a borda e têm o
          mesmo respiro lateral da barra. Num monitor 21:9, um Painel de ponta
          a ponta ao lado de páginas centralizadas em 92rem fazia parecer que
          eram dois aplicativos diferentes. */}
      <main id="conteudo" className="mx-auto flex w-full max-w-[var(--app-max)] flex-col bg-surface" style={{ minHeight: 'calc(100dvh - var(--head-h))' }}>
        {/* A key muda a cada navegação (clique, Voltar, Avançar), e só nela: a
            tela remonta e relê a URL. Trocar de mês ou de filtro não remonta. */}
        {tab === 'dashboard' ? (
          <Dashboard key={navKey} />
        ) : (
          <div key={navKey} className="w-full px-4 py-5 sm:px-6">
            {tab === 'transactions' && <Transactions />}
            {tab === 'budget' && <Budget />}
            {tab === 'projection' && <Projection />}
            {tab === 'goals' && <Goals />}
            {tab === 'investments' && <Investments />}
            {tab === 'rules' && <Rules />}
            {tab === 'settings' && <Settings />}
            {tab === 'help' && <Help />}
          </div>
        )}
      </main>

      {helpOpen && <ShortcutsDialog onClose={() => setHelpOpen(false)} />}
    </div>
  );
}

function HeadButton({
  onClick,
  label,
  icon,
  variant = 'head',
  className = 'inline-flex',
}: {
  onClick: () => void;
  label: string;
  icon: React.ReactNode;
  variant?: 'head' | 'sub';
  className?: string;
}) {
  const tone =
    variant === 'sub'
      ? 'text-ink-3 hover:bg-surface-2 hover:text-ink'
      : 'text-white/45 hover:bg-white/10 hover:text-white';
  return (
    <button
      onClick={onClick}
      aria-label={label}
      title={label}
      className={`${className} size-7 cursor-pointer items-center justify-center rounded-[var(--radius-control)] transition-colors duration-100 ${tone}`}
    >
      {icon}
    </button>
  );
}

/**
 * A busca da barra. Em telas largas é uma caixa com o atalho "/" à mostra; nas
 * estreitas, só a lupa. Levar para Lançamentos, onde o "/" foca o campo real,
 * é mais honesto do que fingir um campo aqui que não busca nada.
 */
function SearchButton({ onClick }: { onClick: () => void }) {
  return (
    <>
      <button
        onClick={onClick}
        title="Buscar lançamento (/)"
        className="hidden h-[26px] min-w-[180px] cursor-pointer items-center gap-2 rounded-[var(--radius-control)] border border-white/15 bg-black/20 px-2.5 text-[12.5px] text-white/45 transition-colors duration-100 hover:border-white/25 hover:text-white/70 2xl:flex"
      >
        <Search className="size-3.5" aria-hidden />
        <span>Buscar lançamento</span>
        <span className="ml-auto rounded-[3px] border border-white/15 px-1 font-mono text-[10px]">/</span>
      </button>
      <HeadButton
        onClick={onClick}
        label="Buscar lançamento (/)"
        icon={<Search className="size-4" aria-hidden />}
        className="inline-flex 2xl:hidden"
      />
    </>
  );
}

/**
 * Versão nova pronta. Só aparece no app instalado, depois que a atualização foi
 * baixada e conferida: um clique reinicia nela. Ignorar também vale — ela
 * instala sozinha quando você fechar o app.
 */
function UpdateButton() {
  const toast = useToast();
  const [versao, setVersao] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const olhar = () =>
      api
        .appUpdate()
        .then((u) => alive && setVersao(u.desktop && u.status === 'ready' ? (u.version ?? '') : null))
        .catch(() => {});
    olhar();
    const id = window.setInterval(olhar, 10 * 60 * 1000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, []);

  if (versao === null) return null;

  return (
    <button
      onClick={async () => {
        try {
          await api.installAppUpdate();
          toast.push('Reiniciando na versão nova…', 'success');
        } catch (e) {
          toast.push(e instanceof Error ? e.message : 'Falha ao atualizar', 'error');
        }
      }}
      title="A versão nova já foi baixada. Reinicia o app nela — ou ela instala sozinha quando você fechar."
      className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-[var(--radius-control)] border border-income/50 px-2.5 text-[12.5px] font-medium text-income transition-colors duration-100 hover:bg-income/10"
    >
      <Download className="size-4" aria-hidden />
      <span className="hidden md:inline">Atualizar{versao ? ` para ${versao}` : ''}</span>
    </button>
  );
}

/**
 * Sincronizar: dispara o pull das contas conectadas e conta o resultado num
 * toast. Enquanto roda, vira um spinner e trava — sincronizar duas vezes ao
 * mesmo tempo duplica trabalho e assusta.
 */
function SyncButton() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  const run = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await api.pluggySync(true);
      const resultado = `${r.inserted} novo(s), ${r.updated} atualizado(s) em ${r.accounts} conta(s)`;
      if (r.errors.length > 0) {
        toast.push(`Sincronizado com ressalvas: ${r.errors[0]}`, 'error');
      } else if (r.notes.length > 0) {
        // Deu certo: o aviso explica de quando é o dado, não pede ação.
        toast.push(`Sincronizado · ${resultado}. ${r.notes[0]}`, 'success');
      } else {
        toast.push(`Sincronizado · ${resultado}.`, 'success');
      }
    } catch (e) {
      toast.push(e instanceof Error ? e.message : 'Falha ao sincronizar', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      onClick={run}
      disabled={busy}
      title="Sincronizar contas conectadas"
      className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-[var(--radius-control)] bg-accent px-2.5 text-[12.5px] font-semibold text-accent-ink transition-[filter] duration-100 hover:brightness-105 disabled:cursor-progress disabled:opacity-70"
    >
      {busy ? <Spinner className="size-4" /> : <RefreshCw className="size-4" aria-hidden />}
      <span className="hidden lg:inline">Sincronizar</span>
    </button>
  );
}

/**
 * Sino de alertas: o número de coisas que ainda dá para mudar (perigo + a
 * caminho). Clicar leva ao Painel, onde a lista mora. Some sozinho quando não
 * há nada — badge zerado é ruído.
 */
function NotificationsBell({ mode, onOpen }: { mode: string; onOpen: () => void }) {
  const [count, setCount] = useState(0);

  useEffect(() => {
    let alive = true;
    api
      .alerts(mode)
      .then((f) => alive && setCount(f.counts.danger + f.counts.warn))
      .catch(() => alive && setCount(0));
    return () => {
      alive = false;
    };
  }, [mode]);

  return (
    <button
      onClick={onOpen}
      aria-label={count > 0 ? `${count} alerta(s) — abrir Painel` : 'Alertas'}
      title={count > 0 ? `${count} alerta(s)` : 'Sem alertas'}
      className="relative inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-control)] text-white/45 transition-colors duration-100 hover:bg-white/10 hover:text-white"
    >
      <Bell className="size-4" aria-hidden />
      {count > 0 && (
        <span className="absolute -right-1 -top-1 grid min-w-[15px] place-items-center rounded-full border-[1.5px] border-head bg-expense px-[3px] text-[9.5px] font-bold leading-[13px] text-white">
          {count > 9 ? '9+' : count}
        </span>
      )}
    </button>
  );
}

/** Você. A inicial vem do nome do perfil — sem nome, um ícone. Leva ao perfil, em Contas. */
function Avatar({ name, onOpen }: { name: string | null; onOpen: () => void }) {
  const inicial = name?.trim().charAt(0).toUpperCase();
  return (
    <button
      onClick={onOpen}
      aria-label="Seu perfil"
      title={name ? `${name} — seu perfil` : 'Seu perfil'}
      className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-full bg-gradient-to-br from-accent to-income text-[12px] font-bold text-accent-ink"
    >
      {inicial || <User className="size-4" aria-hidden />}
    </button>
  );
}

function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Atalhos de teclado"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md border border-line bg-surface p-5 shadow-[var(--shadow-pop)]"
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="eyebrow">Atalhos de teclado</h2>
          <IconButton icon={<X className="size-4" />} label="Fechar" onClick={onClose} />
        </div>
        <dl className="space-y-2">
          {SHORTCUTS_HELP.map(([keys, desc]) => (
            <div key={keys} className="flex items-center justify-between gap-4 text-sm">
              <dt className="text-ink-2">{desc}</dt>
              <dd>
                <kbd className="rounded-[var(--radius-control)] border border-line-strong bg-surface-2 px-1.5 py-0.5 font-mono text-xs text-ink">
                  {keys}
                </kbd>
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}
