import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState,
  type ReactNode,
} from 'react';
import { AlertTriangle, Check, ChevronDown, Info, X } from 'lucide-react';
import type { TxType } from '../api.ts';

/* ------------------------------------------------------------------ *
 * Superfícies
 * ------------------------------------------------------------------ */

export function Card({
  title,
  action,
  children,
  className = '',
  bodyClass = 'p-5',
}: {
  title?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClass?: string;
}) {
  return (
    <section
      className={`bg-surface rounded-[var(--radius-card)] border border-line shadow-[var(--shadow-card)] ${className}`}
    >
      {title && (
        <header className="flex items-center justify-between gap-3 px-5 py-3 border-b border-line">
          <h2 className="text-sm font-semibold text-ink">{title}</h2>
          {action}
        </header>
      )}
      <div className={bodyClass}>{children}</div>
    </section>
  );
}

/** Faixa colorida por tipo, como os cabeçalhos da planilha. */
export const TYPE_STYLES: Record<TxType, { bar: string; text: string; soft: string; hex: string }> = {
  income: { bar: 'bg-income', text: 'text-income', soft: 'bg-income-soft', hex: '#15803d' },
  expense: { bar: 'bg-expense', text: 'text-expense', soft: 'bg-expense-soft', hex: '#db2777' },
  savings: { bar: 'bg-savings', text: 'text-savings', soft: 'bg-savings-soft', hex: '#1d4ed8' },
};

/* ------------------------------------------------------------------ *
 * KPI
 * ------------------------------------------------------------------ */

export function Kpi({
  label,
  value,
  hint,
  delta,
  tone = 'neutral',
  icon,
  onClick,
}: {
  label: string;
  value: string;
  hint?: ReactNode;
  /** Variação vs. período anterior, em fração (0.12 = +12%). */
  delta?: { pct: number; goodWhenNegative?: boolean } | null;
  tone?: 'neutral' | 'income' | 'expense' | 'savings' | 'warn';
  icon?: ReactNode;
  onClick?: () => void;
}) {
  const toneClass = {
    neutral: 'text-ink',
    income: 'text-income',
    expense: 'text-expense',
    savings: 'text-savings',
    warn: 'text-warn',
  }[tone];

  const Tag = onClick ? 'button' : 'div';

  return (
    <Tag
      onClick={onClick}
      className={`bg-surface rounded-[var(--radius-card)] border border-line shadow-[var(--shadow-card)] px-4 py-3.5 text-left w-full transition-colors duration-150 ${
        onClick ? 'hover:border-line-strong cursor-pointer' : ''
      }`}
    >
      <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-3">
        {icon}
        <span>{label}</span>
      </div>
      <div className={`mt-1.5 text-[26px] leading-none font-semibold tnum ${toneClass}`}>{value}</div>
      <div className="mt-1.5 flex items-center gap-2 text-xs text-ink-3 min-h-4">
        {delta && <Delta pct={delta.pct} goodWhenNegative={delta.goodWhenNegative} />}
        {hint && <span>{hint}</span>}
      </div>
    </Tag>
  );
}

