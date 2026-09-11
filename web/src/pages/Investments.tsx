/**
 * Carteira.
 *
 * Três perguntas, nesta ordem: quanto eu tenho, quanto isso me pagou, e o que
 * aconteceu com o dinheiro. O retrato (posições) vem do Pluggy a cada
 * atualização; o que aconteceu (provento, aplicação, resgate, venda) vem das
 * movimentações por ativo, que ficam guardadas mesmo depois que a posição zera
 * — um FII vendido em julho continua mostrando o que pagou antes de sair.
 *
 * Duas coisas que esta tela não faz, e não por esquecimento:
 *
 *   - Não sugere compra, venda ou realocação. Recomendação de produto
 *     financeiro exige habilitação que nem eu nem este app temos.
 *   - Não calcula lucro de ação e FII. O Pluggy não devolve o preço pago em
 *     renda variável, e um resultado sobre custo inventado engana mais do que
 *     informa. Renda fixa é diferente: aplicação e resgate vêm com valor, e o
 *     rendimento sai por subtração, sem estimativa.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Check, RefreshCw, X } from 'lucide-react';
import { api, BRL, BRL_CENTS, formatDate, MONTHS_SHORT, type Portfolio, type Position } from '../api.ts';
import { Button, Empty, ErrorBox, Input, Skeleton, useToast } from '../components/ui.tsx';
import { Metric, pct } from '../components/MetricStrip.tsx';
import { FlowBars, IncomeBars } from '../components/PortfolioCharts.tsx';

/** "2026-07-30" → "30/jul". */
function diaMes(iso: string): string {
  return `${iso.slice(8, 10)}/${MONTHS_SHORT[Number(iso.slice(5, 7)) - 1] ?? ''}`;
}

/** "2025-09-12" → "set/25". */
function mesAno(iso: string): string {
  return `${MONTHS_SHORT[Number(iso.slice(5, 7)) - 1] ?? ''}/${iso.slice(2, 4)}`;
}

