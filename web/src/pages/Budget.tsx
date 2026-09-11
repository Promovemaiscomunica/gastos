/**
 * Orçamento — e o cadastro de categorias junto.
 *
 * Eram duas telas, e a separação não sobrevivia ao uso: para responder "quanto
 * ponho em Mercado?" você precisava saber se Mercado é essencial, e isso morava
 * na outra aba. A categoria É a linha do orçamento; agora ela é uma linha só.
 *
 * A grade de doze colunas virou uma coluna. O seletor de mês da barra de cima
 * já é global — as doze colunas repetiam ele e espremiam tudo o mais que a
 * linha precisa dizer. Quem quer o ano inteiro abre a linha.
 *
 * Ao lado do campo vazio fica o VALOR SUGERIDO, que é a diferença entre um
 * orçamento e uma planilha em branco: o app já sabe quanto você ganha e como
 * costuma gastar, então ele arrisca o número e deixa a decisão com você.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronRight, Plus } from 'lucide-react';
import {
  api, BRL, MONTHS, MONTHS_SHORT, TYPE_LABEL,
  type BudgetSuggestion, type Category, type CategorySuggestion, type IncomeKind, type TxType,
} from '../api.ts';
import { Badge, Button, Card, ErrorBox, Skeleton, useToast } from '../components/ui.tsx';
import { CategoryEditor, IncomeKindPicker, INCOME_KIND } from '../components/CategoryEditor.tsx';
import { CategoryIcon } from '../components/CategoryIcon.tsx';
import { useAppState } from '../AppState.tsx';

type BudgetMap = Map<string, number>; // `${categoryId}:${month}` -> valor

const ORDER: TxType[] = ['expense', 'income', 'savings'];

export default function Budget() {
  // O ano e o mês vêm da barra superior: um seletor só, para o app inteiro.
  const { period } = useAppState();
  const year = period.year;
  // "Ano inteiro" não é um mês orçável; nesse caso a coluna cai em janeiro.
  const month = period.month ?? 1;

  const [categories, setCategories] = useState<Category[] | null>(null);
  const [budgets, setBudgets] = useState<BudgetMap>(new Map());
  const [suggestion, setSuggestion] = useState<BudgetSuggestion | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [editing, setEditing] = useState<Category | 'new' | null>(null);
  const { push } = useToast();

  const load = useCallback(async () => {
    setError(null);
    try {
      const [cats, buds, sug] = await Promise.all([
        api.categories(),
        api.budgets(year),
        api.budgetSuggestion(),
      ]);
      setCategories(cats);
      setSuggestion(sug);
      const map: BudgetMap = new Map();
      for (const b of buds) map.set(`${b.category_id}:${b.month}`, b.amount);
      setBudgets(map);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [year]);

  useEffect(() => {
    load();
  }, [load]);

  const sugPorCategoria = useMemo(() => {
    const m = new Map<number, CategorySuggestion>();
    for (const c of suggestion?.categories ?? []) m.set(c.categoryId, c);
    return m;
  }, [suggestion]);

  async function save(categoryId: number, mes: number, value: number, untilDecember: boolean) {
    const key = `${categoryId}:${mes}`;
    setSaving(key);
    try {
      await api.setBudget({ year, month: mes, categoryId, amount: value, untilDecember });
      setBudgets((prev) => {
        const next = new Map(prev);
        const last = untilDecember ? 12 : mes;
        for (let m = mes; m <= last; m += 1) next.set(`${categoryId}:${m}`, value);
        return next;
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(null);
    }
  }

  async function patch(id: number, body: Parameters<typeof api.updateCategory>[1], msg: string) {
    try {
      await api.updateCategory(id, body);
      await load();
      push(msg);
    } catch (e) {
      push((e as Error).message, 'error');
    }
  }

  if (error) return <ErrorBox message={error} onRetry={load} />;
  if (!categories || !suggestion) return <Skeleton className="h-96" />;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="eyebrow">
          Orçamento · {period.month ? MONTHS[month - 1] : 'janeiro'} de {year}
        </h1>
        <p className="flex-1 text-xs text-ink-3">
          <kbd className="rounded border border-line-strong px-1">Enter</kbd> salva só este mês,{' '}
          <kbd className="rounded border border-line-strong px-1">Shift+Enter</kbd> replica até
          dezembro. Abra a linha para ver o ano e editar a categoria.
        </p>
        <Button onClick={() => setEditing('new')}>
          <Plus className="size-4" aria-hidden />
          Nova categoria
        </Button>
      </div>

      <Sugestao s={suggestion} />

      {ORDER.map((type) => {
        const rows = categories.filter((c) => c.type === type);
        if (rows.length === 0) return null;
        return (
          <Card key={type} bodyClass="p-0">
            <div className="flex items-center gap-3 border-b border-line px-5 py-2.5">
              <h2 className="flex-1 text-[11px] font-semibold uppercase tracking-[0.09em] text-ink-3">
                {TYPE_LABEL[type]}
              </h2>
              <span className="hidden w-24 shrink-0 text-right text-[10.5px] uppercase tracking-wide text-ink-3 sm:block">
                sugerido
              </span>
              <span className="w-24 shrink-0 text-right text-[10.5px] uppercase tracking-wide text-ink-3">
                orçado
              </span>
              <span className="hidden w-24 shrink-0 text-right text-[10.5px] uppercase tracking-wide text-ink-3 md:block">
                no ano
              </span>
            </div>

            <ul>
              {rows.map((cat) => (
                <Linha
                  key={cat.id}
                  cat={cat}
                  month={month}
                  budgets={budgets}
                  sug={sugPorCategoria.get(cat.id) ?? null}
                  saving={saving}
                  aberta={open === cat.id}
                  onToggle={() => setOpen(open === cat.id ? null : cat.id)}
                  onSave={save}
                  onEdit={() => setEditing(cat)}
                  onEssential={() =>
                    patch(
                      cat.id,
                      { essential: !cat.essential },
                      cat.essential
                        ? `${cat.name} não é mais essencial`
                        : `${cat.name} marcada como essencial`,
                    )
                  }
                  onIncomeKind={(k) =>
                    patch(cat.id, { incomeKind: k }, `${cat.name}: ${INCOME_KIND[k].toast}`)
                  }
                />
              ))}
            </ul>
          </Card>
        );
      })}

      {editing && (
        <CategoryEditor
          cat={editing === 'new' ? null : editing}
          siblings={categories}
          onClose={() => setEditing(null)}
          onSaved={(msg) => {
            setEditing(null);
            load();
            push(msg);
          }}
        />
      )}
    </div>
  );
}

/**
 * Os três bolsos.
 *
 * O alvo sozinho não diz nada — "essenciais: R$ 5.000" só vira informação ao
 * lado do que você gasta hoje. É a comparação que mostra qual bolso está
 * estourado, e quase sempre não é o que a pessoa imagina.
 */
