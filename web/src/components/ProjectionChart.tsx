/**
 * O gráfico da Projeção — passado e futuro na mesma régua.
 *
 * O gráfico anterior era um Recharts com três barras e uma linha, e mostrava
 * só o que ainda não aconteceu. Duas coisas faltavam nele:
 *
 *   1. O PASSADO. Uma projeção sozinha não tem com o que ser comparada; quem
 *      olha quer saber se os próximos meses parecem os últimos. Agora os meses
 *      fechados entram à esquerda, cheios, e a projeção continua à direita,
 *      hachurada — a hachura é o que separa "aconteceu" de "vai acontecer",
 *      sem depender de cor.
 *   2. O ERRO. Nos meses fechados, o traço pontilhado marca onde a projeção
 *      dizia que a despesa ia parar. A distância entre o traço e o topo da
 *      barra é o erro, em pixels: dá para ver o acerto antes de ler o número.
 *
 * A barra da despesa é empilhada: embaixo, em âmbar, o que já estava
 * contratado em parcelas; em cima, o resto do plano. É a leitura que a tela
 * inteira serve para dar — quanto do mês já estava gasto antes de começar.
 *
 * Embaixo, uma faixa própria para a sobra, com o zero no meio. Ela não cabe na
 * mesma escala das barras (é uma diferença, não um total) e um mês negativo
 * precisa apontar para baixo, não encolher.
 *
 * Nativo, sem biblioteca de gráfico: é a mesma decisão do `MonthBars`, e o que
 * mantém a linha de 1px e o número monoespaçado iguais aos do resto do app.
 */
import { useState } from 'react';
import { BRL, type Verdict } from '../api.ts';
import { axisLabel, MESES_LONGOS, niceCeil } from './scale.ts';

export interface ProjectionPoint {
  /** AAAA-MM. */
  key: string;
  year: number;
  month: number;
  /** Meses fechados são realizado; os outros, projeção. */
  future: boolean;
  income: number;
  expense: number;
  /** Parte da despesa já contratada em parcelas. Só no futuro. */
  committed: number;
  savings: number;
  balance: number;
  /** Só em mês fechado que tinha projeção: o que ela dizia. */
  forecast?: { expense: number; errorPct: number; verdict: Verdict } | null;
}

const VERDICT_TEXT: Record<Verdict, string> = {
  acertou: 'text-income',
  quase: 'text-warn',
  errou: 'text-expense',
};

/** Hachura de 45°: o que ainda não aconteceu não é uma barra cheia. */
const HATCH = {
  backgroundImage:
    'repeating-linear-gradient(45deg, rgb(255 255 255 / 0.32) 0 2px, transparent 2px 5px)',
};

