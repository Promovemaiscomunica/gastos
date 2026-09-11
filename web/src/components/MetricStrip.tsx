import type { ReactNode } from 'react';
import { BRL } from '../api.ts';

/**
 * Faixa de indicadores.
 *
 * Uma tira contínua dividida por linhas, não seis cartões soltos: os números
 * do mês são uma leitura só, e cartões separados sugerem que não se conversam.
 * As três primeiras células são o dinheiro; as três últimas, o julgamento —
 * separadas por fundo, não por distância.
 *
 * Vai colada na barra superior, de ponta a ponta. Sem moldura: a linha de
 * baixo já separa a faixa do resto da tela.
 */

export interface Reference {
  /** Onde fica a marca de referência, na mesma escala do valor. */
  at: number;
  label: string;
}

export function MetricStrip({ children }: { children: ReactNode }) {
  return (
    <div className="grid border-b border-line bg-surface sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
      {children}
    </div>
  );
}

export function Metric({
  label,
  value,
  sub,
  tone = 'neutral',
  /** Preenchimento da barra, de 0 a 1. Ausente = sem barra. */
  fill,
  reference,
  emphasis,
}: {
  label: string;
  value: string;
  sub?: ReactNode;
  tone?: 'neutral' | 'income' | 'expense' | 'warn' | 'savings';
  fill?: number;
  reference?: Reference;
  /** Fundo levemente distinto: separa "o dinheiro" de "o julgamento". */
  emphasis?: boolean;
}) {
  const toneText = {
    neutral: 'text-ink',
    income: 'text-income',
    expense: 'text-expense',
    warn: 'text-warn',
    savings: 'text-savings',
  }[tone];

  const toneBar = {
    neutral: 'bg-ink-3',
    income: 'bg-income',
    expense: 'bg-expense',
    warn: 'bg-warn',
    savings: 'bg-savings',
  }[tone];

  return (
    <div
      className={`border-b border-line px-[18px] py-[13px] last:border-b-0 sm:[&:nth-child(odd)]:border-r lg:border-b-0 lg:border-r lg:last:border-r-0 ${
        emphasis ? 'bg-surface-2' : ''
      }`}
    >
      <div className="text-[10.5px] font-semibold uppercase tracking-[0.09em] text-ink-3">{label}</div>
      <div className={`mt-1.5 text-[23px] font-semibold leading-none mono ${toneText}`}>{value}</div>

      {fill !== undefined && (
        <div className="relative mt-2 h-[3px] rounded-sm bg-line">
          <div
            className={`h-full rounded-sm ${toneBar}`}
            style={{ width: `${Math.min(Math.max(fill, 0), 1) * 100}%` }}
          />
          {reference && (
            <span
              aria-hidden
              title={reference.label}
              className="absolute -top-[3px] h-[9px] w-[1.5px] bg-ink-3"
              style={{ left: `${Math.min(Math.max(reference.at, 0), 1) * 100}%` }}
            />
          )}
        </div>
      )}

      {sub && <div className="mt-1.5 text-[11.5px] leading-tight text-ink-3">{sub}</div>}
    </div>
  );
}

/** Percentual com sinal, em uma casa. */
export function pct(v: number): string {
  return `${(v * 100).toFixed(1).replace('.', ',')}%`;
}

export function brl(v: number): string {
  return BRL.format(v);
}