/** Variação percentual. A cor diz se foi bom, não apenas se subiu. */
function Delta({ pct, goodWhenNegative }: { pct: number; goodWhenNegative?: boolean }) {
  if (!Number.isFinite(pct) || pct === 0) return <span className="text-ink-3">estável</span>;

  const up = pct > 0;
  const good = goodWhenNegative ? !up : up;
  const label = `${up ? '+' : ''}${(pct * 100).toFixed(0)}%`;

  return (
    <span
      className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 font-medium tnum ${
        good ? 'bg-income-soft text-income' : 'bg-expense-soft text-expense'
      }`}
      title="Comparado com o período anterior"
    >
      {/* Seta em texto + cor: a informação não depende só da cor. */}
      <span aria-hidden>{up ? '▲' : '▼'}</span>
      {label}
    </span>
  );
}

/* ------------------------------------------------------------------ *
 * Controles
 * ------------------------------------------------------------------ */

export function Button({
  children,
  onClick,
  variant = 'primary',
  size = 'md',
  disabled,
  loading,
  type = 'button',
  title,
  className = '',
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: 'primary' | 'ghost' | 'danger' | 'subtle';
  size?: 'sm' | 'md';
  disabled?: boolean;
  loading?: boolean;
  type?: 'button' | 'submit';
  title?: string;
  className?: string;
}) {
  const styles = {
    primary: 'bg-accent text-accent-ink hover:brightness-110',
    ghost: 'bg-surface border border-line-strong text-ink hover:bg-surface-2',
    subtle: 'text-ink-2 hover:bg-surface-2 hover:text-ink',
    danger: 'bg-surface border border-expense/40 text-expense hover:bg-expense-soft',
  }[variant];

  const sizing = size === 'sm' ? 'px-2.5 py-1.5 text-xs gap-1.5' : 'px-3.5 py-2 text-sm gap-2';

  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled || loading}
      title={title}
      aria-busy={loading}
      className={`inline-flex items-center justify-center rounded-[var(--radius-control)] font-medium transition-all duration-150 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${styles} ${sizing} ${className}`}
    >
      {loading && <Spinner className="size-3.5" />}
      {children}
    </button>
  );
}

export function IconButton({
  icon,
  label,
  onClick,
  active,
  disabled,
}: {
  icon: ReactNode;
  /** Obrigatório: botão só de ícone precisa de nome acessível. */
  label: string;
  onClick?: () => void;
  active?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className={`inline-flex size-9 items-center justify-center rounded-[var(--radius-control)] border transition-colors duration-150 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
        active
          ? 'border-savings bg-savings-soft text-savings'
          : 'border-line-strong bg-surface text-ink-2 hover:bg-surface-2 hover:text-ink'
      }`}
    >
      {icon}
    </button>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-ink-3">
        {label}
      </span>
      {children}
      {hint && <span className="mt-1 block text-xs text-ink-3">{hint}</span>}
    </label>
  );
}

const CONTROL =
  'w-full rounded-[var(--radius-control)] border border-line-strong bg-surface px-2.5 py-1.5 text-sm text-ink transition-colors duration-150 placeholder:text-ink-3 hover:border-ink-3';

export function Select({
  value,
  onChange,
  children,
  className = '',
  ariaLabel,
}: {
  value: string | number;
  onChange: (value: string) => void;
  children: ReactNode;
  className?: string;
  ariaLabel?: string;
}) {
  return (
    <div className={`relative ${className}`}>
      <select
        value={value}
        aria-label={ariaLabel}
        onChange={(e) => onChange(e.target.value)}
        className={`${CONTROL} cursor-pointer appearance-none pr-7`}
      >
        {children}
      </select>
      <ChevronDown
        className="pointer-events-none absolute right-2 top-1/2 size-3.5 -translate-y-1/2 text-ink-3"
        aria-hidden
      />
    </div>
  );
}

export function Input({
  value,
  onChange,
  placeholder,
  type = 'text',
  className = '',
  ariaLabel,
  inputRef,
  onKeyDown,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  type?: string;
  className?: string;
  ariaLabel?: string;
  inputRef?: React.Ref<HTMLInputElement>;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
}) {
  return (
    <input
      ref={inputRef}
      type={type}
      value={value}
      aria-label={ariaLabel}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={onKeyDown}
      className={`${CONTROL} ${className}`}
    />
  );
}

export function Badge({
  children,
  tone = 'neutral',
  title,
}: {
  children: ReactNode;
  tone?: 'neutral' | 'income' | 'expense' | 'savings' | 'warn';
  title?: string;
}) {
  const styles = {
    neutral: 'bg-surface-2 text-ink-2 border-line',
    income: 'bg-income-soft text-income border-income/25',
    expense: 'bg-expense-soft text-expense border-expense/25',
    savings: 'bg-savings-soft text-savings border-savings/25',
    warn: 'bg-warn-soft text-warn border-warn/25',
  }[tone];

  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-medium leading-4 ${styles}`}
    >
      {children}
    </span>
  );
}

/* ------------------------------------------------------------------ *
 * Estados
 * ------------------------------------------------------------------ */