export default function ProjectionChart({
  data,
  selected,
  onSelect,
  height = 186,
}: {
  data: ProjectionPoint[];
  /** Mês destacado (AAAA-MM). */
  selected: string | null;
  onSelect: (key: string) => void;
  height?: number;
}) {
  const [hover, setHover] = useState<string | null>(null);

  if (data.length === 0) return null;

  const top = niceCeil(
    Math.max(...data.flatMap((d) => [d.income, d.expense, d.forecast?.expense ?? 0]), 1),
  );
  const maxSobra = Math.max(...data.map((d) => Math.abs(d.balance)), 1);
  const ticks = [0, 0.25, 0.5, 0.75, 1];

  const primeiroFuturo = data.findIndex((d) => d.future);
  const ativo = hover ?? selected;
  const hovered = hover ? data.find((d) => d.key === hover) ?? null : null;
  const indice = hovered ? data.indexOf(hovered) : -1;
  const SOBRA_H = 52;

  return (
    <div className="grid" style={{ gridTemplateColumns: '38px 1fr' }}>
      {/* Eixo Y das barras */}
      <div className="relative" style={{ height }}>
        {ticks.map((t) => (
          <span
            key={t}
            className="absolute right-1.5 translate-y-1/2 mono text-[9.5px] text-ink-3"
            style={{ bottom: `${t * 100}%` }}
          >
            {axisLabel(top * t)}
          </span>
        ))}
      </div>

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

          <div className="absolute inset-0 flex items-end gap-[3px] px-0.5">
            {data.map((d, i) => (
              <Column
                key={d.key}
                point={d}
                top={top}
                height={height}
                active={ativo === d.key}
                divider={i === primeiroFuturo && i > 0}
                onSelect={onSelect}
                onHover={setHover}
              />
            ))}
          </div>

          {hovered && <Tooltip point={hovered} at={(indice + 0.5) / data.length} />}
        </div>
      </div>

      {/* Faixa da sobra, com régua própria: sobra é diferença, não total —
          na escala das barras um mês negativo encolheria em vez de apontar
          para baixo. Aqui o zero fica no meio e o sinal vira direção. */}
      <div className="flex items-center justify-end pr-1.5 pt-2" style={{ height: SOBRA_H + 8 }}>
        <span className="text-[9.5px] uppercase tracking-[0.06em] text-ink-3">sobra</span>
      </div>

      <div className="min-w-0 pt-2">
        <div className="relative border-l border-line" style={{ height: SOBRA_H }}>
          <span aria-hidden className="absolute inset-x-0 top-1/2 h-px bg-line-strong" />
          <div className="absolute inset-0 flex gap-[3px] px-0.5">
            {data.map((d, i) => {
              const h = (Math.abs(d.balance) / maxSobra) * (SOBRA_H / 2 - 2);
              const positivo = d.balance >= 0;
              return (
                <span
                  key={d.key}
                  className={`relative flex-1 ${
                    i === primeiroFuturo && i > 0 ? 'border-l border-dashed border-ink-3/45' : ''
                  } ${ativo === d.key ? 'bg-accent/[0.07]' : ''}`}
                >
                  <span
                    className={`absolute left-1/2 w-[42%] max-w-[13px] -translate-x-1/2 ${
                      positivo ? 'bg-income' : 'bg-expense'
                    }`}
                    style={{
                      height: Math.max(h, d.balance === 0 ? 0 : 2),
                      bottom: positivo ? '50%' : undefined,
                      top: positivo ? undefined : '50%',
                      opacity: d.future ? 0.55 : 0.9,
                      ...(d.future ? HATCH : {}),
                    }}
                  />
                </span>
              );
            })}
          </div>
        </div>

        {/* Rótulos do eixo X */}
        <div className="flex gap-[3px] px-0.5 pt-1.5">
          {data.map((d) => (
            <span
              key={d.key}
              className={`flex-1 truncate text-center text-[10px] uppercase mono ${
                ativo === d.key ? 'font-semibold text-accent' : d.future ? 'text-ink-3/60' : 'text-ink-3'
              }`}
            >
              {MESES_LONGOS[d.month - 1]!.slice(0, 3).toLowerCase()}
              <span className="hidden sm:inline">/{String(d.year).slice(2)}</span>
            </span>
          ))}
        </div>
      </div>

      {/* Legenda: o que cada cor e cada textura querem dizer. */}
      <div className="col-start-2 mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-line pt-2.5 text-[11px] text-ink-3">
        <Chip className="bg-income" label="entra" />
        <Chip className="bg-expense" label="sai" />
        <Chip className="bg-warn" label="já contratado (parcelas)" />
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="size-2 bg-ink-3" style={HATCH} />
          projetado, ainda não aconteceu
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="h-0 w-3.5 border-t border-dashed border-ink-2" />
          o que a projeção dizia
        </span>
      </div>
    </div>
  );
}

function Chip({ className, label }: { className: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden className={`size-2 ${className}`} />
      {label}
    </span>
  );
}

function Column({
  point,
  top,
  height,
  active,
  divider,
  onSelect,
  onHover,
}: {
  point: ProjectionPoint;
  top: number;
  height: number;
  active: boolean;
  /** Primeira coluna do futuro: é aqui que passa a linha do "hoje". */
  divider: boolean;
  onSelect: (key: string) => void;
  onHover: (key: string | null) => void;
}) {
  const px = (v: number) => (v > 0 ? Math.max((v / top) * height, 2) : 0);
  const contratado = px(Math.min(point.committed, point.expense));
  const resto = Math.max(px(point.expense) - contratado, 0);
  const marca = point.forecast ? (point.forecast.expense / top) * height : null;

  return (
    <button
      onClick={() => onSelect(point.key)}
      onMouseEnter={() => onHover(point.key)}
      onMouseLeave={() => onHover(null)}
      onFocus={() => onHover(point.key)}
      onBlur={() => onHover(null)}
      aria-label={`${MESES_LONGOS[point.month - 1]} de ${point.year}: ${
        point.future ? 'projeção' : 'realizado'
      }, entra ${BRL.format(point.income)}, sai ${BRL.format(point.expense)}`}
      aria-pressed={active}
      className={`group relative flex h-full flex-1 cursor-pointer items-end justify-center gap-[2px] transition-colors duration-100 ${
        divider ? 'border-l border-dashed border-ink-3/45' : ''
      } ${active ? 'bg-accent/[0.09]' : 'hover:bg-surface-2/60'}`}
      style={active ? { boxShadow: 'inset 0 -2px 0 var(--color-accent)' } : undefined}
    >
      {divider && (
        <span className="pointer-events-none absolute left-1 top-0.5 text-[9px] uppercase tracking-[0.08em] text-ink-3">
          hoje
        </span>
      )}

      <span
        className="w-[42%] max-w-[13px] bg-income"
        style={{ height: px(point.income), opacity: point.future ? 0.5 : 0.85, ...(point.future ? HATCH : {}) }}
      />

      <span className="relative flex w-[42%] max-w-[13px] flex-col justify-end" style={{ height: '100%' }}>
        <span
          className="w-full bg-expense"
          style={{ height: resto, opacity: point.future ? 0.5 : 0.85, ...(point.future ? HATCH : {}) }}
        />
        {contratado > 0 && (
          <span
            className="w-full bg-warn"
            style={{ height: contratado, opacity: point.future ? 0.62 : 0.9, ...(point.future ? HATCH : {}) }}
          />
        )}

        {/* Onde a projeção dizia que a despesa ia parar. Fica em cima da
            barra da despesa, e não no meio da coluna: é dela que o traço
            fala, e a distância até o topo da barra é o erro. */}
        {marca !== null && (
          <span
            aria-hidden
            className="pointer-events-none absolute -left-1.5 -right-1.5 border-t border-dashed border-ink-2"
            style={{ bottom: marca }}
          />
        )}
      </span>
    </button>
  );
}

