/**
 * Regras — a categorização automática, com o alcance de cada regra à vista.
 *
 * A tela antiga listava padrão, categoria e um contador de acertos, e não
 * respondia às três perguntas que se faz olhando para oitenta e oito regras:
 *
 *   1. Esta regra serve para alguma coisa? Metade das regras do banco não pega
 *      lançamento nenhum, e não havia como saber sem abrir o SQLite.
 *   2. Por que a regra que escrevi não pegou? Porque outra, mais acima na
 *      ordem, pega antes — e a ordem era um número que não dava para mudar.
 *   3. O que exatamente ela pegou? Agora a linha abre e mostra os lançamentos.
 *
 * Daí as três coisas novas: alcance medido agora (casa / vence / protegido /
 * ofuscada), ordem editável (arrastar ou setas), e a lista do que cada regra
 * pega. Editar deixou de exigir apagar e recriar.
 *
 * O contador `hits` sumiu da tela de propósito: é cumulativo, conta de novo a
 * cada reaplicação e nunca desconta — dizia mais sobre quantas vezes você
 * clicou em "reaplicar" do que sobre a regra.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, ArrowDown, ArrowUp, ChevronDown, ChevronRight, GripVertical, Play, Power, Trash2,
} from 'lucide-react';
import {
  api, BRL, formatDate,
  type Category, type Rule, type RuleMatch, type RulePreview, type RulesOverview, type TxType,
} from '../api.ts';
import { Badge, Button, Card, Empty, ErrorBox, Input, Select, Skeleton, useToast } from '../components/ui.tsx';
import { Metric } from '../components/MetricStrip.tsx';
import { CategoryIcon } from '../components/CategoryIcon.tsx';
import { useAppState } from '../AppState.tsx';

const GRUPO: Record<TxType, string> = {
  expense: 'Despesas',
  income: 'Receitas',
  savings: 'Poupança',
};

/**
 * Uma regra que pede atenção.
 *
 * Não é toda regra que perde alguma coisa: "^IFD[*]" perde 35 lançamentos para
 * "IFOOD CLUB" e ainda assim vence 212 — a divisão é de propósito. O que pede
 * conserto é a regra que não casa com nada, a que casa e NUNCA vence (existe
 * para ninguém), e a que nem compila.
 *
 * Casar só com lançamentos que você categorizou na mão também não é defeito:
 * a regra está certa, a sua escolha é que vem antes.
 */
function precisaAtencao(r: Rule): boolean {
  // Regra desligada está desligada de propósito: mora na aba dela.
  if (r.enabled === 0) return false;
  return r.invalid || r.matches === 0 || (r.wins === 0 && r.matches > r.manual);
}

type Filtro = 'todas' | 'atencao' | 'desligadas';

