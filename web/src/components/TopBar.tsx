/**
 * A barra superior — agora em duas faixas, como o painel de referência.
 *
 * Faixa 1 (topbar, fundo escuro): identidade, seções com ícone, e o cluster de
 * conta (busca, sincronizar, alertas, avatar). É a barra que não muda.
 *
 * Faixa 2 (subbar, fundo da página): o período e a leitura dele (competência /
 * data da compra) — que governam todo número da tela —, mais o estado do
 * sistema à direita. Empilhar o período embaixo tira o aperto da faixa de cima
 * e dá a ele o peso que merece: é o controle mais consequente da tela.
 */
import { useEffect, useRef, useState } from 'react';
import {
  CalendarCheck,
  ChevronLeft,
  ChevronRight,
  LayoutDashboard,
  Receipt,
  Wallet,
  TrendingUp,
  Target,
  PieChart,
  Tags,
  SlidersHorizontal,
  Landmark,
  type LucideIcon,
} from 'lucide-react';
import { api, MONTHS, MONTHS_SHORT, type Status } from '../api.ts';
import { MODE_HELP, MODE_LABEL, useAppState, type DateMode } from '../AppState.tsx';
import { shiftPeriod, type Period } from './PeriodPicker.tsx';
import { TAB_PATH, type TabId } from '../routes.ts';

export interface Tab {
  id: string;
  label: string;
}

/** Cada seção ganha um ícone: a barra fica legível de relance, não só de leitura. */
const TAB_ICONS: Record<string, LucideIcon> = {
  dashboard: LayoutDashboard,
  transactions: Receipt,
  budget: Wallet,
  projection: TrendingUp,
  goals: Target,
  investments: PieChart,
  categories: Tags,
  rules: SlidersHorizontal,
  settings: Landmark,
};

export default function TopBar({
  tabs,
  active,
  onTab,
  period,
  onPeriod,
  right,
  subRight,
}: {
  tabs: readonly Tab[];
  active: string;
  onTab: (id: string) => void;
  period: Period;
  onPeriod: (p: Period) => void;
  right: React.ReactNode;
  subRight?: React.ReactNode;
}) {
  const [status, setStatus] = useState<Status | null>(null);
  useEffect(() => {
    api.status().then(setStatus).catch(() => {});
  }, []);

  return (
    <header className="sticky top-0 z-30">
      {/* Faixa 1 — topbar escura. O fundo sangra; o conteúdo respeita a medida. */}
      <div className="border-b border-line bg-head" style={{ height: 'var(--head-h)' }}>
        <div className="mx-auto flex h-full w-full max-w-[var(--app-max)] items-center gap-2 px-4 sm:gap-5 sm:px-6">
          <div className="flex shrink-0 items-center gap-2">
            <span aria-hidden className="grid size-[18px] place-items-center rounded-[3px] bg-accent">
              <TrendingUp className="size-3 text-accent-ink" strokeWidth={2.6} />
            </span>
            <span className="hidden text-sm font-bold tracking-[-0.01em] text-white sm:inline">Gastos</span>
          </div>

          <nav className="flex min-w-0 flex-1 gap-0.5 overflow-x-auto" aria-label="Seções">
            {tabs.map((t, i) => {
              const on = active === t.id;
              const Icon = TAB_ICONS[t.id];
              return (
                // Link de verdade, não botão: Ctrl+clique e o botão do meio abrem a
                // tela em outra aba, e passar o mouse mostra o endereço. O clique
                // simples continua trocando de tela sem recarregar a página.
                <a
                  key={t.id}
                  href={TAB_PATH[t.id as TabId] ?? '/'}
                  onClick={(e) => {
                    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                    e.preventDefault();
                    onTab(t.id);
                  }}
                  aria-current={on ? 'page' : undefined}
                  title={`${t.label} (${i + 1})`}
                  className={`flex shrink-0 items-center gap-1.5 rounded-[var(--radius-control)] px-[10px] py-[5px] text-[12.5px] transition-colors duration-100 cursor-pointer ${
                    on
                      ? 'bg-accent font-semibold text-accent-ink'
                      : 'text-white/45 hover:bg-white/10 hover:text-white/90'
                  }`}
                >
                  {Icon && <Icon className="size-[14px]" strokeWidth={on ? 2.4 : 2} aria-hidden />}
                  <span>{t.label}</span>
                </a>
              );
            })}
          </nav>

          <div className="flex shrink-0 items-center gap-1">{right}</div>
        </div>
      </div>

      {/* Faixa 2 — subbar clara (fundo da página). Período + leitura + estado. */}
      <div className="border-b border-line bg-surface">
        <div className="mx-auto flex w-full max-w-[var(--app-max)] items-center gap-3 px-4 py-2 sm:px-6">
          <PeriodStepper value={period} onChange={onPeriod} years={status?.years ?? [period.year]} />
          <TodayButton value={period} onChange={onPeriod} />
          <ModeSegment />
          <div className="flex-1" />
          <SystemStatus status={status} />
          {subRight && <div className="flex shrink-0 items-center gap-1">{subRight}</div>}
        </div>
      </div>
    </header>
  );
}

