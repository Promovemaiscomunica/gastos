/**
 * Fita de cotação — o topo no vocabulário de uma corretora.
 *
 * Quatro leituras estruturais que não cabem na faixa de KPIs do mês, porque
 * não são sobre o mês: quanto você tem (patrimônio), quanto está guardado
 * (reserva), quanto já está comprometido em parcelas, e o saldo que o mês
 * fechou. Cada uma vem com sua variação e uma sparkline — a tendência que um
 * número solto esconde.
 *
 * Adapta os dados reais do painel; quando um número ainda não existe (sem
 * carteira, sem reserva declarada), a célula mostra "—" em vez de inventar.
 */
import { BRL } from '../api.ts';

type Tone = 'neutral' | 'income' | 'expense' | 'warn' | 'savings';

const TONE_TEXT: Record<Tone, string> = {
  // A fita vive na faixa escura nos dois temas. Com text-ink, no tema claro o
  // valor saia na cor do fundo: Patrimonio e Reserva pareciam vazios.
  neutral: 'text-head-ink',
  income: 'text-income',
  expense: 'text-expense',
  warn: 'text-warn',
  savings: 'text-savings',
};

const TONE_STROKE: Record<Tone, string> = {
  neutral: 'var(--color-ink-3)',
  income: 'var(--color-income)',
  expense: 'var(--color-expense)',
  warn: 'var(--color-warn)',
  savings: 'var(--color-savings)',
};

export interface TickerProps {
  /** Patrimônio líquido: contas + carteira − dívida de cartão. Null sem plano. */
  netWorth: number | null;
  /**
   * Quanto o mês mudou o patrimônio: renda − gastos.
   *
   * Não é o "sobrou" do mês. Aporte para a caixinha e resgate não mexem no
   * patrimônio (ativo virando ativo), então ficam de fora; compra no cartão
   * mexe no dia da compra, que é quando a dívida nasce.
   */
  netWorthDelta: number;
  netWorthSpark: number[];
  /** De que o patrimônio é feito, em uma linha. */
  netWorthNote?: string;
  netWorthTitle?: string;
  /** Reserva declarada (ou o que a caixinha reconstrói). */
  reserve: number | null;
  reserveSpark: number[];
  /** Meses de autonomia que a reserva compra. */
  autonomy: number | null;
  /** Total de parcelas em aberto. */
  committed: number;
  /** Quantas compras parceladas estão em aberto. */
  committedPurchases: number;
  /** Parcelas do período sobre a renda. Null sem renda. */
  debtRatio: number | null;
  /** Saldo do mês (entrou − saiu). */
  flow: number;
  /** Variação do saldo vs. período anterior. Null sem base. */
  flowDeltaPct: number | null;
  flowSpark: number[];
  /** Nome do mês anterior, para "vs. julho". Null quando o período é o ano. */
  previousLabel: string | null;
}