function Sugestao({ s }: { s: BudgetSuggestion }) {
  const bolsos = [
    { key: 'essentials', label: 'Essenciais', b: s.essentials },
    { key: 'rest', label: 'O resto', b: s.rest },
    { key: 'savings', label: 'Poupança', b: s.savings },
  ] as const;

  if (s.base.total <= 0) {
    return (
      <Card bodyClass="px-5 py-3.5">
        <p className="text-sm text-ink-3">
          Sem receita classificada ainda, não há base para sugerir valores. Marque as categorias de
          receita como <strong className="text-ink-2">ganho fixo</strong> ou{' '}
          <strong className="text-ink-2">variável</strong> abaixo.
        </p>
      </Card>
    );
  }

  return (
    <Card bodyClass="p-0">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line px-5 py-2.5">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.09em] text-ink-3">
          Quanto cabe
        </h2>
        <p className="text-xs text-ink-3">
          base <span className="mono font-semibold text-ink-2">{BRL.format(s.base.total)}</span>/mês
          {' · '}
          <span className="mono">{BRL.format(s.base.fixed)}</span> fixos +{' '}
          <span className="mono">{BRL.format(s.base.variable)}</span> variáveis, mediana de{' '}
          {s.base.months} meses
        </p>
      </div>

      <div className="grid gap-px bg-line sm:grid-cols-3">
        {bolsos.map(({ key, label, b }) => {
          // Poupança é o único bolso em que gastar MENOS é ficar devendo.
          const estourou = key === 'savings' ? b.current < b.amount : b.current > b.amount;
          return (
            <div key={key} className="bg-surface px-5 py-3">
              <div className="flex items-baseline gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-ink-3">
                  {label}
                </span>
                <span className="mono text-[11px] text-ink-3">{Math.round(b.pct * 100)}%</span>
              </div>
              <div className="mt-1 mono text-lg font-semibold">{BRL.format(b.amount)}</div>
              <div className={`mt-0.5 text-xs ${estourou ? 'text-expense' : 'text-income'}`}>
                hoje <span className="mono">{BRL.format(b.current)}</span>
                {estourou ? ' ▲' : ' ✓'}
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

function Linha({
  cat,
  month,
  budgets,
  sug,
  saving,
  aberta,
  onToggle,
  onSave,
  onEdit,
  onEssential,
  onIncomeKind,
}: {
  cat: Category;
  month: number;
  budgets: BudgetMap;
  sug: CategorySuggestion | null;
  saving: string | null;
  aberta: boolean;
  onToggle: () => void;
  onSave: (categoryId: number, month: number, value: number, untilDecember: boolean) => void;
  onEdit: () => void;
  onEssential: () => void;
  onIncomeKind: (k: IncomeKind) => void;
}) {
  const anual = MONTHS_SHORT.reduce((s, _, i) => s + (budgets.get(`${cat.id}:${i + 1}`) ?? 0), 0);
  const orcado = budgets.get(`${cat.id}:${month}`) ?? 0;

  return (
    <li className="border-b border-line/60 last:border-0">
      <div className="group flex items-center gap-3 px-5 py-2 hover:bg-surface-2">
        <button
          onClick={onToggle}
          aria-expanded={aberta}
          aria-label={aberta ? `Fechar ${cat.name}` : `Abrir ${cat.name}`}
          className="cursor-pointer rounded p-0.5 text-ink-3 hover:text-ink"
        >
          <ChevronRight
            className={`size-3.5 transition-transform ${aberta ? 'rotate-90' : ''}`}
            aria-hidden
          />
        </button>

        <CategoryIcon icon={cat.icon} color={cat.color} className="size-4 shrink-0" />

        <button
          onClick={onEdit}
          className="min-w-0 flex-1 cursor-pointer truncate text-left text-sm group-hover:underline group-hover:underline-offset-2"
          title="Editar categoria"
        >
          {cat.name}
        </button>

        {cat.type === 'income' && <IncomeKindPicker cat={cat} onPick={onIncomeKind} />}

        {cat.type === 'expense' && (
          <button
            onClick={onEssential}
            title={
              cat.essential
                ? 'É gasto essencial: entra na conta dos meses de autonomia'
                : 'Marcar como gasto essencial'
            }
            className="cursor-pointer"
          >
            {cat.essential ? (
              <Badge tone="savings">essencial</Badge>
            ) : (
              <span className="rounded border border-dashed border-line-strong px-1.5 py-0.5 text-[11px] leading-4 text-ink-3 opacity-0 transition-opacity group-hover:opacity-100">
                essencial?
              </span>
            )}
          </button>
        )}

        {/* A sugestão é clicável só por conveniência; ela nunca se aplica
            sozinha, e o campo ao lado continua mandando. */}
        <button
          onClick={() => sug && sug.suggested > 0 && onSave(cat.id, month, Math.round(sug.suggested), true)}
          disabled={!sug || sug.suggested <= 0}
          title={
            sug && sug.suggested > 0
              ? `Usar ${BRL.format(sug.suggested)} até dezembro · hoje você gasta ${BRL.format(sug.typical)}/mês`
              : 'Sem histórico para sugerir um valor'
          }
          className="hidden w-24 shrink-0 cursor-pointer text-right mono text-[13px] text-ink-3 hover:text-ink disabled:cursor-default disabled:opacity-40 sm:block"
        >
          {sug && sug.suggested > 0 ? BRL.format(sug.suggested) : '—'}
        </button>

        <div className="w-24 shrink-0">
          <BudgetCell
            value={orcado}
            saving={saving === `${cat.id}:${month}`}
            onSave={(v, untilDec) => onSave(cat.id, month, v, untilDec)}
          />
        </div>

        <span className="hidden w-24 shrink-0 text-right tnum mono text-sm md:block">
          {anual > 0 ? BRL.format(anual) : '—'}
        </span>
      </div>

      {aberta && (
        <div className="border-t border-line/60 bg-canvas px-5 py-3">
          <div className="flex flex-wrap gap-1.5">
            {MONTHS_SHORT.map((m, i) => (
              <label key={m} className="w-[72px]">
                <span className="block text-[10px] uppercase tracking-wide text-ink-3">{m}</span>
                <BudgetCell
                  value={budgets.get(`${cat.id}:${i + 1}`) ?? 0}
                  saving={saving === `${cat.id}:${i + 1}`}
                  onSave={(v, untilDec) => onSave(cat.id, i + 1, v, untilDec)}
                />
              </label>
            ))}
          </div>
          {sug && (
            <p className="mt-2.5 text-xs text-ink-3">
              Sugerido <span className="mono text-ink-2">{BRL.format(sug.suggested)}</span>/mês ·
              você costuma gastar <span className="mono">{BRL.format(sug.typical)}</span>/mês nesta
              categoria.
            </p>
          )}
        </div>
      )}
    </li>
  );
}

function BudgetCell({
  value,
  saving,
  onSave,
}: {
  value: number;
  saving: boolean;
  onSave: (value: number, untilDecember: boolean) => void;
}) {
  const [draft, setDraft] = useState(value ? String(value) : '');

  // Sincroniza quando o valor muda por fora (ex: replicado até dezembro).
  useEffect(() => {
    setDraft(value ? String(value) : '');
  }, [value]);

  function commit(untilDecember: boolean) {
    const parsed = Number(draft.replace(/\./g, '').replace(',', '.'));
    if (!Number.isFinite(parsed) || parsed < 0) {
      setDraft(value ? String(value) : '');
      return;
    }
    if (parsed !== value) onSave(parsed, untilDecember);
  }

  return (
    <input
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => commit(false)}
      onKeyDown={(e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        commit(e.shiftKey);
        (e.target as HTMLInputElement).blur();
      }}
      placeholder="—"
      className={`w-full rounded border px-1.5 py-1 text-right text-xs tnum outline-none focus:border-savings ${
        saving ? 'border-savings bg-surface-2' : value > 0 ? 'border-line' : 'border-transparent bg-surface-2'
      }`}
    />
  );
}