/**
 * Voltar ao mês corrente em um clique.
 *
 * Depois de quatro passos para trás, voltar custa outros quatro — e o mês de
 * hoje é para onde se volta quase sempre. Fica ao lado do seletor, não dentro
 * dele: o atalho que existia só no popover cobrava dois cliques justamente
 * quando o usuário já estava perdido no tempo.
 *
 * Sempre visível, desabilitado quando já é hoje. Um botão que aparece e some
 * empurra a subbar inteira a cada troca de mês, e o alvo muda de lugar debaixo
 * do cursor.
 */
function TodayButton({ value, onChange }: { value: Period; onChange: (p: Period) => void }) {
  const hoje = new Date();
  const mes = hoje.getMonth() + 1;
  const jaEstaHoje = value.year === hoje.getFullYear() && value.month === mes;

  return (
    <button
      onClick={() => onChange({ year: hoje.getFullYear(), month: mes })}
      disabled={jaEstaHoje}
      title={
        jaEstaHoje
          ? 'Você já está no mês corrente'
          : `Ir para ${MONTHS[hoje.getMonth()]} de ${hoje.getFullYear()}`
      }
      className="flex shrink-0 items-center gap-1.5 rounded-[var(--radius-control)] border border-line-strong px-2.5 py-1.5 text-[12px] font-medium leading-4 text-ink-2 transition-colors duration-100 enabled:cursor-pointer enabled:hover:bg-surface-2 enabled:hover:text-ink disabled:opacity-40"
    >
      <CalendarCheck className="size-[14px]" aria-hidden />
      Hoje
    </button>
  );
}

/**
 * A leitura do período (data da compra / competência). Muda o significado de
 * todo número da tela, então mora ao lado do seletor de mês, não em ajustes.
 */
function ModeSegment() {
  const { mode, setMode } = useAppState();
  const MODES: DateMode[] = ['accrual', 'purchase'];
  return (
    <div
      role="group"
      aria-label="Como ler o período"
      className="inline-flex shrink-0 rounded-[var(--radius-control)] border border-line-strong p-[2px]"
    >
      {MODES.map((m) => (
        <button
          key={m}
          onClick={() => setMode(m)}
          aria-pressed={mode === m}
          title={MODE_HELP[m]}
          className={`rounded-[2px] px-2.5 py-1 text-[12px] font-medium capitalize transition-colors duration-100 cursor-pointer ${
            mode === m
              ? 'bg-surface-2 text-ink shadow-[inset_0_0_0_1px_var(--color-line)]'
              : 'text-ink-3 hover:text-ink'
          }`}
        >
          {MODE_LABEL[m]}
        </button>
      ))}
    </div>
  );
}

/**
 * Estado do sistema: quantos bancos, quantas contas, quando sincronizou.
 *
 * Um painel que mostra números precisa dizer de quando eles são. Sem isto,
 * dado velho parece dado atual — e a diferença só aparece quando já enganou.
 */