export default function Ticker(p: TickerProps) {
  const nwPct = p.netWorth && p.netWorth > 0 ? p.netWorthDelta / p.netWorth : null;

  return (
    <div className="grid grid-cols-2 border-b border-line bg-head lg:grid-cols-4">
      <Quote
        label="Patrimônio líquido"
        note={p.netWorthNote}
        title={p.netWorthTitle}
        value={p.netWorth === null ? '—' : BRL.format(p.netWorth)}
        tone={p.netWorth !== null && p.netWorth < 0 ? 'expense' : 'neutral'}
        delta={
          p.netWorth === null
            ? undefined
            : {
                text:
                  nwPct !== null
                    ? `${arrow(p.netWorthDelta)} ${pct(nwPct)} no mês · ${signed(p.netWorthDelta)}`
                    : `${signed(p.netWorthDelta)} no mês`,
                tone: toneOf(p.netWorthDelta),
              }
        }
        spark={p.netWorthSpark}
        sparkTone={toneOf(p.netWorthDelta)}
      />
      <Quote
        label="Reserva de emergência"
        value={p.reserve === null ? '—' : BRL.format(p.reserve)}
        delta={
          p.reserve === null
            ? { text: 'informe em Metas', tone: 'warn' }
            : p.autonomy !== null
              ? { text: `${p.autonomy.toFixed(1).replace('.', ',')} meses de autonomia`, tone: 'savings' }
              : undefined
        }
        spark={p.reserve === null ? [] : p.reserveSpark}
        sparkTone="savings"
      />
      <Quote
        label="Comprometido (parcelas)"
        value={BRL.format(p.committed)}
        tone={p.committed > 0 ? 'warn' : 'neutral'}
        delta={
          p.committed > 0
            ? {
                text:
                  p.debtRatio !== null
                    ? `${pct(p.debtRatio)} da renda · ${p.committedPurchases} compra${p.committedPurchases === 1 ? '' : 's'}`
                    : `${p.committedPurchases} compra${p.committedPurchases === 1 ? '' : 's'} em aberto`,
                tone: 'warn',
              }
            : { text: 'nada parcelado em aberto', tone: 'income' }
        }
      />
      <Quote
        label="Fluxo do mês"
        value={`${p.flow >= 0 ? '+' : ''}${BRL.format(p.flow)}`}
        tone={p.flow >= 0 ? 'income' : 'expense'}
        delta={
          p.flowDeltaPct !== null && p.previousLabel
            ? { text: `${arrow(p.flowDeltaPct)} ${pct(Math.abs(p.flowDeltaPct))} vs. ${p.previousLabel}`, tone: toneOf(p.flowDeltaPct) }
            : undefined
        }
        spark={p.flowSpark}
        sparkTone={p.flow >= 0 ? 'income' : 'expense'}
      />
    </div>
  );
}

function Quote({
  label,
  value,
  tone = 'neutral',
  delta,
  note,
  title,
  spark = [],
  sparkTone = 'neutral',
}: {
  label: string;
  value: string;
  tone?: Tone;
  delta?: { text: string; tone: Tone };
  /** Do que o número é feito. Um saldo grande e sem origem parece defeito. */
  note?: string;
  title?: string;
  spark?: number[];
  sparkTone?: Tone;
}) {
  return (
    <div
      title={title}
      className="flex items-center gap-3 border-line px-4 py-2.5 odd:border-r [&:nth-child(-n+2)]:border-b sm:px-[18px] lg:border-b-0 lg:border-r lg:last:border-r-0"
    >
      <div className="min-w-0 flex-1">
        <div className="text-[10.5px] uppercase tracking-[0.08em] text-ink-3">{label}</div>
        <div className={`mt-0.5 text-[17px] font-semibold mono ${TONE_TEXT[tone]}`}>{value}</div>
        {delta && <div className={`mt-px text-[11px] mono ${TONE_TEXT[delta.tone]}`}>{delta.text}</div>}
        {note && <div className="mt-px text-[10.5px] leading-tight text-ink-3">{note}</div>}
      </div>
      {spark.length > 1 && <Sparkline points={spark} stroke={TONE_STROKE[sparkTone]} />}
    </div>
  );
}

/** Uma linha só, sem eixo: a forma da tendência, não o valor. */
function Sparkline({ points, stroke }: { points: number[]; stroke: string }) {
  const w = 72;
  const h = 30;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const coords = points
    .map((v, i) => {
      const x = (i / (points.length - 1)) * w;
      const y = h - 3 - ((v - min) / span) * (h - 6);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="shrink-0" aria-hidden>
      <polyline fill="none" stroke={stroke} strokeWidth={1.5} strokeLinejoin="round" points={coords} />
    </svg>
  );
}

function toneOf(v: number): Tone {
  return v >= 0 ? 'income' : 'expense';
}

function arrow(v: number | null): string {
  if (v === null) return '';
  return v >= 0 ? '▲' : '▼';
}

function pct(v: number | null): string {
  if (v === null) return '—';
  return `${(Math.abs(v) * 100).toFixed(1).replace('.', ',')}%`;
}

function signed(v: number): string {
  return `${v >= 0 ? '+' : ''}${BRL.format(v)}`;
}