export default function Investments() {
  const toast = useToast();
  const [data, setData] = useState<Portfolio | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [atualizando, setAtualizando] = useState(false);

  const carregar = () =>
    api
      .investments()
      .then(setData)
      .catch((e) => setError(e.message));

  useEffect(() => {
    carregar();
  }, []);

  /*
   * Atualiza só a carteira. Antes o botão rodava a sincronização inteira —
   * extrato de sete contas, regras, pareamento — para responder uma pergunta
   * sobre meia dúzia de papéis.
   */
  async function atualizar() {
    setAtualizando(true);
    setError(null);
    try {
      const r = await api.investmentsRefresh();
      await carregar();
      toast.push(`Carteira atualizada — ${r.positions} posições consultadas no banco.`, 'success');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setAtualizando(false);
    }
  }

  if (error) return <ErrorBox message={error} onRetry={carregar} />;
  if (!data) return <Skeleton className="h-64" />;

  if (data.positions === 0 && !data.movementsSince) {
    return (
      <Empty title="Nenhuma posição encontrada">
        As conexões atuais não devolveram investimentos. Se você tem carteira no banco
        conectado, atualize — o Pluggy só traz o que o banco autoriza.
      </Empty>
    );
  }

  const { income, fixedIncome, sales } = data;
  const desde = data.movementsSince ? mesAno(data.movementsSince) : null;

  return (
    <div className="space-y-5">
      {/* ---- Resumo ---------------------------------------------------- */}
      <div className="grid border border-line bg-surface sm:grid-cols-2 lg:grid-cols-4">
        <Metric
          label="Patrimônio investido"
          value={BRL_CENTS.format(data.total)}
          tone="savings"
          sub={`${data.positions} ${data.positions === 1 ? 'posição' : 'posições'}${
            data.oldestQuote ? ` · cotação de ${diaMes(data.oldestQuote)}` : ''
          }`}
        />
        <Metric
          label="Proventos · 12 meses"
          value={BRL_CENTS.format(income.total12m)}
          tone="income"
          sub={`${BRL_CENTS.format(income.monthlyAverage)}/mês em média · ${income.payments12m} pagamentos`}
        />
        {/* Só aplicações já resgatadas: rendimento de aplicação aberta é
            marcação, não dinheiro que voltou. */}
        <Metric
          label="Renda fixa rendeu"
          value={BRL_CENTS.format(fixedIncome.earned)}
          tone="income"
          sub={
            fixedIncome.applied > 0
              ? `sobre ${BRL.format(fixedIncome.applied)} aplicados e resgatados · ${pct(
                  fixedIncome.earned / fixedIncome.applied,
                )}`
              : 'nenhuma aplicação resgatada ainda'
          }
        />
        <Metric
          label="Vendido · 12 meses"
          value={BRL_CENTS.format(sales.total12m)}
          tone="warn"
          sub={
            sales.items.length > 0
              ? `${sales.items.length} ${sales.items.length === 1 ? 'venda' : 'vendas'} · patrimônio virando caixa, não renda`
              : 'nenhuma venda de renda variável'
          }
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-ink-3">
          O app mostra o que você tem e o que aconteceu com ele — não sugere compra, venda ou
          realocação.{desde && ` Movimentações registradas desde ${desde}.`}
        </p>
        <Button variant="ghost" size="sm" onClick={atualizar} disabled={atualizando}>
          <RefreshCw className={`size-3.5 ${atualizando ? 'animate-spin' : ''}`} aria-hidden />
          {atualizando ? 'Atualizando…' : 'Atualizar carteira'}
        </Button>
      </div>

      {/* ---- Proventos ------------------------------------------------- */}
      <Bloco
        titulo="Proventos · últimos 12 meses"
        direita={
          <span className="mono text-[13px] font-semibold text-income">{BRL_CENTS.format(income.total12m)}</span>
        }
      >
        <div className="grid xl:grid-cols-[minmax(0,1fr)_minmax(0,460px)]">
          <div className="border-line p-4 xl:border-r">
            <IncomeBars data={income.monthly} average={income.monthlyAverage} />
            <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-ink-3">
              <span className="inline-flex items-center gap-1.5">
                <span aria-hidden className="size-2 bg-income" /> provento no mês
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span aria-hidden className="w-3 border-t border-dashed border-ink-3" /> média de{' '}
                <span className="mono text-ink-2">{BRL_CENTS.format(income.monthlyAverage)}</span>/mês
              </span>
            </p>
          </div>

          {income.byAsset.length === 0 ? (
            <div className="p-4">
              <Empty>Nenhum provento nos últimos 12 meses.</Empty>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-line text-left text-[11px] uppercase tracking-wide text-ink-3">
                    <th className="px-4 py-1.5 font-medium">Ativo</th>
                    <th className="px-3 py-1.5 text-right font-medium">Pagtos.</th>
                    <th className="px-3 py-1.5 text-right font-medium">Média</th>
                    <th className="px-4 py-1.5 text-right font-medium">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {income.byAsset.map((a) => {
                    const fatia = income.total12m > 0 ? a.total / income.total12m : 0;
                    return (
                      <tr
                        key={a.code}
                        className={`border-b border-line/60 last:border-0 ${a.active ? '' : 'text-ink-3'}`}
                        title={`Último pagamento em ${formatDate(a.last)}`}
                      >
                        <td className="px-4 py-1.5">
                          <span className="flex items-center gap-2">
                            <span className="mono text-[13px] font-semibold">{a.code}</span>
                            {!a.active && (
                              <span className="rounded-[var(--radius-control)] border border-line-strong px-1 text-[10px] text-ink-3">
                                vendido
                              </span>
                            )}
                          </span>
                          <span className="block text-[11px] text-ink-3">{a.classLabel}</span>
                        </td>
                        <td className="px-3 py-1.5 text-right mono text-[12px] text-ink-2">{a.payments}×</td>
                        <td className="px-3 py-1.5 text-right mono text-[12px] text-ink-2">
                          {BRL_CENTS.format(a.average)}
                        </td>
                        <td className="px-4 py-1.5 text-right">
                          <span className="mono text-[12.5px] font-semibold">{BRL_CENTS.format(a.total)}</span>
                          <span aria-hidden className="mt-1 ml-auto block h-[3px] w-20 bg-surface-2">
                            <span
                              className={`block h-full ${a.active ? 'bg-income' : 'bg-ink-3/60'}`}
                              style={{ width: `${fatia * 100}%` }}
                            />
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Bloco>

      {/* ---- Movimentações --------------------------------------------- */}
      <Bloco
        titulo="Movimentações · aplicado e resgatado por mês"
        direita={
          <span className="flex items-center gap-3 text-[11px] text-ink-3">
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden className="size-2 bg-savings" /> aplicado
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden className="size-2 bg-warn" /> resgatado ou vendido
            </span>
          </span>
        }
        rodape={
          <>
            O Pluggy registra compra só de renda fixa — ações e FIIs aparecem aqui quando são
            vendidos, não quando foram comprados. Os proventos têm gráfico próprio acima; aqui eles
            aparecem só no detalhe de cada mês.
          </>
        }
      >
        <div className="p-4">
          <FlowBars data={data.flows} />
        </div>
      </Bloco>

      {/* ---- Posições -------------------------------------------------- */}
      <Bloco
        titulo="Posições abertas"
        direita={<CaixinhaEditor current={data.caixinha} onSaved={carregar} />}
      >
        {data.positions === 0 ? (
          <div className="p-4">
            <Empty>Nenhuma posição aberta hoje — tudo foi vendido ou resgatado.</Empty>
          </div>
        ) : (
          <>
            {/* A composição numa barra só: seis linhas de percentual não dizem
                "75% está em FII" tão rápido quanto uma faixa. */}
            <div className="space-y-2 border-b border-line px-4 py-3">
              <div className="flex h-2.5 gap-px overflow-hidden">
                {data.groups.map((g, i) => (
                  <span
                    key={g.key}
                    title={`${g.label}: ${BRL.format(g.total)} (${pct(g.share)})`}
                    className={g.variable ? 'bg-warn' : 'bg-income'}
                    style={{ flexGrow: g.total, opacity: 1 - i * 0.2 }}
                  />
                ))}
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-ink-3">
                {data.groups.map((g, i) => (
                  <span key={g.key} className="inline-flex items-center gap-1.5">
                    <span
                      aria-hidden
                      className={`size-2 ${g.variable ? 'bg-warn' : 'bg-income'}`}
                      style={{ opacity: 1 - i * 0.2 }}
                    />
                    {g.label}
                    <span className="mono text-ink-2">{BRL.format(g.total)}</span>
                    <span className="mono">{pct(g.share)}</span>
                  </span>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[40rem] text-sm">
                <thead>
                  <tr className="border-b border-line text-left text-[11px] uppercase tracking-wide text-ink-3">
                    <th className="px-4 py-1.5 font-medium">Papel</th>
                    <th className="px-3 py-1.5 font-medium">Classe</th>
                    <th className="px-3 py-1.5 text-right font-medium">Qtd.</th>
                    <th className="px-3 py-1.5 text-right font-medium">Cotação</th>
                    <th className="px-3 py-1.5 text-right font-medium">Valor</th>
                    <th className="px-3 py-1.5 text-right font-medium">Proventos 12m</th>
                    <th className="px-4 py-1.5 text-right font-medium">Peso</th>
                  </tr>
                </thead>
                <tbody>
                  {data.groups.flatMap((g) =>
                    g.positions.map((p) => (
                      <Linha key={p.id} p={p} classe={g.label} variable={g.variable} total={data.total} />
                    )),
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Bloco>

      {/* ---- Renda fixa ------------------------------------------------ */}
      {fixedIncome.items.length > 0 && (
        <Bloco
          titulo="Renda fixa · aplicação por aplicação"
          direita={
            <span className="mono text-[13px] font-semibold text-income">
              +{BRL_CENTS.format(fixedIncome.earned)}
            </span>
          }
          rodape={
            <>
              O percentual é o do período, sem anualizar: 0,1% em dois dias não vira 20% ao ano,
              porque o dinheiro não ficou o ano aplicado. Aplicação ainda aberta não entra no total —
              rendimento só vira dinheiro quando é resgatado.
            </>
          }
        >
          <div className="overflow-x-auto">
            <table className="w-full min-w-[44rem] text-sm">
              <thead>
                <tr className="border-b border-line text-left text-[11px] uppercase tracking-wide text-ink-3">
                  <th className="px-4 py-1.5 font-medium">Aplicação</th>
                  <th className="px-3 py-1.5 font-medium">Período</th>
                  <th className="px-3 py-1.5 text-right font-medium">Dias</th>
                  <th className="px-3 py-1.5 text-right font-medium">Aplicado</th>
                  <th className="px-3 py-1.5 text-right font-medium">Resgatado</th>
                  <th className="px-3 py-1.5 text-right font-medium">Rendeu</th>
                  <th className="px-4 py-1.5 text-right font-medium">No período</th>
                </tr>
              </thead>
              <tbody>
                {fixedIncome.items.map((i) => (
                  <tr key={i.id} className="border-b border-line/60 last:border-0">
                    <td className="px-4 py-1.5 text-[13px]">{i.name}</td>
                    <td className="px-3 py-1.5 mono text-[12px] text-ink-2">
                      {diaMes(i.firstDate)}
                      {!i.open && <span className="text-ink-3"> → {diaMes(i.lastDate)}</span>}
                    </td>
                    <td className="px-3 py-1.5 text-right mono text-[12px] text-ink-3">{i.open ? '—' : i.days}</td>
                    <td className="px-3 py-1.5 text-right mono text-[12.5px]">{BRL_CENTS.format(i.applied)}</td>
                    <td className="px-3 py-1.5 text-right mono text-[12.5px] text-ink-2">
                      {i.open ? '—' : BRL_CENTS.format(i.redeemed)}
                    </td>
                    <td className="px-3 py-1.5 text-right mono text-[12.5px] font-semibold text-income">
                      {i.earned === null ? (
                        <span className="font-normal text-ink-3">rendendo</span>
                      ) : (
                        `+${BRL_CENTS.format(i.earned)}`
                      )}
                    </td>
                    <td className="px-4 py-1.5 text-right mono text-[11.5px] text-ink-3">
                      {i.earned === null || i.applied === 0
                        ? '—'
                        : `${((i.earned / i.applied) * 100).toFixed(2).replace('.', ',')}%`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Bloco>
      )}

      {/* ---- Encerradas ------------------------------------------------ */}
      {data.closedPositions.length > 0 && (
        <Bloco
          titulo="Posições encerradas"
          direita={<span className="text-[11px] text-ink-3">o que cada uma pagou antes de sair</span>}
          rodape={
            <>
              O preço de compra não vem do Pluggy, então o app não diz se a venda deu lucro — só o
              que entrou na conta{desde ? `, desde ${desde}` : ''}.
            </>
          }
        >
          <div className="overflow-x-auto">
            <table className="w-full min-w-[36rem] text-sm">
              <thead>
                <tr className="border-b border-line text-left text-[11px] uppercase tracking-wide text-ink-3">
                  <th className="px-4 py-1.5 font-medium">Papel</th>
                  <th className="px-3 py-1.5 font-medium">Classe</th>
                  <th className="px-3 py-1.5 text-right font-medium">Proventos recebidos</th>
                  <th className="px-3 py-1.5 text-right font-medium">Vendido por</th>
                  <th className="px-4 py-1.5 text-right font-medium">Vendida em</th>
                </tr>
              </thead>
              <tbody>
                {data.closedPositions.map((c) => (
                  <tr
                    key={c.code}
                    className="border-b border-line/60 last:border-0"
                    title={c.lastDate ? `Último movimento em ${formatDate(c.lastDate)}` : undefined}
                  >
                    <td className="px-4 py-1.5 mono text-[13px] font-semibold">{c.code}</td>
                    <td className="px-3 py-1.5 text-[12px] text-ink-3">{c.classLabel}</td>
                    <td className="px-3 py-1.5 text-right mono text-[12.5px] text-income">
                      {c.income > 0 ? BRL_CENTS.format(c.income) : '—'}
                    </td>
                    <td className="px-3 py-1.5 text-right mono text-[12.5px]">
                      {c.sold > 0 ? BRL_CENTS.format(c.sold) : '—'}
                    </td>
                    <td className="px-4 py-1.5 text-right mono text-[12px] text-ink-3">
                      {c.soldDate ? formatDate(c.soldDate) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Bloco>
      )}

      <p className="border-t border-line pt-3 text-xs leading-relaxed text-ink-3">
        Renda variável não é reserva de emergência: o dia em que você precisa sacar pode ser
        justamente o dia em que o papel está no fundo. A reserva, em Metas, continua sendo uma conta
        à parte — e é você quem informa o valor dela.
      </p>
    </div>
  );
}

/**
 * Um bloco da página: cabeçalho de 11px em caixa alta, linha de 1px e, quando
 * precisa, uma nota de rodapé que diz de onde o número vem.
 */
function Bloco({
  titulo,
  direita,
  rodape,
  children,
}: {
  titulo: string;
  direita?: ReactNode;
  rodape?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="border border-line bg-surface">
      <header className="flex min-h-[38px] flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-line px-4 py-1.5">
        <h2 className="eyebrow">{titulo}</h2>
        {direita}
      </header>
      {children}
      {rodape && (
        <p className="border-t border-line px-4 py-2 text-[11px] leading-relaxed text-ink-3">{rodape}</p>
      )}
    </section>
  );
}

function Linha({
  p,
  classe,
  variable,
  total,
}: {
  p: Position;
  classe: string;
  variable: boolean;
  total: number;
}) {
  const peso = total > 0 ? p.balance / total : 0;

  return (
    <tr className="border-b border-line/60 last:border-0">
      <td className="px-4 py-1.5">
        <span className="block mono text-[13px] font-semibold">{p.code ?? p.name}</span>
        {p.issuer && (
          <span className="block max-w-[22rem] truncate text-[11px] text-ink-3" title={p.issuer}>
            {p.issuer}
          </span>
        )}
      </td>
      <td className="px-3 py-1.5 text-[12px]">
        <span className="inline-flex items-center gap-1.5 text-ink-2">
          <span aria-hidden className={`size-1.5 ${variable ? 'bg-warn' : 'bg-income'}`} />
          {classe}
        </span>
      </td>
      <td className="px-3 py-1.5 text-right mono text-[12.5px] text-ink-2">{p.quantity ?? '—'}</td>
      <td className="px-3 py-1.5 text-right mono text-[12.5px] text-ink-2">
        {p.unitValue != null ? BRL_CENTS.format(p.unitValue) : '—'}
      </td>
      <td className="px-3 py-1.5 text-right mono text-[12.5px] font-semibold">{BRL_CENTS.format(p.balance)}</td>
      <td className="px-3 py-1.5 text-right mono text-[12px] text-income">
        {p.income12m > 0 ? BRL_CENTS.format(p.income12m) : <span className="text-ink-3">—</span>}
      </td>
      <td className="px-4 py-1.5 text-right mono text-[11px] text-ink-3">{(peso * 100).toFixed(0)}%</td>
    </tr>
  );
}

/**
 * O saldo da caixinha é a única peça que o extrato não tem: o resgate diz
 * quanto saiu, nunca quanto sobrou rendendo. Informado aqui, o app reconstrói
 * todo o histórico da reserva para trás.
 */
function CaixinhaEditor({ current, onSaved }: { current: number; onSaved: () => void }) {
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(String(current));
  const [saving, setSaving] = useState(false);

  async function salvar() {
    const n = Number(value.replace(',', '.'));
    if (!Number.isFinite(n) || n < 0) {
      toast.push('Informe um valor válido.', 'error');
      return;
    }
    setSaving(true);
    try {
      await api.caixinhaSet(n);
      setEditing(false);
      onSaved();
      toast.push('Saldo da caixinha atualizado.', 'success');
    } catch (e) {
      toast.push(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setSaving(false);
    }
  }

  if (!editing) {
    return (
      <button
        onClick={() => {
          setValue(String(current));
          setEditing(true);
        }}
        className="cursor-pointer text-[11px] text-ink-3 underline underline-offset-2 hover:text-ink"
        title="Informe o saldo atual da caixinha (RDB) para ancorar o histórico da reserva"
      >
        Reserva (caixinha): <span className="mono text-ink-2">{BRL.format(current)}</span> · ajustar
      </button>
    );
  }

  return (
    <div className="flex items-center gap-1.5">
      <div className="relative w-28">
        <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-[11px] text-ink-3">
          R$
        </span>
        <Input value={value} onChange={setValue} type="number" ariaLabel="Saldo atual da caixinha" className="pl-7" />
      </div>
      <Button variant="primary" size="sm" onClick={salvar} disabled={saving}>
        <Check className="size-3.5" aria-hidden />
        Salvar
      </Button>
      <Button variant="ghost" size="sm" onClick={() => setEditing(false)} disabled={saving}>
        <X className="size-3.5" aria-hidden />
      </Button>
    </div>
  );
}
