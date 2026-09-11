/**
 * Boas-vindas.
 *
 * Um app de finanças recém-instalado não sabe nada: como você recebe, quanto
 * entra, o que é gasto essencial, de onde os dados vêm. Sem isso o Painel é
 * uma parede de R$ 0 — e a Projeção inventaria um 13º para quem é PJ.
 *
 * Uma pergunta por tela, e cada tela salva ao avançar: fechar o app no meio
 * não perde o que já foi respondido. Tudo é editável depois em Contas, e
 * pular também vale — o Painel mostra os primeiros passos que ficaram.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, Check, FileUp, PlugZap, ShieldCheck, TrendingUp, TriangleAlert } from 'lucide-react';
import { api, fileToBase64, type Category, type Profile, type WorkRegime } from '../api.ts';
import { Button, ErrorBox, Field, Input, Spinner } from '../components/ui.tsx';
import { PluggyCredentialsForm } from '../components/PluggyCredentials.tsx';
import { useAppState } from '../AppState.tsx';
import { REGIMES, REGIME_INFO, formatPayDays, parsePayDays } from '../profile.ts';

type Passo = 'inicio' | 'renda' | 'trabalho' | 'essenciais' | 'dados' | 'reserva' | 'pronto';

/** Em que tela você estava — para um F5, ou a volta da Ajuda, não recomeçar do zero. */
const GUARDA = 'gastos:boas-vindas';

function passoGuardado(): Passo {
  try {
    return (sessionStorage.getItem(GUARDA) as Passo | null) ?? 'inicio';
  } catch {
    return 'inicio';
  }
}