/**
 * O balão do hover. Em mês fechado ele mostra o veredito; em mês futuro, o
 * quanto já está contratado — que é a pergunta diferente de cada lado da
 * linha do "hoje".
 */
function Tooltip({ point, at }: { point: ProjectionPoint; at: number }) {
  // O balão fica DENTRO da área de plotagem, no canto oposto ao mês apontado:
  // acima dela ele invadiria o cabeçalho do bloco, e sobre a coluna taparia
  // justamente a barra que se está lendo.
  const naEsquerda = at >= 0.5;
  const f = point.forecast;

  return (
    <div
      role="status"
      className={`pointer-events-none absolute top-1 z-20 w-[196px] rounded-[var(--radius-control)] border border-line-strong bg-head p-2.5 shadow-[var(--shadow-pop)] ${
        naEsquerda ? 'left-2' : 'right-2'
      }`}
    >
      <div className="mb-1.5 text-[11px] uppercase tracking-[0.06em] text-ink-2">
        {MESES_LONGOS[point.month - 1]} {point.year}
        <span className="text-ink-3"> · {point.future ? 'projeção' : 'realizado'}</span>
      </div>

      <Row swatch="var(--color-income)" label={point.future ? 'entra' : 'entrou'} value={BRL.format(point.income)} valueClass="text-income" />
      <Row swatch="var(--color-expense)" label={point.future ? 'sai' : 'saiu'} value={BRL.format(point.expense)} valueClass="text-expense" />
      {point.committed > 0 && (
        <Row swatch="var(--color-warn)" label="já contratado" value={BRL.format(point.committed)} valueClass="text-warn" />
      )}
      {point.savings > 0 && (
        <Row swatch="var(--color-savings)" label="guardado" value={BRL.format(point.savings)} valueClass="text-savings" />
      )}

      <div className="mt-1.5 flex items-center justify-between gap-4 border-t border-line pt-1.5 text-[12px]">
        <span className="text-ink-3">sobra</span>
        <span className={`mono ${point.balance < 0 ? 'text-expense' : 'text-income'}`}>
          {BRL.format(point.balance)}
        </span>
      </div>

      {f && (
        <div className="mt-1.5 border-t border-line pt-1.5 text-[11px] leading-relaxed text-ink-3">
          A projeção dizia <span className="mono text-ink-2">{BRL.format(f.expense)}</span> —{' '}
          <span className={`font-semibold ${VERDICT_TEXT[f.verdict]}`}>{f.verdict}</span>
          {f.verdict !== 'acertou' && (
            <>
              {' '}
              por{' '}
              <span className="mono">
                {f.errorPct > 0 ? '+' : '−'}
                {Math.abs(f.errorPct * 100).toFixed(0)}%
              </span>
            </>
          )}
          .
        </div>
      )}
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
    <div className="flex items-center justify-between gap-4 text-[12px]">
      <span className="inline-flex items-center gap-1.5 text-ink-3">
        <span aria-hidden className="size-1.5" style={{ background: swatch }} />
        {label}
      </span>
      <span className={`mono ${valueClass}`}>{value}</span>
    </div>
  );
}