export function Spinner({ className = 'size-4' }: { className?: string }) {
  return (
    <svg className={`animate-spin ${className}`} viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" opacity="0.25" />
      <path d="M22 12a10 10 0 0 1-10 10" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

/** Esqueleto reserva o espaço final: evita o salto de layout ao carregar. */
export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={`animate-pulse rounded bg-line ${className}`} />;
}

export function TableSkeleton({ rows = 8, cols = 5 }: { rows?: number; cols?: number }) {
  return (
    <div className="space-y-2" aria-busy="true" aria-label="Carregando">
      {Array.from({ length: rows }).map((_, r) => (
        <div key={r} className="flex gap-3">
          {Array.from({ length: cols }).map((_, c) => (
            <Skeleton key={c} className={`h-6 ${c === 1 ? 'flex-[3]' : 'flex-1'}`} />
          ))}
        </div>
      ))}
    </div>
  );
}

export function Empty({ title, children, action }: { title?: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="py-12 text-center">
      {title && <p className="text-sm font-medium text-ink-2">{title}</p>}
      {children && <p className="mx-auto mt-1 max-w-md text-sm text-ink-3">{children}</p>}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}

export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div
      role="alert"
      className="flex items-start gap-3 rounded-[var(--radius-control)] border border-expense/30 bg-expense-soft px-4 py-3 text-sm text-expense"
    >
      <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="flex-1">{message}</div>
      {onRetry && (
        <Button variant="ghost" size="sm" onClick={onRetry}>
          Tentar de novo
        </Button>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Toasts
 * ------------------------------------------------------------------ */

type ToastKind = 'success' | 'error' | 'info';
interface Toast {
  id: number;
  kind: ToastKind;
  message: string;
  /** Ação de desfazer, para operações em massa. */
  undo?: () => void;
}

const ToastContext = createContext<{
  push: (message: string, kind?: ToastKind, undo?: () => void) => void;
}>({ push: () => {} });

export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);

  const push = useCallback((message: string, kind: ToastKind = 'success', undo?: () => void) => {
    const id = nextId.current++;
    setToasts((prev) => [...prev, { id, kind, message, undo }]);
    // Erros ficam mais tempo: quem errou precisa de tempo para ler.
    const ttl = kind === 'error' ? 8000 : undo ? 7000 : 4000;
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), ttl);
  }, []);

  const value = useMemo(() => ({ push }), [push]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      {/* aria-live polite: anuncia sem roubar o foco de onde você está. */}
      <div
        aria-live="polite"
        className="pointer-events-none fixed bottom-5 right-5 z-[100] flex w-[min(26rem,calc(100vw-2.5rem))] flex-col gap-2"
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto flex items-start gap-2.5 rounded-[var(--radius-control)] border px-3.5 py-2.5 text-sm shadow-[var(--shadow-pop)] ${
              t.kind === 'error'
                ? 'border-expense/30 bg-expense-soft text-expense'
                : t.kind === 'info'
                  ? 'border-savings/30 bg-savings-soft text-savings'
                  : 'border-income/30 bg-income-soft text-income'
            }`}
          >
            {t.kind === 'error' ? (
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            ) : t.kind === 'info' ? (
              <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
            ) : (
              <Check className="mt-0.5 size-4 shrink-0" aria-hidden />
            )}
            <span className="flex-1">{t.message}</span>
            {t.undo && (
              <button
                onClick={() => {
                  t.undo?.();
                  setToasts((prev) => prev.filter((x) => x.id !== t.id));
                }}
                className="shrink-0 font-semibold underline underline-offset-2 cursor-pointer"
              >
                Desfazer
              </button>
            )}
            <button
              onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
              aria-label="Fechar aviso"
              className="shrink-0 cursor-pointer opacity-60 hover:opacity-100"
            >
              <X className="size-3.5" aria-hidden />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

/* ------------------------------------------------------------------ *
 * Tema
 * ------------------------------------------------------------------ */

export function useTheme() {
  const [dark, setDark] = useState(() => {
    const saved = localStorage.getItem('gastos:theme');
    if (saved) return saved === 'dark';
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    localStorage.setItem('gastos:theme', dark ? 'dark' : 'light');
  }, [dark]);

  return { dark, toggle: () => setDark((d) => !d) };
}