function mensagem(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** "3.500", "3500,50", "R$ 3.500,00" → número. Vazio ou lixo → 0. */
function reais(texto: string): number {
  let t = texto.replace(/[^\d,.]/g, '');
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
  const n = Number(t);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Renda que varia pede colchão maior. */
function mesesSugeridos(regime: WorkRegime | null): number {
  return regime === 'pj' || regime === 'autonomo' || regime === 'outro' ? 12 : 6;
}

const RESERVA_OPCOES = [
  { meses: 3, titulo: '3 meses', texto: 'O mínimo. Renda muito estável e outra rede de apoio.' },
  { meses: 6, titulo: '6 meses', texto: 'O padrão para carteira assinada e servidor.' },
  { meses: 12, titulo: '12 meses', texto: 'Para renda que varia: PJ, autônomo, comissão.' },
];

export default function Onboarding() {
  const { replaceTab } = useAppState();
  const [perfil, setPerfil] = useState<Profile | null>(null);
  const [passo, setPasso] = useState<Passo>(passoGuardado);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  const [nome, setNome] = useState('');
  const [regime, setRegime] = useState<WorkRegime | null>(null);
  const [dias, setDias] = useState('');
  const [renda, setRenda] = useState('');

  const [bruto, setBruto] = useState('');
  const [admissao, setAdmissao] = useState('');
  const [nascimento, setNascimento] = useState('');
  // null = não mexeu. Refazer as boas-vindas não pode desligar o que você já
  // tinha marcado em Contas só porque a caixa aqui nasce vazia.
  const [vendeDias, setVendeDias] = useState<boolean | null>(null);
  const [saqueAniversario, setSaqueAniversario] = useState<boolean | null>(null);

  const [categorias, setCategorias] = useState<Category[]>([]);
  const [essenciais, setEssenciais] = useState<Set<number>>(new Set());

  const [pluggyOk, setPluggyOk] = useState(false);
  const [importados, setImportados] = useState(0);

  const [meses, setMeses] = useState<number | null>(null);
  const [guardado, setGuardado] = useState('');

  useEffect(() => {
    api
      .profile()
      .then((p) => {
        setPerfil(p);
        setNome(p.name ?? '');
        setRegime(p.regime);
        setDias(formatPayDays(p.payDays));
      })
      .catch((e) => setErro(mensagem(e)));
    api
      .categories()
      .then((cs) => {
        const gastos = cs.filter((c) => c.type === 'expense' && !c.archived);
        setCategorias(gastos);
        setEssenciais(new Set(gastos.filter((c) => c.essential).map((c) => c.id)));
      })
      .catch(() => {});
    api
      .pluggyCredentials()
      .then((c) => setPluggyOk(c.configured))
      .catch(() => {});
  }, []);

  useEffect(() => {
    try {
      sessionStorage.setItem(GUARDA, passo);
    } catch {
      // Sem armazenamento: só não lembra a tela num F5.
    }
  }, [passo]);

  if (!perfil) {
    return (
      <div className="grid min-h-dvh place-items-center bg-surface px-5">
        {erro ? <ErrorBox message={erro} /> : <Spinner />}
      </div>
    );
  }

  // As telas dependem das respostas: 13º e férias só para quem os tem, e a
  // reserva só se ainda não existe uma.
  const direitos = regime ? REGIME_INFO[regime].laborRights : false;
  const passos: Passo[] = [
    'inicio',
    'renda',
    ...(direitos ? (['trabalho'] as const) : []),
    'essenciais',
    'dados',
    ...(perfil.hasReserve ? [] : (['reserva'] as const)),
    'pronto',
  ];
  const atual: Passo = passos.includes(passo)
    ? passo
    : passo === 'trabalho'
      ? 'essenciais'
      : passo === 'reserva'
        ? 'pronto'
        : 'inicio';
  const indice = passos.indexOf(atual);
  const total = passos.length - 1; // "pronto" não é pergunta

  async function salvar(p: Passo): Promise<void> {
    if (!perfil) return;
    switch (p) {
      case 'inicio':
        setPerfil(await api.updateProfile({ name: nome.trim() || null }));
        return;

      case 'renda': {
        if (!regime) throw new Error('Escolha como você recebe — é o que decide se 13º e férias entram nas contas.');
        await api.updateProfile({ regime, payDays: parsePayDays(dias) });
        const valor = reais(renda);
        if (valor > 0 && perfil.incomeCategoryId) {
          const hoje = new Date();
          await api.setBudget({
            year: hoje.getFullYear(),
            month: hoje.getMonth() + 1,
            categoryId: perfil.incomeCategoryId,
            amount: valor,
            untilDecember: true,
          });
        }
        return;
      }

      case 'trabalho': {
        const corpo: Record<string, unknown> = {};
        const b = reais(bruto);
        if (b > 0) corpo.grossSalary = b;
        if (admissao) corpo.admission = admissao;
        if (vendeDias !== null) corpo.sellVacationDays = vendeDias;
        if (regime === 'clt') {
          if (nascimento) corpo.birthday = nascimento;
          if (saqueAniversario !== null) corpo.fgtsAnniversary = saqueAniversario;
        }
        if (Object.keys(corpo).length > 0) await api.updateLabor(corpo);
        return;
      }

      case 'essenciais': {
        const mudou = categorias.filter((c) => Boolean(c.essential) !== essenciais.has(c.id));
        await Promise.all(mudou.map((c) => api.updateCategory(c.id, { essential: essenciais.has(c.id) })));
        await api.updateProfile({ essentialsReviewed: true });
        return;
      }

      case 'reserva':
        await api.createGoal({
          name: 'Reserva de emergência',
          kind: 'reserve',
          reserveMonths: meses ?? mesesSugeridos(regime),
          savedAmount: reais(guardado),
          priority: true,
        });
        setPerfil({ ...perfil, hasReserve: true });
        return;

      default:
        return;
    }
  }

  async function avancar() {
    setErro(null);
    setSalvando(true);
    try {
      await salvar(atual);
      setPasso(passos[indice + 1] ?? 'pronto');
      window.scrollTo(0, 0);
    } catch (e) {
      setErro(mensagem(e));
    } finally {
      setSalvando(false);
    }
  }

  /** Terminar e pular dão no mesmo: o Painel, sem as boas-vindas no histórico. */
  async function concluir() {
    setErro(null);
    setSalvando(true);
    try {
      await api.updateProfile({ onboardingDone: true });
      try {
        sessionStorage.removeItem(GUARDA);
      } catch {
        // idem
      }
      replaceTab('dashboard');
    } catch (e) {
      setErro(mensagem(e));
      setSalvando(false);
    }
  }

  const primeiroNome = nome.trim().split(/\s+/)[0] ?? '';
  let tela: { titulo: string; sub: ReactNode; corpo: ReactNode; botao?: string };

  switch (atual) {
    case 'inicio':
      tela = {
        titulo: 'Boas-vindas ao Gastos',
        sub: 'Umas poucas perguntas para o app entender o seu dinheiro. Leva uns três minutos, e tudo dá para mudar depois em Contas.',
        corpo: (
          <div className="space-y-6">
            <div className="max-w-sm">
              <Field label="Como podemos te chamar?">
                <Input value={nome} onChange={setNome} placeholder="Seu nome ou apelido" />
              </Field>
            </div>
            <Aviso icone={<ShieldCheck className="size-4" />} titulo="Seus dados ficam neste computador">
              O Gastos não tem nuvem nem cadastro. Lançamentos, metas e a credencial do Pluggy — cifrada — ficam
              guardados só aqui. A única conversa com a internet é com o Pluggy, e só se você conectar um banco.
            </Aviso>
            <RestaurarBackup temDados={perfil.hasData} />
          </div>
        ),
        botao: 'Começar',
      };
      break;

    case 'renda':
      tela = {
        titulo: 'Como o dinheiro entra',
        sub: 'Isso decide se 13º, férias e FGTS entram nas contas — e em que dias o app espera a sua renda.',
        corpo: (
          <div className="space-y-6">
            <div role="radiogroup" aria-label="Como você recebe" className="grid gap-2 sm:grid-cols-2">
              {REGIMES.map((r) => (
                <Escolha
                  key={r.id}
                  ativo={regime === r.id}
                  onClick={() => setRegime(r.id)}
                  titulo={r.label}
                  texto={r.hint}
                />
              ))}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label="Em que dias o dinheiro cai?"
                hint={
                  regime === 'pj' || regime === 'autonomo'
                    ? 'Sem dia certo? Deixe em branco.'
                    : 'Ex.: 5 e 20, se você recebe adiantamento.'
                }
              >
                <Input value={dias} onChange={setDias} placeholder="5" />
              </Field>
              {perfil.incomeCategoryId && (
                <Field label="Quanto entra por mês, líquido?" hint="Aproximado. Vira a sua renda no Orçamento.">
                  <Input value={renda} onChange={setRenda} placeholder="R$ 0,00" />
                </Field>
              )}
            </div>
          </div>
        ),
      };
      break;

    case 'trabalho':
      tela = {
        titulo: regime === 'servidor' ? '13º e férias' : '13º, férias e FGTS',
        sub: 'Com isso o app prevê quando o 13º e o terço de férias caem, e quanto vêm. Tudo opcional — dá para completar depois em Contas.',
        corpo: (
          <div className="space-y-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Salário bruto" hint="O do contracheque, antes dos descontos.">
                <Input value={bruto} onChange={setBruto} placeholder="R$ 0,00" />
              </Field>
              <Field label="Data de admissão" hint="Conta o período das férias.">
                <Input type="date" value={admissao} onChange={setAdmissao} />
              </Field>
              {regime === 'clt' && (
                <Field label="Data de nascimento" hint="O saque-aniversário do FGTS cai no mês do aniversário.">
                  <Input type="date" value={nascimento} onChange={setNascimento} />
                </Field>
              )}
            </div>
            <div className="space-y-2.5">
              <Marcar checked={vendeDias ?? false} onChange={setVendeDias}>
                Costumo vender 10 dias de férias
              </Marcar>
              {regime === 'clt' && (
                <Marcar checked={saqueAniversario ?? false} onChange={setSaqueAniversario}>
                  Aderi ao saque-aniversário do FGTS
                </Marcar>
              )}
            </div>
          </div>
        ),
      };
      break;

    case 'essenciais':
      tela = {
        titulo: 'O que não dá para cortar',
        sub: 'Marque os gastos que continuam mesmo se a renda parar. Eles dão o tamanho da reserva de emergência — e quantos meses você aguenta sem salário.',
        corpo: (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2">
              {categorias.map((c) => {
                const on = essenciais.has(c.id);
                return (
                  <button
                    key={c.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() =>
                      setEssenciais((s) => {
                        const n = new Set(s);
                        if (on) n.delete(c.id);
                        else n.add(c.id);
                        return n;
                      })
                    }
                    className={`inline-flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5 text-sm transition-colors duration-100 ${
                      on ? 'border-accent bg-accent/10 text-ink' : 'border-line text-ink-2 hover:border-line-strong'
                    }`}
                  >
                    {on ? (
                      <Check className="size-3.5 text-accent" strokeWidth={3} aria-hidden />
                    ) : (
                      <span
                        aria-hidden
                        className="size-2 rounded-full"
                        style={{ background: c.color ?? 'currentColor' }}
                      />
                    )}
                    {c.name}
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-ink-3">Moradia, mercado, saúde e transporte costumam estar aqui. Dá para mudar depois no Orçamento.</p>
          </div>
        ),
      };
      break;

    case 'dados':
      tela = {
        titulo: 'De onde vêm os lançamentos',
        sub: 'Escolha um caminho. Dá para usar os dois — e para decidir depois.',
        corpo: (
          <Dados
            pluggyOk={pluggyOk}
            onPluggy={() => setPluggyOk(true)}
            onImportado={(n) => setImportados((t) => t + n)}
          />
        ),
      };
      break;

    case 'reserva':
      tela = {
        titulo: 'Sua reserva de emergência',
        sub: 'O colchão para meses sem renda, medido em meses dos seus gastos essenciais. O app calcula o valor pelo que você gasta — aqui você só escolhe o tamanho.',
        corpo: (
          <div className="space-y-6">
            <div role="radiogroup" aria-label="Tamanho da reserva" className="grid gap-2 sm:grid-cols-3">
              {RESERVA_OPCOES.map((o) => (
                <Escolha
                  key={o.meses}
                  ativo={(meses ?? mesesSugeridos(regime)) === o.meses}
                  onClick={() => setMeses(o.meses)}
                  titulo={o.titulo}
                  texto={o.texto}
                />
              ))}
            </div>
            <div className="max-w-sm">
              <Field label="Quanto você já tem guardado para isso?" hint="Aproximado. Pode ser zero.">
                <Input value={guardado} onChange={setGuardado} placeholder="R$ 0,00" />
              </Field>
            </div>
            <p className="text-xs text-ink-3">
              O app mostra quanto guardar por mês para chegar lá. Onde guardar é decisão sua.
            </p>
          </div>
        ),
        botao: 'Criar a reserva',
      };
      break;

    case 'pronto':
      tela = {
        titulo: primeiroNome ? `Tudo pronto, ${primeiroNome}` : 'Tudo pronto',
        sub: 'O Gastos já sabe o básico. O resto ele aprende com o uso.',
        corpo: (
          <ul className="space-y-4">
            {pluggyOk && (
              <Proximo
                titulo="Conectar o banco"
                texto="Em Contas, clique em “Conectar banco” e escolha o conector Meu Pluggy. Os lançamentos chegam sozinhos."
              />
            )}
            {(importados > 0 || perfil.hasData) && (
              <Proximo
                titulo="Classificar o que ficou sem categoria"
                texto="Em Lançamentos. Cada correção vira regra, e da próxima vez o app faz sozinho."
              />
            )}
            <Proximo
              titulo="Seguir os primeiros passos"
              texto="No Painel, uma lista mostra o que ainda falta — e some quando tudo estiver feito."
            />
            <Proximo titulo="Tirar dúvidas" texto="O ícone de ajuda, no topo da tela, abre os guias passo a passo." />
          </ul>
        ),
        botao: 'Abrir o Painel',
      };
      break;
  }

  return (
    <div className="min-h-dvh bg-surface">
      <header className="border-b border-line">
        <div className="mx-auto flex max-w-3xl items-center gap-2.5 px-5 py-3.5">
          <span aria-hidden className="grid size-7 place-items-center rounded-[7px] bg-accent text-accent-ink">
            <TrendingUp className="size-4" strokeWidth={2.5} />
          </span>
          <span className="text-sm font-semibold text-ink">Gastos</span>
          {atual !== 'pronto' && (
            <button
              onClick={concluir}
              disabled={salvando}
              className="ml-auto cursor-pointer text-xs text-ink-3 underline-offset-2 hover:text-ink hover:underline"
            >
              Pular e configurar depois
            </button>
          )}
        </div>
        <div aria-hidden className="h-0.5 bg-line">
          <div className="h-full bg-accent transition-[width] duration-300" style={{ width: `${(indice / total) * 100}%` }} />
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-5 pb-16 pt-10">
        {atual !== 'pronto' && (
          <p className="eyebrow">
            Passo {indice + 1} de {total}
          </p>
        )}
        <h1 className="mt-2 text-2xl font-semibold tracking-tight text-ink">{tela.titulo}</h1>
        <p className="mt-2 max-w-prose text-sm leading-relaxed text-ink-2">{tela.sub}</p>

        <div className="mt-8">{tela.corpo}</div>

        {erro && (
          <div className="mt-6">
            <ErrorBox message={erro} />
          </div>
        )}

        <div className="mt-10 flex items-center gap-3 border-t border-line pt-5">
          {indice > 0 && atual !== 'pronto' && (
            <Button
              variant="ghost"
              disabled={salvando}
              onClick={() => {
                setErro(null);
                setPasso(passos[indice - 1] ?? 'inicio');
              }}
            >
              <ArrowLeft className="size-4" aria-hidden /> Voltar
            </Button>
          )}
          <Button className="ml-auto" onClick={atual === 'pronto' ? concluir : avancar} loading={salvando}>
            {tela.botao ?? 'Continuar'}
          </Button>
        </div>
      </main>
    </div>
  );
}

/** "Já uso o Gastos": o backup de outro computador traz tudo e pula as perguntas. */
function RestaurarBackup({ temDados }: { temDados: boolean }) {
  const arquivo = useRef<HTMLInputElement>(null);
  const [estado, setEstado] = useState<'parado' | 'enviando' | 'reiniciando' | 'manual'>('parado');
  const [erro, setErro] = useState<string | null>(null);

  async function restaurar(f: File) {
    if (temDados && !window.confirm('Restaurar substitui TODOS os dados atuais pelos do backup. Continuar?')) return;
    setErro(null);
    setEstado('enviando');
    try {
      const r = await api.restoreBackup(await fileToBase64(f));
      setEstado(r.restart === 'auto' ? 'reiniciando' : 'manual');
    } catch (e) {
      setErro(mensagem(e));
      setEstado('parado');
    } finally {
      if (arquivo.current) arquivo.current.value = '';
    }
  }

  return (
    <div className="rounded-[var(--radius-card)] border border-dashed border-line-strong px-4 py-3.5">
      <p className="text-sm font-medium text-ink">Já usa o Gastos em outro computador?</p>
      <p className="mt-0.5 text-xs leading-relaxed text-ink-3">
        Lá, em Contas → Backup, baixe o arquivo e traga aqui. Vem tudo junto — lançamentos, categorias, regras e
        metas — e as perguntas ficam para trás.
      </p>
      {estado === 'reiniciando' ? (
        <p className="mt-3 flex items-center gap-2 text-sm text-income">
          <Spinner className="size-4" /> Backup aceito. O Gastos vai reabrir com os seus dados…
        </p>
      ) : estado === 'manual' ? (
        <p className="mt-3 text-sm text-income">Backup aceito. Reinicie o servidor para concluir.</p>
      ) : (
        <div className="mt-3">
          <Button variant="ghost" size="sm" onClick={() => arquivo.current?.click()} loading={estado === 'enviando'}>
            Restaurar um backup
          </Button>
        </div>
      )}
      <input
        ref={arquivo}
        type="file"
        accept=".db,application/octet-stream"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) restaurar(f);
        }}
      />
      {erro && (
        <div className="mt-3">
          <ErrorBox message={erro} />
        </div>
      )}
    </div>
  );
}

/** Pluggy ou extrato. Nenhum dos dois também serve: "Continuar" pula. */
function Dados({
  pluggyOk,
  onPluggy,
  onImportado,
}: {
  pluggyOk: boolean;
  onPluggy: () => void;
  onImportado: (n: number) => void;
}) {
  const [fonte, setFonte] = useState<'pluggy' | 'extrato' | null>(null);

  return (
    <div className="space-y-5">
      <div role="radiogroup" aria-label="De onde vêm os lançamentos" className="grid gap-2 sm:grid-cols-2">
        <Escolha
          ativo={fonte === 'pluggy'}
          onClick={() => setFonte('pluggy')}
          icone={<PlugZap className="size-4 text-ink-3" aria-hidden />}
          titulo="Automático, pelo Pluggy"
          texto="O app busca os extratos sozinho. Pede uma conta sua no Pluggy — se cria em minutos."
        />
        <Escolha
          ativo={fonte === 'extrato'}
          onClick={() => setFonte('extrato')}
          icone={<FileUp className="size-4 text-ink-3" aria-hidden />}
          titulo="Importar o extrato"
          texto="Você baixa o arquivo no banco e traz aqui. Sem cadastro em lugar nenhum."
        />
      </div>

      {fonte === 'pluggy' && (
        <div className="space-y-4 rounded-[var(--radius-card)] border border-line p-4">
          {/* O formulário já traz o passo a passo e o aviso de segurança — os
              mesmos de Contas. Repetir aqui virava duas listas numeradas. */}
          {pluggyOk ? (
            <>
              <p className="flex items-center gap-2 text-sm text-income">
                <Check className="size-4" aria-hidden /> Credencial salva e testada. No fim, em Contas, você conecta o
                banco.
              </p>
              <Aviso tom="alerta" icone={<TriangleAlert className="size-4" />} titulo="Só autorize pelo app do banco">
                Na conexão, o banco abre o próprio app ou site para você autorizar. Se alguma tela pedir a senha do
                banco, pare e não continue.
              </Aviso>
            </>
          ) : (
            <PluggyCredentialsForm onSaved={onPluggy} />
          )}
          <a
            href="/ajuda#pluggy"
            target="_blank"
            className="inline-block text-xs text-ink-3 underline underline-offset-2 hover:text-ink"
          >
            Passo a passo completo na Ajuda
          </a>
        </div>
      )}

      {fonte === 'extrato' && <Extrato onImportado={onImportado} />}

      {fonte === null && (
        <p className="text-xs text-ink-3">Nenhum dos dois agora? Tudo bem: “Continuar” pula, e o Painel lembra você depois.</p>
      )}
    </div>
  );
}

function Extrato({ onImportado }: { onImportado: (n: number) => void }) {
  const arquivo = useRef<HTMLInputElement>(null);
  const [cartao, setCartao] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [feitos, setFeitos] = useState<string[]>([]);
  const [erro, setErro] = useState<string | null>(null);

  async function importar(files: File[]) {
    setOcupado(true);
    setErro(null);
    try {
      for (const f of files) {
        const r = await api.importFile({
          filename: f.name,
          content: await f.text(),
          accountId: null,
          creditCardBill: cartao,
        });
        setFeitos((l) => [...l, `${f.name}: ${r.inserted} novos${r.skipped ? `, ${r.skipped} já existiam` : ''}`]);
        onImportado(r.inserted);
      }
    } catch (e) {
      setErro(mensagem(e));
    } finally {
      setOcupado(false);
      if (arquivo.current) arquivo.current.value = '';
    }
  }

  return (
    <div className="space-y-4 rounded-[var(--radius-card)] border border-line p-4">
      <ul className="space-y-1 text-sm text-ink-2">
        <li>
          <b className="text-ink">Nubank:</b> no app ou no site, o extrato da conta em OFX ou CSV, e a fatura do cartão em
          CSV.
        </li>
        <li>
          <b className="text-ink">Itaú:</b> no internet banking, o extrato em OFX.
        </li>
        <li>
          <b className="text-ink">Outros bancos:</b> procure “exportar extrato” em OFX — é o formato mais completo.
        </li>
      </ul>
      <Marcar checked={cartao} onChange={setCartao}>
        É fatura de cartão de crédito
      </Marcar>
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={() => arquivo.current?.click()} loading={ocupado}>
          <FileUp className="size-4" aria-hidden /> Escolher arquivos
        </Button>
        <span className="text-xs text-ink-3">Importar o mesmo arquivo duas vezes não duplica nada.</span>
      </div>
      <input
        ref={arquivo}
        type="file"
        multiple
        accept=".ofx,.csv,.txt"
        className="hidden"
        onChange={(e) => {
          const lista = Array.from(e.target.files ?? []);
          if (lista.length > 0) importar(lista);
        }}
      />
      {feitos.length > 0 && (
        <ul className="space-y-1 text-xs text-income">
          {feitos.map((f, i) => (
            <li key={i} className="flex items-center gap-1.5">
              <Check className="size-3.5" aria-hidden /> {f}
            </li>
          ))}
        </ul>
      )}
      {erro && <ErrorBox message={erro} />}
    </div>
  );
}

function Escolha({
  ativo,
  onClick,
  titulo,
  texto,
  icone,
}: {
  ativo: boolean;
  onClick: () => void;
  titulo: string;
  texto: string;
  icone?: ReactNode;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={ativo}
      onClick={onClick}
      className={`flex cursor-pointer items-start gap-3 rounded-[var(--radius-card)] border px-4 py-3 text-left transition-colors duration-100 ${
        ativo ? 'border-accent bg-accent/10' : 'border-line hover:border-line-strong hover:bg-surface-2'
      }`}
    >
      <span
        aria-hidden
        className={`mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border ${
          ativo ? 'border-accent bg-accent text-accent-ink' : 'border-line-strong'
        }`}
      >
        {ativo && <Check className="size-3" strokeWidth={3} />}
      </span>
      <span className="min-w-0">
        <span className="flex items-center gap-1.5 text-sm font-medium text-ink">
          {icone}
          {titulo}
        </span>
        <span className="mt-0.5 block text-xs leading-snug text-ink-3">{texto}</span>
      </span>
    </button>
  );
}

function Aviso({
  icone,
  titulo,
  children,
  tom = 'info',
}: {
  icone: ReactNode;
  titulo: string;
  children: ReactNode;
  tom?: 'info' | 'alerta';
}) {
  return (
    <div
      className={`flex gap-3 rounded-[var(--radius-card)] border px-4 py-3 ${
        tom === 'alerta' ? 'border-expense/30 bg-expense-soft' : 'border-line bg-surface-2'
      }`}
    >
      <span aria-hidden className={`mt-0.5 shrink-0 ${tom === 'alerta' ? 'text-expense' : 'text-income'}`}>
        {icone}
      </span>
      <div>
        <p className="text-sm font-medium text-ink">{titulo}</p>
        <p className="mt-0.5 text-xs leading-relaxed text-ink-2">{children}</p>
      </div>
    </div>
  );
}

function Marcar({
  checked,
  onChange,
  children,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  children: ReactNode;
}) {
  return (
    <label className="flex cursor-pointer items-center gap-2.5 text-sm text-ink-2">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="size-4 accent-accent"
      />
      {children}
    </label>
  );
}

function Proximo({ titulo, texto }: { titulo: string; texto: string }) {
  return (
    <li className="flex gap-3">
      <span aria-hidden className="mt-1.5 size-1.5 shrink-0 rounded-full bg-accent" />
      <span>
        <span className="block text-sm font-medium text-ink">{titulo}</span>
        <span className="block text-xs text-ink-3">{texto}</span>
      </span>
    </li>
  );
}
