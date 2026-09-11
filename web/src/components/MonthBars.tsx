/**
 * Fluxo mensal — barras nativas, agora com eixo, grade e tooltip.
 *
 * Duas barras por mês (entrou · saiu). O eixo Y à esquerda e as linhas de
 * grade dão a régua que faltava para ler "quanto", não só "qual foi maior"; o
 * tooltip no hover mostra entrou/saiu/saldo sem tirar o olho do mês.
 *
 * O mês selecionado se destaca por três coisas ao mesmo tempo — saturação,
 * fundo e uma barra verde no topo — porque cor sozinha não sobrevive a quem
 * não distingue verde de cinza. O mês futuro é parcela já contratada: entra
 * esmaecido, e o tooltip diz que é previsto.
 */
import { useState } from 'react';
import { BRL } from '../api.ts';
import { axisLabel, MESES, MESES_LONGOS, niceCeil } from './scale.ts';

export interface MonthPoint {
  month: number;
  income: number;
  expense: number;
}

export default function MonthBars({
  data,
  year,
  selected,
  onSelect,
  height = 132,
}: {
  data: MonthPoint[];
  year: number;
  /** Mês destacado (1–12), ou null quando o período é o ano inteiro. */
  selected: number | null;
  onSelect: (month: number) => void;
  height?: number;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const rawMax = Math.max(...data.flatMap((d) => [d.income, d.expense]), 1);
  const top = niceCeil(rawMax);
  // Ano sem nenhum lançamento: a régua de 0 a R$ 1 viraria "0, 0, 1, 1, 1"
  // no eixo. Só o zero fica — é o único rótulo que diz a verdade.
  const vazio = data.every((d) => d.income === 0 && d.expense === 0);
  const hoje = new Date();
  const futuro = (m: number) => year > hoje.getFullYear() || (year === hoje.getFullYear() && m > hoje.getMonth() + 1);

  // Quatro linhas de grade (25/50/75/100%), com o rótulo do valor no eixo.
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  const hovered = hover != null ? data.find((d) => d.month === hover) ?? null : null;

  return (
    <div className="grid" style={{ gridTemplateColumns: '34px 1fr' }}>
      {/* Eixo Y */}
      <div className="relative" style={{ height }}>
        {(vazio ? [0] : ticks).map((t) => (
          <span
            key={t}
            className="absolute right-1.5 translate-y-1/2 mono text-[9.5px] text-ink-3"
            style={{ bottom: `${t * 100}%` }}
          >
            {axisLabel(top * t)}
          </span>
        ))}
      </div>

      {/* Área de plotagem: grade atrás, barras na frente, tooltip por cima. */}
      <div className="min-w-0">
        <div className="relative border-l border-line" style={{ height }}>
          {ticks.slice(1).map((t) => (
            <span
              key={t}
              aria-hidden
              className="absolute inset-x-0 h-px bg-line/55"
              style={{ bottom: `${t * 100}%` }}
            />
          ))}

          <div className="absolute inset-0 flex items-end gap-1.5 px-0.5">
            {data.map((d) => {
              const on = d.month === selected;
              const adiante = futuro(d.month);
              return (
                <button
                  key={d.month}
                  onClick={() => onSelect(d.month)}
                  onMouseEnter={() => setHover(d.month)}
                  onMouseLeave={() => setHover((h) => (h === d.month ? null : h))}
                  aria-label={`${MESES[d.month - 1]} de ${year}: entrou ${BRL.format(d.income)}, saiu ${BRL.format(d.expense)}`}
                  aria-pressed={on}
                  className={`group relative flex h-full flex-1 cursor-pointer items-end justify-center gap-[3px] transition-colors duration-100 ${
                    on ? 'bg-accent/[0.09]' : 'hover:bg-surface-2/60'
                  }`}
                  style={on ? { boxShadow: 'inset 0 -2px 0 var(--color-accent)' } : undefined}
                >
                  <Bar value={d.income} top={top} height={height} tone="income" bright={on} faded={adiante} />
                  <Bar value={d.expense} top={top} height={height} tone="expense" bright={on} faded={adiante} />
                </button>
              );
            })}
          </div>

          {hovered && (
            <Tooltip
              month={hovered.month}
              year={year}
              income={hovered.income}
              expense={hovered.expense}
              future={futuro(hovered.month)}
            />
          )}
        </div>

        {/* Rótulos do eixo X, alinhados com as colunas. */}
        <div className="flex gap-1.5 px-0.5 pt-1.5">
          {data.map((d) => {
            const on = d.month === selected;
            const adiante = futuro(d.month);
            const vazio = d.income === 0 && d.expense === 0;
            return (
              <span
                key={d.month}
                className={`flex-1 text-center text-[10.5px] uppercase mono ${
                  on ? 'font-semibold text-accent' : adiante || vazio ? 'text-ink-3/50' : 'text-ink-3'
                }`}
              >
                {MESES[d.month - 1]}
              </span>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function Bar({
  value,
  top,
  height,
  tone,
  bright,
  faded,
}: {
  value: number;
  top: number;
  height: number;
  tone: 'income' | 'expense';
  /** Mês selecionado: a cor cheia. Os outros ficam dessaturados. */
  bright: boolean;
  /** Mês futuro: é parcela contratada, não gasto realizado. */
  faded: boolean;
}) {
  // Um valor pequeno mas real precisa continuar visível: 2px de piso.
  const h = value > 0 ? Math.max((value / top) * height, 2) : 0;
  return (
    <span
      className={`w-[11px] rounded-t-[3px] shadow-[inset_0_1px_0_rgba(255,255,255,0.16)] transition-[height] duration-200 ${
        tone === 'income' ? 'bg-income' : 'bg-expense'
      }`}
      style={{ height: h, opacity: faded ? 0.32 : bright ? 1 : 0.62 }}
    />
  );
}

/**
 * O balão do hover: título do mês, entrou/saiu e o saldo. Fica centrado sobre
 * a coluna e não intercepta o mouse, para não piscar quando o cursor cruza.
 */
function Tooltip({
  month,
  year,
  income,
  expense,
  future,
}: {
  month: number;
  year: number;
  income: number;
  expense: number;
  future: boolean;
}) {
  const saldo = income - expense;
  // (índice + meio) sobre 12 colunas = centro da coluna, em %.
  const left = ((month - 0.5) / 12) * 100;
  return (
    <div
      role="status"
      className="pointer-events-none absolute bottom-full z-20 min-w-[150px] -translate-x-1/2 rounded-[var(--radius-control)] border border-line-strong bg-head p-2.5 shadow-[var(--shadow-pop)]"
      style={{ left: `${left}%`, marginBottom: 8 }}
    >
      <div className="mb-1.5 text-[11px] uppercase tracking-[0.06em] text-ink-2">
        {MESES_LONGOS[month - 1]} {year}
        {future && ' · previsto'}
      </div>
      {!future && (
        <Row swatch="var(--color-income)" label="entrou" value={BRL.format(income)} valueClass="text-income" />
      )}
      <Row swatch="var(--color-expense)" label="saiu" value={BRL.format(expense)} valueClass="text-expense" />
      <div className="mt-1.5 flex items-center justify-between gap-4 border-t border-line pt-1.5 text-[12px]">
        <span className="text-ink-3">{future ? 'já contratado' : 'saldo'}</span>
        <span className={`mono font-medium ${future ? 'text-ink-2' : saldo >= 0 ? 'text-income' : 'text-expense'}`}>
          {future ? BRL.format(expense) : `${saldo >= 0 ? '+' : ''}${BRL.format(saldo)}`}
        </span>
      </div>
    </div>
  );
}

function Row({
  swatch,
  label,
  value,
  valueClass,
}: {
  swatch: string;
  label: string;
  value: string;
  valueClass: string;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-px text-[12px]">
      <span className="flex items-center gap-1.5 text-ink-3">
        <span aria-hidden className="size-[7px]" style={{ background: swatch }} />
        {label}
      </span>
      <span className={`mono font-medium ${valueClass}`}>{value}</span>
    </div>
  );
}