function SystemStatus({ status: s }: { status: Status | null }) {
  if (!s) return null;

  const quando = s.lastSync
    ? (() => {
        const d = new Date(s.lastSync!.replace(' ', 'T') + 'Z');
        return `${String(d.getDate()).padStart(2, '0')}/${MONTHS_SHORT[d.getMonth()]} ${String(
          d.getHours(),
        ).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      })()
    : 'nunca';

  return (
    <div
      className="hidden shrink-0 items-center gap-[7px] text-[12px] text-ink-3 md:flex mono"
      title={s.lastSync ? `Última sincronização: ${s.lastSync}` : 'Nunca sincronizado'}
    >
      <span aria-hidden className={`size-1.5 rounded-full ${s.lastSync ? 'bg-accent' : 'bg-warn'}`} />
      {s.institutions} bancos · {s.accounts} contas sincronizadas · {quando}
    </div>
  );
}

/**
 * ‹ Agosto 2026 › — e o rótulo abre o resto.
 *
 * As setas cobrem o gesto frequente (ver o mês anterior). Clicar no rótulo
 * abre ano, mês e "ano inteiro". Na subbar clara, usa os tokens de tinta em vez
 * do branco translúcido da barra escura.
 */
function PeriodStepper({
  value,
  onChange,
  years,
}: {
  value: Period;
  onChange: (p: Period) => void;
  years: number[];
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const nomeMes = value.month ? MONTHS[value.month - 1] ?? '' : '';
  const rotulo = value.month
    ? `${nomeMes.charAt(0).toUpperCase()}${nomeMes.slice(1)} ${value.year}`
    : `Ano ${value.year}`;

  useEffect(() => {
    if (!open) return;
    const fora = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', fora);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', fora);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  const hoje = new Date();
  const escolher = (p: Period) => {
    onChange(p);
    setOpen(false);
  };

  return (
    <div ref={box} className="relative shrink-0">
      <div className="flex items-center rounded-[var(--radius-control)] border border-line-strong">
        <button
          onClick={() => onChange(shiftPeriod(value, -1))}
          aria-label="Período anterior (seta esquerda)"
          className="cursor-pointer px-2 py-1.5 text-ink-3 hover:text-ink"
        >
          <ChevronLeft className="size-[15px]" aria-hidden />
        </button>
        <button
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-haspopup="dialog"
          title="Escolher período"
          className="min-w-[118px] cursor-pointer px-1 py-1 text-center text-sm font-semibold text-ink"
        >
          {rotulo}
        </button>
        <button
          onClick={() => onChange(shiftPeriod(value, 1))}
          aria-label="Próximo período (seta direita)"
          className="cursor-pointer px-2 py-1.5 text-ink-3 hover:text-ink"
        >
          <ChevronRight className="size-[15px]" aria-hidden />
        </button>
      </div>

      {open && (
        <div
          role="dialog"
          aria-label="Escolher período"
          className="absolute left-0 top-[calc(100%+6px)] z-40 w-64 border border-line bg-surface p-3 shadow-[var(--shadow-pop)]"
        >
          <div className="mb-2 flex flex-wrap gap-1">
            {years.map((y) => (
              <button
                key={y}
                onClick={() => onChange({ ...value, year: y })}
                className={`cursor-pointer rounded-[var(--radius-control)] px-2 py-1 text-xs mono ${
                  y === value.year ? 'bg-accent text-accent-ink' : 'text-ink-2 hover:bg-surface-2'
                }`}
              >
                {y}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-4 gap-1">
            {MONTHS.map((m, i) => (
              <button
                key={m}
                onClick={() => escolher({ year: value.year, month: i + 1 })}
                title={m}
                className={`cursor-pointer rounded-[var(--radius-control)] px-1 py-1.5 text-[11px] capitalize ${
                  value.month === i + 1 ? 'bg-accent text-accent-ink' : 'text-ink-2 hover:bg-surface-2'
                }`}
              >
                {MONTHS_SHORT[i]}
              </button>
            ))}
          </div>

          <div className="mt-2 flex gap-1 border-t border-line pt-2">
            <button
              onClick={() => escolher({ year: value.year, month: null })}
              className={`flex-1 cursor-pointer rounded-[var(--radius-control)] px-2 py-1.5 text-xs ${
                value.month === null ? 'bg-accent text-accent-ink' : 'text-ink-2 hover:bg-surface-2'
              }`}
            >
              Ano inteiro
            </button>
            <button
              onClick={() => escolher({ year: hoje.getFullYear(), month: hoje.getMonth() + 1 })}
              className="flex-1 cursor-pointer rounded-[var(--radius-control)] px-2 py-1.5 text-xs text-ink-2 hover:bg-surface-2"
            >
              Ir para hoje
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
