/**
 * Os dois gráficos da Carteira.
 *
 * Nativos, como o fluxo mensal do Painel: sem eixo e sem grade. A pergunta que
 * eles respondem é "qual mês foi maior" e "quando o dinheiro saiu", e para isso
 * basta a altura da barra — o valor vai escrito em cima dela, em vez de exigir
 * que o olho cruze até um eixo.
 *
 * Cada gráfico tem a própria escala, de propósito. Proventos de R$ 50 e um
 * resgate de R$ 5.000 no mesmo eixo deixariam os proventos com dois pixels, e
 * a pergunta "quanto de dividendo veio" ficaria sem resposta visual.
 */
import { BRL, MONTHS_SHORT } from '../api.ts';

function mesAtual(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** "out/25", "nov", "dez", "jan/26": o ano aparece só onde ele muda. */
function rotulo(month: string, i: number): string {
  const m = Number(month.slice(5, 7));
  const nome = MONTHS_SHORT[m - 1] ?? month;
  return i === 0 || m === 1 ? `${nome}/${month.slice(2, 4)}` : nome;
}

/** 5000 → "5,0 mil"; 50 → "50". Cabe em cima de uma barra estreita. */
function compacto(v: number): string {
  if (v >= 1000) return `${(v / 1000).toFixed(1).replace('.', ',')} mil`;
  return String(Math.round(v));
}

function Rotulos({ months }: { months: string[] }) {
  const agora = mesAtual();
  return (
    <div className="flex gap-1.5">
      {months.map((m, i) => (
        <span
          key={m}
          className={`flex-1 text-center mono text-[10px] ${m === agora ? 'text-ink-2' : 'text-ink-3'}`}
        >
          {rotulo(m, i)}
        </span>
      ))}
    </div>
  );
}

/**
 * Proventos mês a mês, com a média tracejada.
 *
 * A média é sobre os doze meses, contando os meses sem provento: é o número
 * que responde "quanto a carteira me paga por mês", e um mês zerado faz parte
 * da resposta. O mês corrente sai mais claro — ele ainda não terminou, e um
 * setembro com R$ 0 no dia 10 não é setembro sem provento.
 */
export function IncomeBars({
  data,
  average,
  height = 120,
}: {
  data: { month: string; amount: number }[];
  average: number;
  height?: number;
}) {
  const max = Math.max(...data.map((d) => d.amount), average, 1) * 1.18;
  const agora = mesAtual();

  return (
    <div className="space-y-1.5">
      <div className="relative flex items-end gap-1.5" style={{ height }}>
        {average > 0 && (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 border-t border-dashed border-ink-3/50"
            style={{ bottom: (average / max) * height }}
          />
        )}
        {data.map((d) => {
          const h = d.amount > 0 ? Math.max((d.amount / max) * height, 2) : 0;
          const emCurso = d.month === agora;
          return (
            <div
              key={d.month}
              className="relative flex h-full flex-1 flex-col items-center justify-end"
              title={`${d.month}: ${BRL.format(d.amount)} em proventos${emCurso ? ' (mês em curso)' : ''}`}
            >
              {d.amount > 0 && (
                <span className="mb-0.5 mono text-[9.5px] text-ink-3">{compacto(d.amount)}</span>
              )}
              <span
                className="w-full max-w-[28px] bg-income transition-[height] duration-200"
                style={{ height: h, opacity: emCurso ? 0.4 : 1 }}
              />
            </div>
          );
        })}
      </div>
      <Rotulos months={data.map((d) => d.month)} />
    </div>
  );
}

/**
 * Aplicado × resgatado, mês a mês.
 *
 * Os proventos ficam de fora da altura e entram só no título da barra: eles
 * têm gráfico próprio, e aqui a pergunta é outra — em que mês o dinheiro
 * entrou na carteira e em que mês ele saiu.
 */
export function FlowBars({
  data,
  height = 110,
}: {
  data: { month: string; contributed: number; redeemed: number; income: number }[];
  height?: number;
}) {
  const max = Math.max(...data.flatMap((d) => [d.contributed, d.redeemed]), 1) * 1.2;

  const barra = (v: number, cor: string) => (
    <span className="flex h-full w-full max-w-[14px] flex-col items-center justify-end">
      {v > 0 && <span className="mb-0.5 mono text-[9px] leading-none text-ink-3">{compacto(v)}</span>}
      <span className={`w-full ${cor}`} style={{ height: v > 0 ? Math.max((v / max) * height, 2) : 0 }} />
    </span>
  );

  return (
    <div className="space-y-1.5">
      <div className="flex items-end gap-1.5" style={{ height }}>
        {data.map((d) => (
          <div
            key={d.month}
            className="flex h-full flex-1 items-end justify-center gap-[3px]"
            title={
              `${d.month}: aplicado ${BRL.format(d.contributed)} · ` +
              `resgatado ou vendido ${BRL.format(d.redeemed)} · proventos ${BRL.format(d.income)}`
            }
          >
            {barra(d.contributed, 'bg-savings')}
            {barra(d.redeemed, 'bg-warn')}
          </div>
        ))}
      </div>
      <Rotulos months={data.map((d) => d.month)} />
    </div>
  );
}
