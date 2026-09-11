/**
 * Projeção — o que vem pela frente, e o quanto dá para confiar nisso.
 *
 * A tela tem duas metades que se sustentam:
 *
 *   projeção  quanto entra, quanto sai e quanto sobra em cada mês à frente,
 *             com a parte já contratada em parcelas destacada.
 *   placar    o que ela disse dos meses que já fecharam, ao lado do que de
 *             fato aconteceu. Sem isto a projeção é um número sem currículo:
 *             ninguém sabe se costuma acertar, e ninguém pode corrigi-la de
 *             cabeça. Com isto, "sobra R$ 900" passa a ser lido junto com
 *             "ela costuma errar 18% para baixo".
 *
 * O histórico dos meses fechados vem reconstruído (o app não guardava as
 * projeções antigas — passou a guardar agora). A reconstrução é honesta quanto
 * ao que se sabia na data, mas é reconstrução, e a tela diz isso na cara.
 */
import { Fragment, useEffect, useState } from 'react';
import {
  api, BRL, MONTHS_SHORT,
  type ProjectedMonth, type ProjectionCheck, type ProjectionScore, type Verdict,
} from '../api.ts';
import { Badge, Card, Empty, ErrorBox, Skeleton } from '../components/ui.tsx';
import { Metric } from '../components/MetricStrip.tsx';
import ProjectionChart, { type ProjectionPoint } from '../components/ProjectionChart.tsx';
import { MODE_HELP, useAppState } from '../AppState.tsx';

const key = (year: number, month: number) => `${year}-${String(month).padStart(2, '0')}`;
const label = (year: number, month: number) => `${MONTHS_SHORT[month - 1]}/${String(year).slice(2)}`;
const labelOf = (chave: string) => {
  const [y, m] = chave.split('-').map(Number) as [number, number];
  return label(y, m);
};