export default function Rules() {
  const toast = useToast();
  const { openTransactions } = useAppState();

  const [data, setData] = useState<RulesOverview | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busca, setBusca] = useState('');
  const [filtro, setFiltro] = useState<Filtro>('todas');
  const [aberta, setAberta] = useState<number | null>(null);
  const [destaque, setDestaque] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      const [r, c] = await Promise.all([api.rules(), api.categories()]);
      setData(r);
      setCategories(c);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const rules = data?.rules ?? [];

  const visiveis = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    return rules.filter((r) => {
      if (filtro === 'atencao' && !precisaAtencao(r)) return false;
      if (filtro === 'desligadas' && r.enabled === 1) return false;
      if (!termo) return true;
      return (
        r.pattern.toLowerCase().includes(termo) || r.category_name.toLowerCase().includes(termo)
      );
    });
  }, [rules, busca, filtro]);

  /** Mover uma regra para a posição de outra e gravar a ordem inteira. */
  async function mover(id: number, para: number) {
    if (id === para) return;
    const ids = rules.map((r) => r.id);
    const de = ids.indexOf(id);
    const destino = ids.indexOf(para);
    if (de < 0 || destino < 0) return;

    ids.splice(de, 1);
    ids.splice(destino, 0, id);

    // Otimista: a lista se reorganiza na hora, o servidor confirma depois.
    setData((d) =>
      d ? { ...d, rules: ids.map((i) => d.rules.find((r) => r.id === i)!).filter(Boolean) } : d,
    );
    try {
      await api.reorderRules(ids);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      load();
    }
  }

  async function moverUmaCasa(id: number, direcao: -1 | 1) {
    const ids = rules.map((r) => r.id);
    const i = ids.indexOf(id);
    const vizinho = ids[i + direcao];
    if (vizinho === undefined) return;
    await mover(id, vizinho);
  }

  async function salvar(id: number, body: Parameters<typeof api.updateRule>[1]) {
    try {
      await api.updateRule(id, body);
      await load();
    } catch (e) {
      toast.push(e instanceof Error ? e.message : String(e), 'error');
    }
  }

  async function remover(r: Rule) {
    await api.deleteRule(r.id);
    await load();
    toast.push(`Regra "${r.pattern}" removida.`);
  }

  async function aplicarUma(r: Rule) {
    const { updated } = await api.applyRule(r.id);
    await load();
    toast.push(
      updated > 0
        ? `${updated} lançamento(s) foram para ${r.category_name}.`
        : 'Nada mudou: os lançamentos que ela vence já estão nessa categoria.',
    );
  }

  async function reaplicar(all: boolean) {
    try {
      const result = await api.applyRules(all);
      await load();
      toast.push(`${result.updated} lançamento(s) recategorizados.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  /** Levar a tela até a regra que rouba os lançamentos desta. */
  function irPara(id: number) {
    setFiltro('todas');
    setBusca('');
    setDestaque(id);
    requestAnimationFrame(() => {
      document.getElementById(`regra-${id}`)?.scrollIntoView({ block: 'center' });
    });
    setTimeout(() => setDestaque((d) => (d === id ? null : d)), 2500);
  }

  if (error) return <ErrorBox message={error} onRetry={load} />;
  if (!data) return <Skeleton className="h-72" />;

  const t = data.totals;
  const atencao = rules.filter(precisaAtencao).length;
  const desligadas = rules.filter((r) => r.enabled === 0).length;

  return (
    <div className="space-y-5">
      <div className="grid border border-line bg-surface sm:grid-cols-2 xl:grid-cols-4">
        <Metric
          label="Regras"
          value={String(rules.length)}
          sub={desligadas > 0 ? `${rules.length - desligadas} ligadas · ${desligadas} desligadas` : 'Todas ligadas'}
        />
        <Metric
          label="Categorizado por regra"
          value={String(t.covered)}
          tone="income"
          fill={t.transactions > 0 ? t.covered / t.transactions : 0}
          sub={`de ${t.transactions} lançamentos · ${t.manual} você escolheu na mão`}
        />
        <Metric
          label="Sobra para você"
          value={String(t.orphans)}
          tone={t.orphans > 0 ? 'warn' : 'income'}
          sub={
            t.orphans > 0 ? (
              <button
                onClick={() => openTransactions({ uncategorized: true })}
                className="cursor-pointer underline decoration-dotted hover:text-ink"
              >
                Sem categoria e sem regra que os pegue — ver a lista
              </button>
            ) : (
              'Nenhum lançamento sem categoria'
            )
          }
        />
        <Metric
          label="Pedem atenção"
          value={String(atencao)}
          tone={atencao > 0 ? 'warn' : 'income'}
          emphasis
          sub={
            atencao > 0 ? (
              <button
                onClick={() => setFiltro('atencao')}
                className="cursor-pointer underline decoration-dotted hover:text-ink"
              >
                Não pegam nada, brigam com outra regra ou não compilam
              </button>
            ) : (
              'Toda regra pega alguma coisa e ninguém briga'
            )
          }
        />
      </div>

      <NovaRegra categories={categories} onCreated={load} />

      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="inline-flex divide-x divide-line-strong border border-line-strong">
          {([
            ['todas', `Todas (${rules.length})`],
            ['atencao', `Pedem atenção (${atencao})`],
            ['desligadas', `Desligadas (${desligadas})`],
          ] as [Filtro, string][]).map(([id, rotulo]) => (
            <button
              key={id}
              onClick={() => setFiltro(id)}
              aria-pressed={filtro === id}
              className={`cursor-pointer px-3 py-1.5 text-[12px] transition-colors duration-100 ${
                filtro === id
                  ? 'bg-accent font-semibold text-accent-ink'
                  : 'text-ink-2 hover:bg-surface-2 hover:text-ink'
              }`}
            >
              {rotulo}
            </button>
          ))}
        </div>

        <div className="w-56">
          <Input value={busca} onChange={setBusca} placeholder="Buscar padrão ou categoria" ariaLabel="Buscar regra" />
        </div>

        <div className="ml-auto flex gap-2">
          <Button variant="ghost" size="sm" onClick={() => reaplicar(false)}>
            Aplicar às sem categoria
          </Button>
          <Button variant="ghost" size="sm" onClick={() => reaplicar(true)}>
            Reaplicar a tudo
          </Button>
        </div>
      </div>

      <Card
        title={`${visiveis.length} regra${visiveis.length === 1 ? '' : 's'}`}
        action={
          <span className="text-[11px] text-ink-3">
            Rodam de cima para baixo · a primeira que casa vence · o que você escolheu na mão nunca é
            sobrescrito
          </span>
        }
        bodyClass="p-0"
      >
        {visiveis.length === 0 ? (
          <Empty title="Nenhuma regra aqui">
            {filtro === 'atencao'
              ? 'Nenhuma regra sem uso ou em conflito — está tudo em ordem.'
              : 'Ajuste a busca ou o filtro.'}
          </Empty>
        ) : (
          <Lista
            rules={visiveis}
            ordenavel={filtro === 'todas' && !busca.trim()}
            categories={categories}
            primeira={rules[0]?.id ?? null}
            ultima={rules[rules.length - 1]?.id ?? null}
            posicaoDe={(id) => rules.findIndex((r) => r.id === id) + 1}
            aberta={aberta}
            destaque={destaque}
            onAbrir={(id) => setAberta((a) => (a === id ? null : id))}
            onMover={mover}
            onMoverUmaCasa={moverUmaCasa}
            onSalvar={salvar}
            onRemover={remover}
            onAplicar={aplicarUma}
            onIrPara={irPara}
          />
        )}
      </Card>

      <div className="border border-line bg-surface px-5 py-4 text-sm leading-relaxed text-ink-2">
        <strong className="text-ink">Como ler.</strong> <em>Casa</em> é a descrição batendo com o padrão;{' '}
        <em>vence</em> é casar e ser a primeira da fila — só quem vence categoriza. Uma regra pode casar com
        cem lançamentos e não vencer nenhum, e é isso que a ordem resolve: arraste (ou use as setas) para
        colocar a específica antes da genérica. Acento e caixa não importam; regra literal casa por pedaço do
        texto, regex casa pelo padrão. Lançamentos ignorados — transferência entre suas contas, pagamento de
        fatura — ficam de fora da conta, como no resto do app.
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Nova regra, com prova antes de salvar
 * ------------------------------------------------------------------ */

/**
 * O padrão é testado enquanto você digita.
 *
 * Escrever regra às cegas é como escrever SQL sem rodar: "ALIMENT" parece
 * inofensivo até casar com "ALIMENTOS PARA CAES". Aqui a conta aparece antes
 * de a regra existir — e com exemplos, que é o que faz ver o erro.
 */
function NovaRegra({ categories, onCreated }: { categories: Category[]; onCreated: () => void }) {
  const toast = useToast();
  const [pattern, setPattern] = useState('');
  const [isRegex, setIsRegex] = useState(false);
  const [categoryId, setCategoryId] = useState<number | ''>('');
  const [preview, setPreview] = useState<RulePreview | null>(null);
  const [salvando, setSalvando] = useState(false);

  const pronto = pattern.trim().length > 0 && categoryId !== '';

  useEffect(() => {
    if (!pronto) {
      setPreview(null);
      return;
    }
    // Espera a digitação parar: uma consulta por tecla varre o extrato inteiro.
    const t = setTimeout(() => {
      api
        .rulePreview(pattern.trim(), isRegex, categoryId as number)
        .then(setPreview)
        .catch(() => setPreview(null));
    }, 350);
    return () => clearTimeout(t);
  }, [pattern, isRegex, categoryId, pronto]);

  async function criar() {
    if (!pronto) return;
    setSalvando(true);
    try {
      const r = await api.createRule({ pattern: pattern.trim(), isRegex, categoryId: categoryId as number });
      setPattern('');
      setCategoryId('');
      setPreview(null);
      onCreated();
      toast.push(
        r.updated > 0
          ? `Regra criada — ${r.updated} lançamento(s) sem categoria foram categorizados.`
          : 'Regra criada no topo da ordem.',
      );
    } catch (e) {
      toast.push(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Card title="Nova regra">
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-full min-w-56 max-w-[460px] flex-1">
          <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-ink-3">
            Texto que aparece na descrição
          </label>
          <Input
            value={pattern}
            onChange={setPattern}
            placeholder="ex: MERCADO JOTAS"
            ariaLabel="Padrão da nova regra"
            className="mono"
          />
        </div>
        <div className="min-w-44">
          <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-ink-3">
            Categoria
          </label>
          <Select
            value={categoryId}
            ariaLabel="Categoria da nova regra"
            onChange={(v) => setCategoryId(v ? Number(v) : '')}
          >
            <option value="">Selecione…</option>
            {(['expense', 'income', 'savings'] as TxType[]).map((t) => (
              <optgroup key={t} label={GRUPO[t]}>
                {categories
                  .filter((c) => c.type === t && c.archived === 0)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </optgroup>
            ))}
          </Select>
        </div>
        <label className="flex cursor-pointer items-center gap-2 pb-2 text-sm text-ink-2">
          <input type="checkbox" checked={isRegex} onChange={(e) => setIsRegex(e.target.checked)} />
          Expressão regular
        </label>
        <Button onClick={criar} disabled={!pronto} loading={salvando}>
          Criar regra
        </Button>
      </div>

      <Prova preview={preview} pronto={pronto} isRegex={isRegex} />
    </Card>
  );
}

function Prova({ preview, pronto, isRegex }: { preview: RulePreview | null; pronto: boolean; isRegex: boolean }) {
  if (!pronto) {
    return (
      <p className="mt-3 text-xs text-ink-3">
        A regra nasce no topo da ordem — é a mais específica até você mudar de ideia. Enquanto você digita,
        aqui embaixo aparece o que ela pegaria.
      </p>
    );
  }
  if (!preview) return <p className="mt-3 text-xs text-ink-3">Conferindo…</p>;

  if (preview.invalid) {
    return (
      <p className="mt-3 flex items-center gap-2 text-xs text-expense">
        <AlertTriangle className="size-3.5" aria-hidden />
        Esta expressão regular não compila — a regra seria ignorada em silêncio.
      </p>
    );
  }

  if (preview.matches === 0) {
    return (
      <p className="mt-3 text-xs text-warn">
        Nenhum lançamento casa com {isRegex ? 'esta expressão' : 'este texto'} hoje. Pode ser de propósito
        (para o que ainda vai chegar), mas confira a grafia.
      </p>
    );
  }

  return (
    <div className="mt-3 border-t border-line pt-3">
      <p className="text-xs text-ink-2">
        Casa com <strong className="mono">{preview.matches}</strong> lançamento(s) · vence em{' '}
        <strong className="mono">{preview.wins}</strong>
        {preview.manual > 0 && (
          <>
            {' '}
            · <span className="mono">{preview.manual}</span> protegido(s) pela sua escolha manual
          </>
        )}
        {preview.changes > 0 && (
          <>
            {' '}
            · <span className="mono text-warn">{preview.changes}</span> mudaria(m) de categoria
          </>
        )}
      </p>
      <ul className="mt-2 space-y-1">
        {preview.samples.map((s) => (
          <li key={s.id} className="flex items-baseline justify-between gap-4 text-[12px] text-ink-3">
            <span className="min-w-0 flex-1 truncate">
              <span className="mono text-[11px]">{formatDate(s.date)}</span> {s.description}
            </span>
            <span className="shrink-0">
              {s.categoryName ?? 'sem categoria'} · <span className="mono">{BRL.format(s.amount)}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * A lista
 * ------------------------------------------------------------------ */

/*
  * Seis colunas: pegador, posição, padrão, categoria, alcance, ações.
  * Os sinais ("não pega nada", "12 vão para Casa") ficam colados no padrão, na
  * mesma linha: são anotações sobre ele, e numa coluna própria sobrava um vão
  * no meio da tela. Uma linha por regra -- com noventa delas, cada linha que
  * vira duas custa uma tela de rolagem.
  */
const COLS =
  'grid grid-cols-[26px_28px_minmax(0,1fr)_224px_106px_116px] items-center gap-x-3';

function Lista({
  rules,
  ordenavel,
  categories,
  primeira,
  ultima,
  posicaoDe,
  aberta,
  destaque,
  onAbrir,
  onMover,
  onMoverUmaCasa,
  onSalvar,
  onRemover,
  onAplicar,
  onIrPara,
}: {
  rules: Rule[];
  /** Só dá para arrastar na lista inteira: numa lista filtrada, "antes de quem?" não tem resposta. */
  ordenavel: boolean;
  categories: Category[];
  primeira: number | null;
  ultima: number | null;
  posicaoDe: (id: number) => number;
  aberta: number | null;
  destaque: number | null;
  onAbrir: (id: number) => void;
  onMover: (id: number, para: number) => void;
  onMoverUmaCasa: (id: number, direcao: -1 | 1) => void;
  onSalvar: (id: number, body: Parameters<typeof api.updateRule>[1]) => void;
  onRemover: (r: Rule) => void;
  onAplicar: (r: Rule) => void;
  onIrPara: (id: number) => void;
}) {
  const [arrastando, setArrastando] = useState<number | null>(null);
  const [alvo, setAlvo] = useState<number | null>(null);

  return (
    <div>
      <div className={`${COLS} border-b border-line px-4 py-2 text-[10.5px] uppercase tracking-[0.09em] text-ink-3 sm:px-5`}>
        <span />
        <span className="text-right">#</span>
        <span>Padrão</span>
        <span>Categoria</span>
        <span className="text-right">Alcance</span>
        <span className="text-right">Ações</span>
      </div>

      {rules.map((r) => (
        <Linha
          key={r.id}
          rule={r}
          posicao={posicaoDe(r.id)}
          categories={categories}
          ordenavel={ordenavel}
          noTopo={r.id === primeira}
          noFim={r.id === ultima}
          aberta={aberta === r.id}
          destacada={destaque === r.id}
          arrastando={arrastando === r.id}
          alvoDeDrop={alvo === r.id && arrastando !== r.id}
          onDragStart={() => setArrastando(r.id)}
          onDragEnd={() => {
            setArrastando(null);
            setAlvo(null);
          }}
          onDragOver={() => setAlvo(r.id)}
          onDrop={() => {
            if (arrastando !== null) onMover(arrastando, r.id);
            setArrastando(null);
            setAlvo(null);
          }}
          onAbrir={() => onAbrir(r.id)}
          onMoverUmaCasa={onMoverUmaCasa}
          onSalvar={onSalvar}
          onRemover={onRemover}
          onAplicar={onAplicar}
          onIrPara={onIrPara}
        />
      ))}
    </div>
  );
}

function Linha({
  rule: r,
  posicao,
  categories,
  ordenavel,
  noTopo,
  noFim,
  aberta,
  destacada,
  arrastando,
  alvoDeDrop,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDrop,
  onAbrir,
  onMoverUmaCasa,
  onSalvar,
  onRemover,
  onAplicar,
  onIrPara,
}: {
  rule: Rule;
  posicao: number;
  categories: Category[];
  ordenavel: boolean;
  noTopo: boolean;
  noFim: boolean;
  aberta: boolean;
  destacada: boolean;
  arrastando: boolean;
  alvoDeDrop: boolean;
  onDragStart: () => void;
  onDragEnd: () => void;
  onDragOver: () => void;
  onDrop: () => void;
  onAbrir: () => void;
  onMoverUmaCasa: (id: number, direcao: -1 | 1) => void;
  onSalvar: (id: number, body: Parameters<typeof api.updateRule>[1]) => void;
  onRemover: (r: Rule) => void;
  onAplicar: (r: Rule) => void;
  onIrPara: (id: number) => void;
}) {
  const [editando, setEditando] = useState(false);
  const [rascunho, setRascunho] = useState(r.pattern);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editando) input.current?.select();
  }, [editando]);

  const desligada = r.enabled === 0;

  function salvarPadrao() {
    const novo = rascunho.trim();
    setEditando(false);
    if (!novo || novo === r.pattern) {
      setRascunho(r.pattern);
      return;
    }
    onSalvar(r.id, { pattern: novo });
  }

  return (
    <div
      id={`regra-${r.id}`}
      onDragOver={(e) => {
        if (!ordenavel) return;
        e.preventDefault();
        onDragOver();
      }}
      onDrop={(e) => {
        if (!ordenavel) return;
        e.preventDefault();
        onDrop();
      }}
      className={`border-b border-line/60 transition-colors duration-150 last:border-b-0 ${
        arrastando ? 'opacity-40' : ''
      } ${alvoDeDrop ? 'border-t-2 border-t-accent' : ''} ${
        destacada ? 'bg-accent/[0.1]' : aberta ? 'bg-surface-2' : ''
      }`}
    >
      <div className={`${COLS} px-4 py-2 sm:px-5`}>
        {/* Pegador: só ele é arrastável, para não brigar com o texto e o input. */}
        <span
          draggable={ordenavel}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          title={ordenavel ? 'Arraste para mudar a ordem' : 'Limpe a busca e o filtro para reordenar'}
          className={`flex justify-center ${ordenavel ? 'cursor-grab text-ink-3 hover:text-ink active:cursor-grabbing' : 'cursor-not-allowed text-ink-3/30'}`}
        >
          <GripVertical className="size-4" aria-hidden />
        </span>

        <span className="text-right mono text-[11px] text-ink-3">{posicao}</span>

        <div className="min-w-0">
          <div className="flex items-center gap-2">
            {editando ? (
              <input
                ref={input}
                value={rascunho}
                autoFocus
                onChange={(e) => setRascunho(e.target.value)}
                onBlur={salvarPadrao}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') salvarPadrao();
                  if (e.key === 'Escape') {
                    setRascunho(r.pattern);
                    setEditando(false);
                  }
                }}
                className="w-full border border-line-strong bg-surface px-2 py-1 text-[12.5px] mono text-ink"
              />
            ) : (
              <button
                onClick={() => setEditando(true)}
                title={`${r.pattern}

Clique para editar`}
                className={`min-w-0 truncate text-left text-[12.5px] mono hover:underline ${
                  desligada ? 'text-ink-3 line-through' : 'text-ink'
                }`}
              >
                {r.pattern}
              </button>
            )}
            <button
              onClick={() => onSalvar(r.id, { isRegex: r.is_regex === 0 })}
              type="button"
              title={r.is_regex ? 'É uma expressão regular — clique para tratar como texto' : 'É texto literal — clique para tratar como expressão regular'}
              className={`shrink-0 border px-1.5 text-[10px] leading-4 transition-colors duration-100 cursor-pointer ${
                r.is_regex
                  ? 'border-savings/30 bg-savings-soft text-savings'
                  : 'border-line text-ink-3 hover:text-ink'
              }`}
            >
              {r.is_regex ? 'regex' : 'texto'}
            </button>

            <Sinais rule={r} onIrPara={onIrPara} />
          </div>

        </div>

        <div className="flex min-w-0 max-w-[230px] items-center gap-1.5">
          {/* O mesmo sinal de categoria do resto do app, ao lado do seletor. */}
          <CategoryIcon icon={r.category_icon} color={r.category_color} className="size-3.5" />
          <Select
            value={r.category_id}
            className="min-w-0 flex-1"
            ariaLabel={`Categoria da regra ${r.pattern}`}
            onChange={(v) => onSalvar(r.id, { categoryId: Number(v) })}
          >
            {(['expense', 'income', 'savings'] as TxType[]).map((t) => (
              <optgroup key={t} label={GRUPO[t]}>
                {categories
                  .filter((c) => c.type === t && (c.archived === 0 || c.id === r.category_id))
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </optgroup>
            ))}
          </Select>
        </div>

        <Alcance rule={r} onAbrir={onAbrir} aberta={aberta} />

        <div className="flex items-center justify-end gap-0.5">
          {/* As setas andam na lista INTEIRA -- "uma posição acima" tem
              resposta mesmo com filtro ligado; "solte antes de quem", não. */}
          <MiniBotao label="Subir uma posição" disabled={noTopo} onClick={() => onMoverUmaCasa(r.id, -1)}>
            <ArrowUp className="size-3" aria-hidden />
          </MiniBotao>
          <MiniBotao label="Descer uma posição" disabled={noFim} onClick={() => onMoverUmaCasa(r.id, 1)}>
            <ArrowDown className="size-3" aria-hidden />
          </MiniBotao>
          <MiniBotao
            label={desligada ? 'Ligar regra' : 'Desligar regra'}
            onClick={() => onSalvar(r.id, { enabled: desligada })}
            apagado={desligada}
          >
            <Power className="size-3" aria-hidden />
          </MiniBotao>
          <MiniBotao
            label={r.wouldChange > 0 ? `Aplicar esta regra a ${r.wouldChange} lançamento(s)` : 'Nada a aplicar'}
            disabled={r.wouldChange === 0 || desligada}
            onClick={() => onAplicar(r)}
          >
            <Play className="size-3" aria-hidden />
          </MiniBotao>
          <MiniBotao label="Remover regra" onClick={() => onRemover(r)} perigo>
            <Trash2 className="size-3" aria-hidden />
          </MiniBotao>
        </div>
      </div>

      {aberta && <Pegos ruleId={r.id} onIrPara={onIrPara} />}
    </div>
  );
}

function MiniBotao({
  children,
  label,
  onClick,
  disabled,
  perigo,
  apagado,
}: {
  children: React.ReactNode;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  perigo?: boolean;
  /** Regra desligada: o botão fica riscado de cor, não a linha inteira. */
  apagado?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      className={`inline-flex size-6 cursor-pointer items-center justify-center text-[11px] leading-none transition-colors duration-100 hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-30 ${
        apagado ? 'text-warn' : 'text-ink-3'
      } ${perigo ? 'hover:text-expense' : 'hover:text-ink'}`}
    >
      {children}
    </button>
  );
}

/** As etiquetas que explicam por que uma regra não faz o que você esperava. */
function Sinais({ rule: r, onIrPara }: { rule: Rule; onIrPara: (id: number) => void }) {
  const sinais: React.ReactNode[] = [];

  if (r.invalid) {
    sinais.push(
      <Badge key="inv" tone="expense" title="O motor ignora esta regra">
        regex inválido
      </Badge>,
    );
  }
  if (r.enabled === 0) {
    sinais.push(
      <Badge key="off" tone="neutral">
        desligada
      </Badge>,
    );
  }
  if (!r.invalid && r.matches === 0) {
    sinais.push(
      <Badge key="zero" tone="neutral" title="Nenhum lançamento de hoje casa com este padrão">
        não pega nada
      </Badge>,
    );
  }
  if (r.lostToOther > 0 && r.shadowedBy) {
    sinais.push(
      <button
        key="sombra"
        onClick={() => onIrPara(r.shadowedBy!.id)}
        title={`Ver a regra "${r.shadowedBy.pattern}"`}
        className="cursor-pointer"
      >
        {/* Âmbar só quando a regra não vence nada: aí a briga é um problema.
            Quando ela ainda vence a maioria, a divisão costuma ser desejada. */}
        <Badge tone={r.wins === 0 ? 'warn' : 'neutral'}>
          {r.lostToOther} vão para {r.shadowedBy.categoryName} por &ldquo;{r.shadowedBy.pattern.slice(0, 22)}
          {r.shadowedBy.pattern.length > 22 ? '…' : ''}&rdquo;
        </Badge>
      </button>,
    );
  }
  if (r.wouldChange > 0) {
    sinais.push(
      <Badge key="mudaria" tone="warn" title="Aplicar a regra moveria estes lançamentos">
        {r.wouldChange} mudariam
      </Badge>,
    );
  }
  if (r.manual > 0) {
    sinais.push(
      <Badge key="manual" tone="neutral" title="Você escolheu a categoria destes na mão; regra nenhuma encosta">
        {r.manual} na mão
      </Badge>,
    );
  }

  if (sinais.length === 0) return null;
  return <div className="flex shrink-0 items-center gap-1.5">{sinais}</div>;
}

/** Quanto a regra pega — e o botão que abre a lista do que ela pegou. */
function Alcance({ rule: r, aberta, onAbrir }: { rule: Rule; aberta: boolean; onAbrir: () => void }) {
  const fracao = r.matches > 0 ? r.wins / r.matches : 0;
  return (
    <button
      onClick={onAbrir}
      disabled={r.matches === 0}
      title={r.matches === 0 ? 'Não há o que listar' : 'Ver os lançamentos que esta regra pega'}
      className="group flex cursor-pointer flex-col items-end gap-1 disabled:cursor-default"
    >
      <span className="flex items-baseline gap-1.5 text-[12px] leading-none">
        <span className={`mono text-[13px] ${r.wins > 0 ? 'text-ink' : 'text-ink-3'}`}>{r.wins}</span>
        <span className="text-[11px] text-ink-3">vence</span>
        {r.matches > 0 &&
          (aberta ? (
            <ChevronDown className="size-3.5 text-ink-3" aria-hidden />
          ) : (
            <ChevronRight className="size-3.5 text-ink-3 group-hover:text-ink" aria-hidden />
          ))}
      </span>
      {r.matches !== r.wins && (
        <span className="text-[10.5px] text-ink-3">
          de <span className="mono">{r.matches}</span> que casam
        </span>
      )}
      {r.matches > 0 && (
        <span className="h-[3px] w-full max-w-[92px] bg-line">
          <span
            className={`block h-full ${r.wins > 0 ? 'bg-income' : 'bg-warn'}`}
            style={{ width: `${Math.max(fracao, r.wins > 0 ? 0.04 : 1) * 100}%` }}
          />
        </span>
      )}
    </button>
  );
}

/* ------------------------------------------------------------------ *
 * Os lançamentos que a regra pega
 * ------------------------------------------------------------------ */

const STATUS: Record<RuleMatch['status'], { label: string; tone: 'income' | 'warn' | 'neutral' | 'expense' }> = {
  vence: { label: 'esta regra pega', tone: 'income' },
  protegido: { label: 'escolhido na mão', tone: 'neutral' },
  ofuscada: { label: 'outra pega antes', tone: 'warn' },
  nenhuma: { label: 'nenhuma regra pega', tone: 'expense' },
};

/** Quantos lançamentos a linha aberta mostra antes de você pedir o resto. */
const PRIMEIROS = 25;

function Pegos({ ruleId, onIrPara }: { ruleId: number; onIrPara: (id: number) => void }) {
  const [dados, setDados] = useState<{ total: number; items: RuleMatch[] } | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [tudo, setTudo] = useState(false);

  useEffect(() => {
    setDados(null);
    setTudo(false);
    api
      .ruleMatches(ruleId)
      .then(setDados)
      .catch((e) => setErro(e instanceof Error ? e.message : String(e)));
  }, [ruleId]);

  if (erro) return <div className="px-4 pb-3 sm:px-5"><ErrorBox message={erro} /></div>;
  if (!dados) return <div className="px-4 pb-4 sm:px-5"><Skeleton className="h-16" /></div>;
  if (dados.items.length === 0) {
    return (
      <div className="px-4 pb-4 text-xs text-ink-3 sm:px-5">Nenhum lançamento casa com esta regra hoje.</div>
    );
  }

  const mostrados = tudo ? dados.items : dados.items.slice(0, PRIMEIROS);

  return (
    <div className="border-t border-line bg-surface px-4 py-3 sm:px-5">
      <p className="mb-2 text-[11px] text-ink-3">
        {dados.total} lançamento(s) casam com esta regra
        {dados.items.length < dados.total && ` · o servidor devolveu os ${dados.items.length} mais recentes`}
        {mostrados.length < dados.items.length && ` · mostrando ${mostrados.length}`}
      </p>
      <table className="w-full text-[12px]">
        <tbody>
          {mostrados.map((m) => (
            <tr key={m.id} className="border-b border-line/50 last:border-0">
              <td className="w-20 py-1.5 pr-3 mono text-[11px] text-ink-3">{formatDate(m.date)}</td>
              <td className="py-1.5 pr-3">
                <span className="line-clamp-1">{m.description}</span>
              </td>
              <td className="w-40 py-1.5 pr-3 text-ink-3">
                <span className="truncate">{m.categoryName ?? 'sem categoria'}</span>
              </td>
              <td className="w-24 py-1.5 pr-3 text-right mono">{BRL.format(m.amount)}</td>
              <td className="w-52 py-1.5 text-right">
                {m.status === 'ofuscada' && m.winner ? (
                  <button onClick={() => onIrPara(m.winner!.id)} className="cursor-pointer" title={`Ver a regra "${m.winner.pattern}"`}>
                    <Badge tone="warn">
                      {m.winner.pattern.slice(0, 20)}
                      {m.winner.pattern.length > 20 ? '…' : ''} pega antes
                    </Badge>
                  </button>
                ) : (
                  <Badge tone={STATUS[m.status].tone}>
                    {STATUS[m.status].label}
                    {m.changes && ' · mudaria'}
                  </Badge>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {mostrados.length < dados.items.length && (
        <button
          onClick={() => setTudo(true)}
          className="mt-2 cursor-pointer text-[11px] text-ink-3 underline decoration-dotted hover:text-ink"
        >
          Ver os outros {dados.items.length - mostrados.length}
        </button>
      )}
    </div>
  );
}
