import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown, ArrowUp, ChevronsUpDown, Eye, EyeOff, Search, Sparkles, X,
} from 'lucide-react';
import {
  api, BRL_CENTS, formatOriginal, formatDate, MONTHS,
  type Account, type Category, type Transaction, type TransactionPage, type TxType,
} from '../api.ts';
import {
  Badge, Button, Card, Empty, ErrorBox, Input, Select,
  TableSkeleton, useToast,
} from '../components/ui.tsx';
import { shiftPeriod } from '../components/PeriodPicker.tsx';
import { CategoryIcon } from '../components/CategoryIcon.tsx';
import { MODE_HELP, useAppState, type Drill } from '../AppState.tsx';
import { useShortcuts } from '../hooks/useShortcuts.ts';

type SortKey = 'effective_date' | 'date' | 'amount' | 'description' | 'category' | 'account';
const PAGE_SIZE = 100;

export default function Transactions() {
  const toast = useToast();
  const { period, setPeriod, mode, readDrill, syncFilters } = useAppState();

  // Os filtros vêm da URL: de um clique no Painel, de um link guardado ou do
  // Voltar. Lidos na montagem — a lista remonta a cada navegação, e o mês de
  // destino de um alerta já chegou pela URL junto com eles.
  const drill = useRef(readDrill()).current;

  const [search, setSearch] = useState(drill?.search ?? '');
  const [debounced, setDebounced] = useState(drill?.search ?? '');

  const [uncategorized, setUncategorized] = useState(drill?.uncategorized ?? false);
  const [includeIgnored, setIncludeIgnored] = useState(drill?.includeIgnored ?? false);
  const [type, setType] = useState<TxType | ''>(drill?.type ?? '');
  const [accountId, setAccountId] = useState<number | ''>(drill?.accountId ?? '');
  const [categoryId, setCategoryId] = useState<number | ''>(drill?.categoryId ?? '');
  const [minAmount, setMinAmount] = useState(drill?.minAmount ? String(drill.minAmount) : '');
  const [sort, setSort] = useState<SortKey>('date');
  const [dir, setDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(0);

  const [data, setData] = useState<TransactionPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [categories, setCategories] = useState<Category[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());

  /** Id da linha cujo apelido está sendo editado. */
  const [renaming, setRenaming] = useState<number | null>(null);
  // Esc precisa avisar o `onBlur` — que é quem salva — para não salvar.
  const cancelRename = useRef(false);

  const searchRef = useRef<HTMLInputElement>(null);

  // Digitar não pode disparar uma consulta por tecla.
  useEffect(() => {
    const t = setTimeout(() => setDebounced(search), 300);
    return () => clearTimeout(t);
  }, [search]);

  /*
   * O filtro que você mexeu volta para a URL, sem empilhar no histórico. É o
   * que faz o Voltar de outra tela reabrir a lista do jeito que você deixou —
   * e um link copiado abrir a mesma lista.
   */
  useEffect(() => {
    const f: Drill = {};
    if (debounced) f.search = debounced;
    if (type) f.type = type;
    if (categoryId) f.categoryId = categoryId;
    if (accountId) f.accountId = accountId;
    if (minAmount && Number(minAmount) > 0) f.minAmount = Number(minAmount);
    if (uncategorized) f.uncategorized = true;
    if (includeIgnored) f.includeIgnored = true;
    syncFilters(Object.keys(f).length > 0 ? f : null);
  }, [debounced, type, categoryId, accountId, minAmount, uncategorized, includeIgnored, syncFilters]);

  // Qualquer mudança de filtro devolve para a primeira página: manter o
  // offset antigo mostraria uma página vazia sem explicação.
  useEffect(() => {
    setPage(0);
    setSelected(new Set());
  }, [period, mode, debounced, uncategorized, includeIgnored, type, accountId, categoryId, minAmount, sort, dir]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await api.transactions({
        year: period.year,
        month: period.month ?? undefined,
        search: debounced || undefined,
        mode,
        uncategorized: uncategorized || undefined,
        includeIgnored: includeIgnored || undefined,
        type: type || undefined,
        accountId: accountId || undefined,
        categoryId: categoryId || undefined,
        minAmount: minAmount ? Number(minAmount) : undefined,
        sort,
        dir,
        limit: PAGE_SIZE,
        offset: page * PAGE_SIZE,
      });
      setData(result);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [period, mode, debounced, uncategorized, includeIgnored, type, accountId, categoryId, minAmount, sort, dir, page]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    Promise.all([api.categories(), api.accounts()])
      .then(([c, a]) => {
        setCategories(c);
        setAccounts(a);
      })
      .catch(() => {});
  }, []);

  /** Cor e icone da categoria, por id: a linha da tabela usa os mesmos do grafico. */
  const byId = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const rows = data?.rows ?? [];

  useShortcuts([
    { key: '/', description: 'Buscar', run: () => searchRef.current?.focus() },
    { key: 'u', description: 'Só sem categoria', run: () => setUncategorized((v) => !v) },
    { key: 'a', description: 'Selecionar página', run: () => setSelected(new Set(rows.map((r) => r.id))) },
    { key: 'arrowleft', description: 'Período anterior', run: () => setPeriod((p) => shiftPeriod(p, -1)) },
    { key: 'arrowright', description: 'Próximo período', run: () => setPeriod((p) => shiftPeriod(p, 1)) },
    {
      key: 'escape',
      description: 'Limpar seleção',
      allowInInput: true,
      run: () => {
        setSelected(new Set());
        searchRef.current?.blur();
      },
    },
  ]);

  function toggleSort(key: SortKey) {
    if (sort === key) setDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSort(key);
      setDir(key === 'description' || key === 'category' || key === 'account' ? 'asc' : 'desc');
    }
  }

  /** Clique com Shift estende a seleção a partir da última linha marcada. */
  const lastClicked = useRef<number | null>(null);
  function toggleRow(id: number, shift: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (shift && lastClicked.current !== null) {
        const from = rows.findIndex((r) => r.id === lastClicked.current);
        const to = rows.findIndex((r) => r.id === id);
        if (from !== -1 && to !== -1) {
          const [a, b] = from < to ? [from, to] : [to, from];
          for (let i = a; i <= b; i += 1) next.add(rows[i]!.id);
          return next;
        }
      }
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    lastClicked.current = id;
  }

  async function bulkCategorize(catId: number) {
    const ids = [...selected];
    const category = categories.find((c) => c.id === catId);
    // Guarda o estado anterior para o "Desfazer" do toast.
    const before = rows.filter((r) => selected.has(r.id)).map((r) => ({ id: r.id, categoryId: r.category_id }));

    try {
      const r = await api.bulkUpdate({ ids, categoryId: catId });
      setSelected(new Set());
      await load();
      toast.push(
        r.group > ids.length
          ? `${ids.length} lançamento(s) em ${category?.name ?? 'categoria'} — ${r.group - ids.length} parcela(s) irmã(s) foram junto.`
          : `${ids.length} lançamento(s) em ${category?.name ?? 'categoria'}.`,
        'success',
        async () => {
          // Desfaz item a item: cada linha volta para a categoria que tinha.
          const groups = new Map<number | null, number[]>();
          for (const b of before) {
            const list = groups.get(b.categoryId) ?? [];
            list.push(b.id);
            groups.set(b.categoryId, list);
          }
          for (const [cid, gids] of groups) await api.bulkUpdate({ ids: gids, categoryId: cid });
          await load();
        },
      );
    } catch (e) {
      toast.push(e instanceof Error ? e.message : String(e), 'error');
    }
  }

  async function bulkIgnore(ignored: boolean) {
    const ids = [...selected];
    try {
      await api.bulkUpdate({ ids, ignored });
      setSelected(new Set());
      await load();
      toast.push(
        ignored
          ? `${ids.length} marcado(s) como transferência interna — fora dos totais.`
          : `${ids.length} devolvido(s) aos totais.`,
        'success',
        async () => {
          await api.bulkUpdate({ ids, ignored: !ignored });
          await load();
        },
      );
    } catch (e) {
      toast.push(e instanceof Error ? e.message : String(e), 'error');
    }
  }

  /**
   * O mesmo "fora dos totais" do bloco de seleção, mas para uma linha só.
   *
   * O caso que motivou: um pagamento de fatura no meio de trezentos
   * lançamentos. Selecionar, rolar até o topo e usar a barra de ações para
   * uma linha é atrito o bastante para você não fazer — e o mês continua
   * inflado.
   */
  async function toggleIgnore(tx: Transaction) {
    const ignored = tx.ignored !== 1;
    try {
      await api.bulkUpdate({ ids: [tx.id], ignored });
      await load();
      toast.push(
        ignored ? 'Fora dos totais. Continua aqui na lista.' : 'De volta aos totais.',
        'success',
        async () => {
          await api.bulkUpdate({ ids: [tx.id], ignored: !ignored });
          await load();
        },
      );
    } catch (e) {
      toast.push(e instanceof Error ? e.message : String(e), 'error');
    }
  }

  async function categorizeOne(tx: Transaction, catId: number, createRule: boolean) {
    try {
      const result = await api.updateTransaction(tx.id, {
        categoryId: catId,
        createRule,
        rulePattern: createRule ? suggestPattern(tx.description) : undefined,
      });
      await load();
      if (createRule) {
        toast.push(
          `Regra "${suggestPattern(tx.description)}" criada — ${result.applied} lançamento(s) categorizados.`,
        );
      } else if (result.typeChanged) {
        // Mudar de tipo muda o sinal e sai da conta de renda ou de despesa.
        // Um toast silencioso aqui esconderia a parte que mais importa.
        toast.push(
          result.typeChanged === 'savings'
            ? tx.type === 'income'
              ? `Virou resgate: ${BRL_CENTS.format(tx.amount)} saíram da renda e entraram como poupança negativa.`
              : `Virou aporte: ${BRL_CENTS.format(tx.amount)} saíram das despesas e entraram como poupança.`
            : `Voltou a contar como ${TYPE_LABEL[result.typeChanged].toLowerCase()}.`,
        );
      } else if (result.group > 1) {
        toast.push(`Categoria aplicada às ${result.group} parcelas da compra.`);
      }
    } catch (e) {
      toast.push(e instanceof Error ? e.message : String(e), 'error');
    }
  }

  /**
   * Apelidar: dar à compra o nome que você usa para pensar nela.
   *
   * "PAGSEGURO *LOJADOJOAO" não diz nada, e numa parcela isso reaparece por
   * doze meses. A descrição original fica guardada — ela é a prova do que o
   * banco mandou, e as regras de categorização dependem dela.
   *
   * Numa parcela o apelido vale para a compra inteira, porque é uma compra só.
   */
  async function saveAlias(tx: Transaction, valor: string) {
    setRenaming(null);
    if (cancelRename.current) {
      cancelRename.current = false;
      return;
    }
    const novo = valor.trim();
    if (novo === (tx.alias ?? '')) return;

    try {
      const r = await api.updateTransaction(tx.id, { alias: novo || null });
      await load();
      toast.push(
        novo
          ? r.group > 1
            ? `Apelidado nas ${r.group} parcelas da compra.`
            : 'Apelido salvo.'
          : 'Apelido removido — voltou a descrição do extrato.',
        'success',
        async () => {
          await api.updateTransaction(tx.id, { alias: tx.alias });
          await load();
        },
      );
    } catch (e) {
      toast.push(e instanceof Error ? e.message : String(e), 'error');
    }
  }

  const activeFilters = useMemo(
    () =>
      [
        type && { label: `Tipo: ${TYPE_LABEL[type]}`, clear: () => setType('') },
        accountId && {
          label: `Conta: ${accounts.find((a) => a.id === accountId)?.name ?? ''}`,
          clear: () => setAccountId(''),
        },
        categoryId && {
          label: `Categoria: ${categories.find((c) => c.id === categoryId)?.name ?? ''}`,
          clear: () => setCategoryId(''),
        },
        minAmount && { label: `A partir de R$ ${minAmount}`, clear: () => setMinAmount('') },
        uncategorized && { label: 'Sem categoria', clear: () => setUncategorized(false) },
        includeIgnored && { label: 'Incluindo internas', clear: () => setIncludeIgnored(false) },
      ].filter(Boolean) as { label: string; clear: () => void }[],
    [type, accountId, categoryId, minAmount, uncategorized, includeIgnored, accounts, categories],
  );

  const totalPages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;
  const allOnPageSelected = rows.length > 0 && rows.every((r) => selected.has(r.id));

  return (
    <div className="space-y-4">
      {/* Controles sempre à mostra: nada de painel escondido atrás de um botão.
          A primeira linha é o essencial — o que é gasto, o que é entrada e a
          busca; a segunda afina por conta, categoria e valor. */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          {/* O período mora na barra superior e vale para o app inteiro. */}
          <span className="sr-only">{MODE_HELP[mode]}</span>

          <Segmented value={type} onChange={setType} />

          <div className="relative min-w-56 flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-3" aria-hidden />
            <Input
              inputRef={searchRef}
              value={search}
              onChange={setSearch}
              ariaLabel="Buscar lançamentos"
              placeholder="Buscar descrição ou estabelecimento…    /"
              className="pl-8"
            />
            {search && (
              <button
                onClick={() => setSearch('')}
                aria-label="Limpar busca"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-3 hover:text-ink cursor-pointer"
              >
                <X className="size-3.5" aria-hidden />
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={accountId}
            onChange={(v) => setAccountId(v ? Number(v) : '')}
            ariaLabel="Conta"
            className="w-44"
          >
            <option value="">Todas as contas</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>{a.name}</option>
            ))}
          </Select>

          <Select
            value={categoryId}
            onChange={(v) => setCategoryId(v ? Number(v) : '')}
            ariaLabel="Categoria"
            className="w-52"
          >
            <option value="">Todas as categorias</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </Select>

          <div className="relative w-28">
            <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[11px] text-ink-3">R$</span>
            <Input
              value={minAmount}
              onChange={setMinAmount}
              type="number"
              placeholder="mín."
              ariaLabel="Valor mínimo"
              className="pl-7"
            />
          </div>

          <Button
            variant={uncategorized ? 'primary' : 'ghost'}
            size="sm"
            onClick={() => setUncategorized((v) => !v)}
            title="Só sem categoria (u)"
          >
            <Sparkles className="size-3.5" aria-hidden />
            Sem categoria
          </Button>

          <Button
            variant={includeIgnored ? 'primary' : 'ghost'}
            size="sm"
            onClick={() => setIncludeIgnored((v) => !v)}
            title="Mostrar também transferências internas (pagamento de fatura, aplicação)"
          >
            {includeIgnored ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5" />}
            Internas
          </Button>

          {activeFilters.length > 0 && (
            <button
              onClick={() => {
                setType('');
                setAccountId('');
                setCategoryId('');
                setMinAmount('');
                setUncategorized(false);
                setIncludeIgnored(false);
              }}
              className="ml-auto text-xs text-ink-3 underline underline-offset-2 hover:text-ink cursor-pointer"
            >
              limpar filtros
            </button>
          )}
        </div>
      </div>

      {error && <ErrorBox message={error} onRetry={load} />}

      {/* Resumo do que está filtrado */}
      {data && !loading && (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 px-1 text-sm text-ink-2">
          <span>
            <strong className="tnum text-ink">{data.total.toLocaleString('pt-BR')}</strong> lançamento(s)
          </span>
          {data.expense > 0 && (
            <span>
              saídas <strong className="tnum text-expense">{BRL_CENTS.format(data.expense)}</strong>
            </span>
          )}
          {data.income > 0 && (
            <span>
              entradas <strong className="tnum text-income">{BRL_CENTS.format(data.income)}</strong>
            </span>
          )}
        </div>
      )}

      {/* Barra de ação em massa */}
      {selected.size > 0 && (
        <div className="sticky top-[60px] z-20 flex flex-wrap items-center gap-2 rounded-[var(--radius-control)] border border-savings/40 bg-savings-soft px-3 py-2 shadow-[var(--shadow-card)]">
          <span className="text-sm font-medium text-savings">
            {selected.size} selecionado(s)
          </span>
          <Select
            value=""
            ariaLabel="Categorizar selecionados"
            onChange={(v) => v && bulkCategorize(Number(v))}
            className="w-52"
          >
            <option value="">Categorizar como…</option>
            {(['expense', 'income', 'savings'] as TxType[]).map((t) => (
              <optgroup key={t} label={TYPE_LABEL[t]}>
                {categories.filter((c) => c.type === t).map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </optgroup>
            ))}
          </Select>
          <Button variant="ghost" size="sm" onClick={() => bulkIgnore(!includeIgnored)}>
            {includeIgnored ? 'Devolver aos totais' : 'Marcar como transferência interna'}
          </Button>
          <Button variant="subtle" size="sm" onClick={() => setSelected(new Set())}>
            Limpar seleção
          </Button>
        </div>
      )}

      <Card bodyClass="p-0">
        {loading ? (
          <div className="p-5">
            <TableSkeleton rows={10} cols={6} />
          </div>
        ) : rows.length === 0 ? (
          <Empty title="Nenhum lançamento com esses filtros">
            Ajuste o período ou limpe os filtros. Se ainda não importou nada, use “Contas &amp; Sync”.
          </Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-10 bg-surface-2">
                <tr className="border-b border-line text-left text-[11px] uppercase tracking-wide text-ink-3">
                  <th className="w-9 px-3 py-2">
                    <input
                      type="checkbox"
                      checked={allOnPageSelected}
                      aria-label="Selecionar todos da página"
                      onChange={(e) =>
                        setSelected(e.target.checked ? new Set(rows.map((r) => r.id)) : new Set())
                      }
                      className="cursor-pointer"
                    />
                  </th>
                  <Th label="Compra" sortKey="date" {...{ sort, dir, toggleSort }} />
                  <Th label="Competência" sortKey="effective_date" {...{ sort, dir, toggleSort }} />
                  <Th label="Descrição" sortKey="description" {...{ sort, dir, toggleSort }} />
                  <Th label="Conta" sortKey="account" {...{ sort, dir, toggleSort }} />
                  <Th label="Valor" sortKey="amount" align="right" {...{ sort, dir, toggleSort }} />
                  <Th label="Categoria" sortKey="category" {...{ sort, dir, toggleSort }} />
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody>
                {rows.map((tx) => {
                  const isSelected = selected.has(tx.id);
                  return (
                    <tr
                      key={tx.id}
                      className={`border-b border-line/60 transition-colors duration-100 last:border-0 ${
                        isSelected ? 'bg-savings-soft' : 'hover:bg-surface-2'
                      } ${tx.ignored ? 'opacity-50' : ''}`}
                    >
                      <td className="px-3 py-1.5">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          aria-label={`Selecionar ${tx.alias ?? tx.description}`}
                          onChange={() => {}}
                          onClick={(e) => toggleRow(tx.id, e.shiftKey)}
                          className="cursor-pointer"
                        />
                      </td>
                      <td className="whitespace-nowrap px-3 py-1.5 tnum text-ink-2">{formatDate(tx.date)}</td>
                      <td className="whitespace-nowrap px-3 py-1.5 tnum text-ink-3">
                        {tx.effective_date !== tx.date ? formatDate(tx.effective_date) : '—'}
                      </td>
                      <td className="max-w-[26rem] px-3 py-1.5">
                        {renaming === tx.id ? (
                          <input
                            autoFocus
                            defaultValue={tx.alias ?? ''}
                            placeholder={tx.description}
                            aria-label="Apelido do lançamento"
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') e.currentTarget.blur();
                              if (e.key === 'Escape') {
                                // Sinaliza ANTES do blur, que é quem salva.
                                cancelRename.current = true;
                                e.currentTarget.blur();
                              }
                            }}
                            onBlur={(e) => saveAlias(tx, e.currentTarget.value)}
                            className="w-full rounded border border-line bg-surface px-1.5 py-0.5 text-sm text-ink"
                          />
                        ) : (
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => setRenaming(tx.id)}
                              title={
                                tx.alias
                                  ? `Você apelidou. No extrato: ${tx.description}`
                                  : `${tx.description} — clique para dar um nome que você reconheça`
                              }
                              className="truncate text-left hover:underline decoration-dotted underline-offset-2 cursor-text"
                            >
                              {tx.alias ?? tx.description}
                            </button>
                            {tx.installment_total && (
                              <Badge tone="warn" title="Compra parcelada — categoria e apelido valem para todas as parcelas">
                                {tx.installment_current}/{tx.installment_total}
                              </Badge>
                            )}
                            {tx.ignored === 1 && <Badge title="Fora dos totais">interna</Badge>}
                          </div>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-1.5 text-ink-3">{tx.account_name ?? '—'}</td>
                      <td
                        className={`whitespace-nowrap px-3 py-1.5 text-right tnum font-medium ${
                          tx.type === 'income' ? 'text-income' : tx.type === 'savings' ? 'text-savings' : 'text-ink'
                        }`}
                      >
                        {tx.type === 'income' || (tx.type === 'savings' && tx.amount >= 0) ? '+' : '−'}
                        {BRL_CENTS.format(Math.abs(tx.amount))}
                        {tx.original_currency && tx.original_amount != null && (
                          <span
                            className="block text-[11px] font-normal text-ink-3"
                            title={`Compra em ${tx.original_currency}; convertida para real no valor acima`}
                          >
                            {formatOriginal(tx.original_amount, tx.original_currency)}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-1.5">
                        {/* O ícone e a cor são os mesmos do gráfico: dá para
                            varrer a coluna sem ler nome por nome. */}
                        <span className="flex items-center gap-1.5">
                          <CategoryIcon
                            icon={byId.get(tx.category_id ?? -1)?.icon}
                            color={byId.get(tx.category_id ?? -1)?.color ?? 'var(--color-warn)'}
                            className="size-3.5"
                          />
                          <select
                            value={tx.category_id ?? ''}
                            aria-label={`Categoria de ${tx.alias ?? tx.description}`}
                            onChange={(e) => categorizeOne(tx, Number(e.target.value), false)}
                            className={`w-36 cursor-pointer rounded border px-1.5 py-1 text-xs transition-colors duration-150 ${
                              tx.category_id
                                ? 'border-line bg-surface text-ink'
                                : 'border-warn/50 bg-warn-soft text-warn'
                            }`}
                          >
                            <option value="">— sem categoria —</option>
                            {/*
                              Todos os tipos, não só o do lançamento.

                              A lista era filtrada por `c.type === tx.type`, e
                              isso fazia sentido enquanto categoria e tipo eram
                              coisas separadas. Agora a categoria MANDA no tipo:
                              mover uma receita para "Poupança > Carteira de
                              investimentos" é como se diz que aquilo foi
                              resgate, não renda. Filtrar por tipo trancava
                              justamente a ação que o alerta pede.

                              O tipo do próprio lançamento vem primeiro, porque
                              é o caso de todo dia; os outros ficam abaixo, a um
                              rolar de distância.
                            */}
                            {([tx.type, ...(['expense', 'income', 'savings'] as TxType[]).filter((t) => t !== tx.type)] as TxType[])
                              .map((t) => {
                                const lista = categories.filter((c) => c.type === t);
                                if (lista.length === 0) return null;
                                return (
                                  <optgroup key={t} label={TYPE_LABEL[t]}>
                                    {lista.map((c) => (
                                      <option key={c.id} value={c.id}>{c.name}</option>
                                    ))}
                                  </optgroup>
                                );
                              })}
                          </select>
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-1.5 text-right">
                        <div className="flex items-center justify-end gap-3">
                          {tx.category_id && (
                            <button
                              onClick={() => categorizeOne(tx, tx.category_id!, true)}
                              title={`Criar regra: toda descrição com “${suggestPattern(tx.description)}” cai nesta categoria`}
                              className="text-xs text-ink-3 underline decoration-dotted underline-offset-2 hover:text-ink cursor-pointer"
                            >
                              criar regra
                            </button>
                          )}
                          <button
                            onClick={() => toggleIgnore(tx)}
                            title={
                              tx.ignored === 1
                                ? 'Voltar a contar nos relatórios'
                                : 'Tirar dos totais sem apagar — para pagamento de fatura, transferência entre suas contas e afins'
                            }
                            className="text-xs text-ink-3 underline decoration-dotted underline-offset-2 hover:text-ink cursor-pointer"
                          >
                            {tx.ignored === 1 ? 'contar' : 'não contar'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {data && data.total > PAGE_SIZE && (
          <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-2.5 text-sm">
            <span className="text-ink-3 tnum">
              {page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, data.total)} de{' '}
              {data.total.toLocaleString('pt-BR')}
            </span>
            <div className="flex items-center gap-2">
              <Button variant="ghost" size="sm" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
                Anterior
              </Button>
              <span className="tnum text-ink-2">
                {page + 1} / {totalPages}
              </span>
              <Button
                variant="ghost"
                size="sm"
                disabled={page + 1 >= totalPages}
                onClick={() => setPage((p) => p + 1)}
              >
                Próxima
              </Button>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}

const TYPE_LABEL: Record<TxType, string> = {
  income: 'Receitas',
  expense: 'Despesas',
  savings: 'Poupança',
};

/**
 * O filtro que faltava à mão: um clique para ver só gasto, só entrada ou tudo.
 * Antes isso morava dentro do painel escondido; aqui é a primeira coisa da tela.
 * O ativo herda a cor do tipo (vermelho em despesa, verde em receita) para o
 * olho confirmar sem ler.
 */
const SEGMENTS: { value: TxType | ''; label: string; activeClass: string }[] = [
  { value: '', label: 'Tudo', activeClass: 'text-ink' },
  { value: 'expense', label: 'Despesas', activeClass: 'text-expense' },
  { value: 'income', label: 'Receitas', activeClass: 'text-income' },
  { value: 'savings', label: 'Poupança', activeClass: 'text-savings' },
];

function Segmented({
  value,
  onChange,
}: {
  value: TxType | '';
  onChange: (value: TxType | '') => void;
}) {
  return (
    <div className="inline-flex shrink-0 rounded-[var(--radius-control)] border border-line bg-surface-2 p-0.5">
      {SEGMENTS.map((s) => {
        const active = value === s.value;
        return (
          <button
            key={s.value || 'all'}
            type="button"
            onClick={() => onChange(s.value)}
            aria-pressed={active}
            className={`cursor-pointer rounded-[2px] px-3 py-1 text-[13px] transition-colors duration-100 ${
              active ? `bg-surface font-medium ${s.activeClass}` : 'text-ink-3 hover:text-ink'
            }`}
          >
            {s.label}
          </button>
        );
      })}
    </div>
  );
}

function Th({
  label,
  sortKey,
  sort,
  dir,
  toggleSort,
  align = 'left',
}: {
  label: string;
  sortKey: SortKey;
  sort: SortKey;
  dir: 'asc' | 'desc';
  toggleSort: (k: SortKey) => void;
  align?: 'left' | 'right';
}) {
  const active = sort === sortKey;
  const Icon = !active ? ChevronsUpDown : dir === 'asc' ? ArrowUp : ArrowDown;

  return (
    <th
      className="px-3 py-2 font-medium"
      // aria-sort comunica a ordenação para leitores de tela.
      aria-sort={active ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}
    >
      <button
        onClick={() => toggleSort(sortKey)}
        className={`inline-flex w-full items-center gap-1 cursor-pointer hover:text-ink ${
          align === 'right' ? 'justify-end' : ''
        } ${active ? 'text-ink' : ''}`}
      >
        {label}
        <Icon className={`size-3 ${active ? 'opacity-100' : 'opacity-40'}`} aria-hidden />
      </button>
    </th>
  );
}

/**
 * Extrai o miolo reconhecível da descrição para virar padrão de regra.
 * "Ifd*Ec Schossler Pizza" → "Ec Schossler Pizza"; tira o sufixo de parcela,
 * senão a regra só casaria com aquela parcela específica.
 */
function suggestPattern(description: string): string {
  return description
    .replace(/\s*[-–]?\s*parcela\s*\d{1,2}\s*\/\s*\d{1,2}\s*$/i, '')
    .replace(/\s*\d{1,2}\/\d{1,2}\s*$/, '')
    .replace(/^(ifd|ec|mp|pg|sf paga|wl)\s*\*\s*/i, '')
    .trim();
}