/** Percentual com sinal, sem casa decimal: o erro é grosso, não fino. */
const signedPct = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v * 100).toFixed(0)}%`;

const VERDICT_TONE: Record<Verdict, 'income' | 'warn' | 'expense'> = {
  acertou: 'income',
  quase: 'warn',
  errou: 'expense',
};

/** Quantos meses fechados entram no gráfico à esquerda do "hoje". */
const PASSADO = 6;

export default function Projection() {
  const { mode } = useAppState();
  const [months, setMonths] = useState(6);
  const [data, setData] = useState<ProjectedMonth[] | null>(null);
  const [score, setScore] = useState<ProjectionScore | null>(null);
  const [scoreErro, setScoreErro] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openMonth, setOpenMonth] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    api.projection(months, mode).then((r) => setData(r.months)).catch((e) => setError(e.message));
  }, [months, mode]);

  useEffect(() => {
    // O placar não depende do horizonte escolhido: é sempre sobre o passado.
    setScoreErro(null);
    api
      .projectionHistory(mode)
      .then(setScore)
      .catch((e) => setScoreErro(e instanceof Error ? e.message : String(e)));
  }, [mode]);

  /*
   * Um mês só é selecionado num lugar, mas aparece em três — gráfico, placar e
   * detalhe. Clicar na coluna do gráfico sem levar a tela até a linha
   * correspondente faria a seleção parecer que não fez nada. `nearest` porque
   * rolar uma linha que já está à vista é gratuito e irritante.
   */
  useEffect(() => {
    if (!openMonth) return;
    const alvo =
      document.getElementById(`mes-${openMonth}`) ?? document.getElementById(`placar-${openMonth}`);
    alvo?.scrollIntoView({ block: 'nearest' });
  }, [openMonth]);

  if (error) return <ErrorBox message={error} />;
  if (!data) return <Skeleton className="h-72" />;

  const totalCommitted = data.reduce((sum, m) => sum + m.committed, 0);
  const negativeMonths = data.filter((m) => m.balance < 0);
  const sobraTotal = data.reduce((sum, m) => sum + m.balance, 0);

  const checks = new Map((score?.checks ?? []).map((c) => [c.month, c]));
  const pontos: ProjectionPoint[] = [
    ...(score?.actuals ?? []).slice(-PASSADO).map((a) => {
      const [y, m] = a.month.split('-').map(Number) as [number, number];
      const c = checks.get(a.month);
      return {
        key: a.month,
        year: y,
        month: m,
        future: false,
        income: a.income,
        expense: a.expense,
        committed: 0,
        savings: a.savings,
        balance: a.balance,
        forecast: c ? { expense: c.projected.expense, errorPct: c.errorPct, verdict: c.verdict } : null,
      };
    }),
    ...data.map((m) => ({
      key: key(m.year, m.month),
      year: m.year,
      month: m.month,
      future: true,
      income: m.income,
      expense: m.expense,
      committed: m.committed,
      savings: m.savings,
      balance: m.balance,
      forecast: null,
    })),
  ];

  const resumo = score?.summary;

  return (
    <div className="space-y-5">
      <div className="grid border border-line bg-surface sm:grid-cols-2 xl:grid-cols-4">
        <Metric
          label={`Sobra em ${months} meses`}
          value={BRL.format(sobraTotal)}
          tone={sobraTotal < 0 ? 'expense' : 'income'}
          sub={
            resumo && resumo.months >= 3 && Math.abs(resumo.bias) > 0.05
              ? `A projeção costuma errar ${resumo.bias > 0 ? 'para baixo' : 'para cima'} — leia com folga.`
              : 'Receitas menos despesas e poupança, somando os meses.'
          }
        />
        <Metric
          label="Já contratado"
          value={BRL.format(totalCommitted)}
          tone="warn"
          fill={data.reduce((s, m) => s + m.expense, 0) > 0
            ? totalCommitted / data.reduce((s, m) => s + m.expense, 0)
            : 0}
          sub={`${((totalCommitted / Math.max(data.reduce((s, m) => s + m.expense, 0), 1)) * 100).toFixed(0)}% da despesa projetada já é parcela assinada`}
        />
        <Metric
          label="Meses no vermelho"
          value={String(negativeMonths.length)}
          tone={negativeMonths.length > 0 ? 'expense' : 'income'}
          sub={
            negativeMonths.length > 0
              ? negativeMonths.map((m) => label(m.year, m.month)).join(', ')
              : 'Nenhum mês projetado fecha negativo'
          }
        />
        <Metric
          label="Placar da projeção"
          value={resumo && resumo.months > 0 ? `${resumo.acertou}/${resumo.months}` : '—'}
          tone={resumo && resumo.months > 0 && resumo.acertou * 2 >= resumo.months ? 'income' : 'neutral'}
          emphasis
          sub={
            resumo && resumo.months > 0
              ? `Meses fechados dentro de 10% · erro típico ${(resumo.typicalError * 100).toFixed(0)}%`
              : 'O primeiro veredito sai quando um mês projetado fechar'
          }
        />
      </div>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <div className="inline-flex divide-x divide-line-strong border border-line-strong">
          {[3, 6, 12, 18].map((n) => (
            <button
              key={n}
              onClick={() => setMonths(n)}
              aria-pressed={months === n}
              className={`cursor-pointer px-3 py-1.5 text-[12px] transition-colors duration-100 ${
                months === n
                  ? 'bg-accent font-semibold text-accent-ink'
                  : 'text-ink-2 hover:bg-surface-2 hover:text-ink'
              }`}
            >
              {n} meses
            </button>
          ))}
        </div>
        <p className="max-w-[68ch] text-xs text-ink-3">
          Projeção = o maior valor entre o que você planejou e o que já está contratado em parcelas.{' '}
          {MODE_HELP[mode]}
        </p>
      </div>

      <Card title="Realizado e projetado" bodyClass="px-4 pb-4 pt-5 sm:px-5">
        <ProjectionChart
          data={pontos}
          selected={openMonth}
          onSelect={(k) => setOpenMonth((atual) => (atual === k ? null : k))}
        />
      </Card>

      <Card
        title="Placar da projeção"
        action={
          resumo && resumo.months > 0 ? (
            <span className="text-[11px] text-ink-3">
              desde {labelOf(resumo.since ?? '')} · veredito sobre a despesa do mês
            </span>
          ) : null
        }
        bodyClass="p-0"
      >
        <Placar score={score} erro={scoreErro} selected={openMonth} />
      </Card>

      <Card title="Detalhe por mês" bodyClass="p-0">
        {data.length === 0 ? (
          <Empty>Sem dados para projetar.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line text-left text-[10.5px] uppercase tracking-[0.09em] text-ink-3">
                  <th className="py-2 pl-4 pr-3 font-semibold sm:pl-5">Mês</th>
                  <th className="py-2 pr-3 text-right font-semibold">Receitas</th>
                  <th className="py-2 pr-3 text-right font-semibold">Despesas</th>
                  <th className="py-2 pr-3 text-right font-semibold">Parcelas</th>
                  <th className="py-2 pr-3 text-right font-semibold">Poupança</th>
                  <th className="py-2 pr-3 text-right font-semibold">Sobra</th>
                  <th className="py-2 pr-4 font-semibold sm:pr-5"></th>
                </tr>
              </thead>
              <tbody>
                {data.map((m) => {
                  const k = key(m.year, m.month);
                  const isOpen = openMonth === k;
                  return (
                    <Fragment key={k}>
                      <tr
                        id={`mes-${k}`}
                        className={`border-b border-line/60 ${isOpen ? 'bg-accent/[0.06]' : ''}`}
                      >
                        <td className="whitespace-nowrap py-2 pl-4 pr-3 font-medium sm:pl-5">
                          {label(m.year, m.month)}
                        </td>
                        {/* 13º e férias entram na receita do mês em que caem.
                            Sem eles, novembro e dezembro apareciam como meses
                            comuns — e a diferença é de milhares de reais. */}
                        <td className="py-2 pr-3 text-right mono text-income">
                          {BRL.format(m.income)}
                          {m.extraIncome.length > 0 && (
                            <span
                              className="ml-1.5 bg-income-soft px-1 text-[10px] text-income"
                              title={m.extraIncome
                                .map((e) => `${e.label}: ${BRL.format(e.amount)}`)
                                .join(' · ')}
                            >
                              +{m.extraIncome.length === 1 ? m.extraIncome[0]!.label.split('—')[0]!.trim() : 'extras'}
                            </span>
                          )}
                        </td>
                        <td className="py-2 pr-3 text-right mono">{BRL.format(m.expense)}</td>
                        <td className="py-2 pr-3 text-right mono text-warn">
                          {m.committed > 0 ? BRL.format(m.committed) : '—'}
                        </td>
                        <td className="py-2 pr-3 text-right mono text-ink-3">
                          {m.savings > 0 ? BRL.format(m.savings) : '—'}
                        </td>
                        <td
                          className={`py-2 pr-3 text-right mono font-semibold ${
                            m.balance < 0 ? 'text-expense' : 'text-income'
                          }`}
                        >
                          {BRL.format(m.balance)}
                        </td>
                        <td className="py-2 pr-4 text-right sm:pr-5">
                          <button
                            onClick={() => setOpenMonth(isOpen ? null : k)}
                            className="cursor-pointer text-xs text-ink-3 underline decoration-dotted hover:text-ink"
                          >
                            {isOpen ? 'fechar' : 'detalhar'}
                          </button>
                        </td>
                      </tr>
                      {isOpen && (
                        <tr className="bg-surface-2">
                          <td colSpan={7} className="px-4 py-3 sm:px-5">
                            <table className="w-full text-xs">
                              <thead>
                                <tr className="border-b border-line text-left text-ink-3">
                                  <th className="py-1.5 font-medium">Categoria</th>
                                  <th className="py-1.5 text-right font-medium">Orçado</th>
                                  <th className="py-1.5 text-right font-medium">Média 3 meses</th>
                                  <th className="py-1.5 text-right font-medium">Contratado</th>
                                  <th className="py-1.5 text-right font-medium">Projetado</th>
                                </tr>
                              </thead>
                              <tbody>
                                {m.categories.map((c) => (
                                  <tr
                                    key={`${k}-${c.categoryId}`}
                                    className="border-b border-line last:border-0"
                                  >
                                    <td className="py-1.5">
                                      {c.categoryName}
                                      {c.overCommitted && (
                                        <span className="ml-2 bg-warn-soft px-1.5 py-0.5 text-[10px] text-warn">
                                          parcela acima do plano
                                        </span>
                                      )}
                                    </td>
                                    <td className="py-1.5 text-right mono text-ink-3">
                                      {c.budget > 0 ? BRL.format(c.budget) : '—'}
                                    </td>
                                    <td className="py-1.5 text-right mono text-ink-3">
                                      {c.baseline > 0 ? BRL.format(c.baseline) : '—'}
                                    </td>
                                    <td className="py-1.5 text-right mono text-warn">
                                      {c.committed > 0 ? BRL.format(c.committed) : '—'}
                                    </td>
                                    <td className="py-1.5 text-right mono font-medium">
                                      {BRL.format(c.projected)}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <div className="border border-line bg-surface px-5 py-4 text-sm leading-relaxed text-ink-2">
        <strong className="text-ink">Como ler.</strong> Para cada categoria, o projetado é o
        <em> maior</em> valor entre o planejado (seu orçamento, ou a média dos últimos 3 meses quando não há
        orçamento) e o que já está contratado em parcelas — nunca a soma, porque a média dos meses passados já
        inclui as parcelas daqueles meses. Onde a etiqueta <em>parcela acima do plano</em> aparece, o
        compromisso já assinado passou do que você planejou gastar. No placar, o veredito olha só a{' '}
        <em>despesa</em>: é o que a projeção calcula. A receita é o seu orçamento repetido, e nos meses
        reconstruídos ela ainda não sabia do 13º e das férias — por isso a sobra aparece para leitura, sem nota.
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * O placar
 * ------------------------------------------------------------------ */

function Placar({
  score,
  erro,
  selected,
}: {
  score: ProjectionScore | null;
  erro: string | null;
  selected: string | null;
}) {
  // Um servidor antigo não conhece a rota do placar. Dizer isso é melhor do que
  // deixar um esqueleto girando para sempre.
  if (erro) {
    return (
      <Empty title="Não deu para carregar o placar">
        {erro} — se o servidor estiver rodando desde antes desta tela existir, reinicie-o.
      </Empty>
    );
  }
  if (!score) return <div className="p-5"><Skeleton className="h-24" /></div>;

  const { summary: s, checks } = score;

  if (s.months === 0) {
    return (
      <Empty title="Ainda não há mês fechado para julgar">
        A partir de agora cada projeção fica guardada com a data em que foi feita. Quando o mês projetado
        fechar, ele aparece aqui com o que a projeção dizia ao lado do que aconteceu.
      </Empty>
    );
  }

  const maiorErro = Math.max(...checks.map((c) => Math.abs(c.errorPct)), 0.2);
  const recentes = [...checks].reverse();

  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 border-b border-line px-4 py-3.5 sm:px-5">
        <Contador n={s.acertou} total={s.months} label="acertou" tone="income" />
        <Contador n={s.quase} total={s.months} label="quase" tone="warn" />
        <Contador n={s.errou} total={s.months} label="errou" tone="expense" />

        <p className="max-w-[52ch] text-[12px] leading-relaxed text-ink-2">
          Erro típico de <span className="mono font-semibold">{(s.typicalError * 100).toFixed(0)}%</span> na
          despesa do mês.{' '}
          {Math.abs(s.bias) > 0.05 ? (
            <>
              E ele tem lado: a projeção erra{' '}
              <strong className={s.bias > 0 ? 'text-expense' : 'text-income'}>
                {s.bias > 0 ? 'para baixo' : 'para cima'}
              </strong>{' '}
              — na média, o mês fecha{' '}
              <span className="mono">{signedPct(s.bias)}</span>{' '}
              {s.bias > 0 ? 'acima' : 'abaixo'} do projetado.
            </>
          ) : (
            'Sem viés claro para cima ou para baixo.'
          )}
        </p>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line text-left text-[10.5px] uppercase tracking-[0.09em] text-ink-3">
              <th className="py-2 pl-4 pr-3 font-semibold sm:pl-5">Mês</th>
              <th className="py-2 pr-3 font-semibold">Veredito</th>
              <th className="py-2 pr-3 text-right font-semibold">Projetou</th>
              <th className="py-2 pr-3 text-right font-semibold">Gastou</th>
              <th className="py-2 pr-3 font-semibold">Erro</th>
              <th className="py-2 pr-4 text-right font-semibold sm:pr-5">Origem</th>
            </tr>
          </thead>
          <tbody>
            {recentes.map((c) => (
              <Linha key={c.month} check={c} maior={maiorErro} selected={selected === c.month} />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Contador({
  n,
  total,
  label: nome,
  tone,
}: {
  n: number;
  total: number;
  label: string;
  tone: 'income' | 'warn' | 'expense';
}) {
  const cor = { income: 'text-income', warn: 'text-warn', expense: 'text-expense' }[tone];
  const barra = { income: 'bg-income', warn: 'bg-warn', expense: 'bg-expense' }[tone];
  return (
    <div className="min-w-[86px]">
      <div className={`text-[22px] font-semibold leading-none mono ${cor}`}>{n}</div>
      <div className="mt-1 text-[11px] text-ink-3">{nome}</div>
      <div className="mt-1.5 h-[3px] w-full bg-line">
        <div className={`h-full ${barra}`} style={{ width: `${(n / Math.max(total, 1)) * 100}%` }} />
      </div>
    </div>
  );
}

/**
 * Uma linha do placar. A barra do erro sai do centro: à direita ele gastou
 * mais do que a projeção dizia, à esquerda gastou menos. Duas colunas de
 * número não dizem "para que lado" tão rápido quanto isso.
 */
function Linha({
  check: c,
  maior,
  selected,
}: {
  check: ProjectionCheck;
  maior: number;
  selected: boolean;
}) {
  const frac = Math.min(Math.abs(c.errorPct) / maior, 1);
  const paraCima = c.errorPct > 0;
  const cor = { acertou: 'bg-income', quase: 'bg-warn', errou: 'bg-expense' }[c.verdict];

  return (
    <tr
      id={`placar-${c.month}`}
      className={`border-b border-line/60 last:border-0 ${selected ? 'bg-accent/[0.06]' : ''}`}
    >
      <td className="whitespace-nowrap py-2 pl-4 pr-3 font-medium sm:pl-5">{labelOf(c.month)}</td>
      <td className="py-2 pr-3">
        <Badge tone={VERDICT_TONE[c.verdict]}>{c.verdict}</Badge>
      </td>
      <td className="py-2 pr-3 text-right mono text-ink-3">{BRL.format(c.projected.expense)}</td>
      <td className="py-2 pr-3 text-right mono">{BRL.format(c.actual.expense)}</td>
      <td className="py-2 pr-3">
        <div className="flex items-center gap-2">
          <div className="relative h-[7px] min-w-[80px] flex-1 bg-surface-2">
            <span aria-hidden className="absolute inset-y-0 left-1/2 w-px bg-line-strong" />
            <span
              className={`absolute inset-y-0 ${cor}`}
              style={{
                width: `${(frac * 100) / 2}%`,
                left: paraCima ? '50%' : undefined,
                right: paraCima ? undefined : '50%',
              }}
            />
          </div>
          <span
            className={`w-[52px] shrink-0 text-right mono text-[12px] ${
              paraCima ? 'text-expense' : 'text-income'
            }`}
            title={`Realizado ${paraCima ? 'acima' : 'abaixo'} do projetado em ${BRL.format(Math.abs(c.delta.expense))}`}
          >
            {signedPct(c.errorPct)}
          </span>
        </div>
      </td>
      <td className="py-2 pr-4 text-right sm:pr-5">
        {c.source === 'live' ? (
          <span
            className="text-[11px] text-ink-3"
            title={`Projeção gravada em ${c.madeOn}, ${c.lead} ${c.lead === 1 ? 'mês' : 'meses'} antes do mês começar.`}
          >
            previsão
          </span>
        ) : (
          <span
            className="text-[11px] text-ink-3/80 underline decoration-dotted"
            title={`Reconstruída com o que existia até ${c.madeOn}: parcela só entra se a compra já tinha acontecido. O orçamento, porém, é lido como está hoje.`}
          >
            reconstruído
          </span>
        )}
      </td>
    </tr>
  );
}
