/**
 * O editor de categoria e o seletor de tipo de ganho.
 *
 * Moraram numa aba "Categorias" própria até a tela de Orçamento absorvê-la: a
 * categoria É a linha do orçamento, e manter duas telas obrigava a ir e voltar
 * para responder uma pergunta só ("quanto ponho aqui, e isto é essencial?").
 * O modal continua igual; só mudou quem o abre.
 */
import { useEffect, useState } from 'react';
import { Archive, Merge, X } from 'lucide-react';
import { api, TYPE_LABEL, type Category, type TxType, type IncomeKind } from '../api.ts';
import { Button, Input, Select } from './ui.tsx';
import { CategoryIcon, DEFAULT_COLOR, ICON_GROUPS, PALETTE } from './CategoryIcon.tsx';

export function CategoryEditor({
  cat,
  siblings,
  onClose,
  onSaved,
}: {
  cat: Category | null;
  siblings: Category[];
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [name, setName] = useState(cat?.name ?? '');
  const [type, setType] = useState<TxType>(cat?.type ?? 'expense');
  const [color, setColor] = useState(cat?.color ?? DEFAULT_COLOR);
  const [icon, setIcon] = useState<string | null>(cat?.icon ?? null);
  const [essential, setEssential] = useState(Boolean(cat?.essential));
  const [kind, setKind] = useState<IncomeKind>((cat?.income_kind as IncomeKind) ?? 'variable');
  const [archiving, setArchiving] = useState(false);
  const [mergeInto, setMergeInto] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // Esc fecha o editor. O atalho global so fecha a ajuda, e um dialogo que
  // ignora Esc parece travado.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function submit() {
    if (!name.trim()) {
      setErr('Dê um nome à categoria.');
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      if (cat) {
        await api.updateCategory(cat.id, {
          name: name.trim(), color, icon, essential,
          ...(cat.type === 'income' ? { incomeKind: kind } : {}),
        });
        onSaved(`${name.trim()} atualizada`);
      } else {
        await api.createCategory({
          name: name.trim(), type, color, icon, essential,
          ...(type === 'income' ? { incomeKind: kind } : {}),
        });
        onSaved(`${name.trim()} criada`);
      }
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }

  async function archive() {
    if (!cat) return;
    setBusy(true);
    setErr(null);
    try {
      if (mergeInto) {
        const r = await api.mergeCategory(cat.id, Number(mergeInto));
        onSaved(`${cat.name} arquivada · ${r.moved} lançamento(s) foram para ${r.target}`);
      } else {
        await api.updateCategory(cat.id, { archived: true });
        onSaved(`${cat.name} arquivada`);
      }
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }

  const targets = siblings.filter((c) => c.type === cat?.type && c.id !== cat?.id);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={cat ? `Editar ${cat.name}` : 'Nova categoria'}
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4 py-10"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl rounded-[var(--radius-card)] border border-line bg-surface shadow-[var(--shadow-pop)]"
      >
        <header className="flex items-center justify-between border-b border-line px-5 py-3">
          <h2 className="flex items-center gap-2.5 text-sm font-semibold text-ink">
            <CategoryIcon icon={icon} color={color} />
            {name.trim() || (cat ? cat.name : 'Nova categoria')}
          </h2>
          <button
            onClick={onClose}
            aria-label="Fechar"
            className="cursor-pointer rounded p-1 text-ink-3 hover:bg-surface-2 hover:text-ink"
          >
            <X className="size-4" aria-hidden />
          </button>
        </header>

        <div className="space-y-5 px-5 py-4">
          <div className="flex flex-wrap items-end gap-3">
            <label className="block min-w-48 flex-1">
              <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-ink-3">
                Nome
              </span>
              <Input
                value={name}
                onChange={setName}
                placeholder="Ex.: Farmácia"
                ariaLabel="Nome da categoria"
              />
            </label>
            <label className="block w-40">
              <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-ink-3">
                Tipo
              </span>
              {cat ? (
                // O tipo não muda depois de criada: os lançamentos já foram
                // gravados com ele, e trocar aqui deixaria receita somando
                // como despesa.
                <p className="py-1.5 text-sm text-ink-2">{TYPE_LABEL[cat.type]}</p>
              ) : (
                <Select value={type} onChange={(v) => setType(v as TxType)} ariaLabel="Tipo">
                  <option value="expense">Despesa</option>
                  <option value="income">Receita</option>
                  <option value="savings">Poupança</option>
                </Select>
              )}
            </label>
          </div>

          {/* Classificação do ganho. Não é cosmética: `reembolso` sai da renda
              que as metas e a taxa de poupança usam como denominador. */}
          {(cat?.type ?? type) === 'income' && (
            <div>
              <span className="mb-2 block text-[11px] font-semibold uppercase tracking-wide text-ink-3">
                O que é esse ganho
              </span>
              <div className="grid gap-1.5">
                {(['fixed', 'variable', 'reimbursement'] as IncomeKind[]).map((k) => (
                  <label
                    key={k}
                    className={`flex cursor-pointer items-start gap-2.5 rounded-[var(--radius-control)] border p-2.5 text-sm ${
                      kind === k ? 'border-accent bg-surface-2' : 'border-line hover:border-line-strong'
                    }`}
                  >
                    <input
                      type="radio"
                      name="income-kind"
                      checked={kind === k}
                      onChange={() => setKind(k)}
                      className="mt-0.5 size-4 cursor-pointer accent-[var(--color-accent)]"
                    />
                    <span>
                      Ganho {INCOME_KIND[k].label}
                      <span className="block text-xs text-ink-3">{INCOME_KIND[k].help}</span>
                    </span>
                  </label>
                ))}
              </div>
            </div>
          )}

          {(cat?.type ?? type) === 'expense' && (
            <label className="flex cursor-pointer items-start gap-2.5 text-sm">
              <input
                type="checkbox"
                checked={essential}
                onChange={(e) => setEssential(e.target.checked)}
                className="mt-0.5 size-4 cursor-pointer accent-[var(--color-savings)]"
              />
              <span>
                Gasto essencial
                <span className="block text-xs text-ink-3">
                  O que continuaria existindo se a renda parasse. A soma dos essenciais é o
                  denominador dos meses de autonomia.
                </span>
              </span>
            </label>
          )}

          <div>
            <span className="mb-2 block text-[11px] font-semibold uppercase tracking-wide text-ink-3">
              Cor
            </span>
            <div className="space-y-1">
              {PALETTE.map((row, ri) => (
                <div key={ri} className="flex gap-1">
                  {row.map((hex) => (
                    <button
                      key={hex}
                      onClick={() => setColor(hex)}
                      aria-label={hex}
                      title={hex}
                      className={`h-6 flex-1 cursor-pointer rounded-sm transition-transform hover:scale-110 ${
                        color.toLowerCase() === hex
                          ? 'ring-2 ring-ink ring-offset-1 ring-offset-[var(--color-surface)]'
                          : ''
                      }`}
                      style={{ background: hex }}
                    />
                  ))}
                </div>
              ))}
            </div>
            <label className="mt-2 flex items-center gap-2 text-xs text-ink-3">
              <input
                type="color"
                value={color}
                onChange={(e) => setColor(e.target.value)}
                className="size-6 cursor-pointer rounded border border-line bg-transparent"
                aria-label="Cor livre"
              />
              ou escolha uma cor livre <span className="tnum mono">{color}</span>
            </label>
          </div>

          <div>
            <span className="mb-2 block text-[11px] font-semibold uppercase tracking-wide text-ink-3">
              Ícone
            </span>
            <div className="max-h-52 space-y-3 overflow-y-auto pr-1">
              {ICON_GROUPS.map(([group, names]) => (
                <div key={group}>
                  <p className="mb-1 text-[10.5px] uppercase tracking-wide text-ink-3">{group}</p>
                  <div className="flex flex-wrap gap-1">
                    {names.map((n) => (
                      <button
                        key={n}
                        onClick={() => setIcon(icon === n ? null : n)}
                        aria-label={n}
                        title={n}
                        className={`flex size-8 cursor-pointer items-center justify-center rounded border transition-colors ${
                          icon === n ? 'border-transparent' : 'border-line hover:border-ink-3'
                        }`}
                        style={icon === n ? { background: color } : undefined}
                      >
                        <CategoryIcon
                          icon={n}
                          color={icon === n ? '#ffffff' : 'var(--color-ink-2)'}
                          className="size-4"
                        />
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {archiving && cat && (
            <div className="rounded-[var(--radius-control)] border border-warn/30 bg-warn-soft p-3 text-sm">
              <p className="font-medium text-warn">Arquivar {cat.name}?</p>
              <p className="mt-1 text-xs text-warn/85">
                Ela some dos seletores, mas nada é apagado
                {cat.uses > 0 && (
                  <>
                    {' '}
                    — os <span className="tnum mono">{cat.uses}</span> lançamentos continuam nela e o
                    histórico não muda. Se preferir, mande-os para outra categoria
                  </>
                )}
                .
              </p>
              {cat.uses > 0 && (
                <div className="mt-2.5">
                  <Select value={mergeInto} onChange={setMergeInto} ariaLabel="Mover lançamentos para">
                    <option value="">Deixar os lançamentos onde estão</option>
                    {targets.map((t) => (
                      <option key={t.id} value={t.id}>
                        Mover tudo para {t.name}
                      </option>
                    ))}
                  </Select>
                </div>
              )}
              <div className="mt-3 flex gap-2">
                <Button variant="danger" size="sm" onClick={archive} loading={busy}>
                  {mergeInto ? (
                    <Merge className="size-3.5" aria-hidden />
                  ) : (
                    <Archive className="size-3.5" aria-hidden />
                  )}
                  {mergeInto ? 'Arquivar e mover' : 'Arquivar'}
                </Button>
                <Button variant="subtle" size="sm" onClick={() => setArchiving(false)}>
                  Cancelar
                </Button>
              </div>
            </div>
          )}

          {err && <p className="text-sm text-expense">{err}</p>}
        </div>

        <footer className="flex items-center justify-between gap-3 border-t border-line px-5 py-3">
          {cat && !archiving ? (
            <Button variant="subtle" size="sm" onClick={() => setArchiving(true)}>
              <Archive className="size-3.5" aria-hidden />
              Arquivar
            </Button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose}>
              Cancelar
            </Button>
            <Button onClick={submit} loading={busy}>
              {cat ? 'Salvar' : 'Criar'}
            </Button>
          </div>
        </footer>
      </div>
    </div>
  );
}


/**
 * O que uma entrada de dinheiro significa.
 *
 * Nem tudo que cai na conta é renda. Um amigo devolvendo a parte do jantar
 * passa pelo caixa, mas contá-lo como renda infla o denominador da taxa de
 * poupança, do 50/30/20 e do comprometimento — e o app passa a sugerir
 * aportes que a sua renda não sustenta.
 */
export const INCOME_KIND: Record<IncomeKind, { label: string; tone: string; help: string; toast: string }> = {
  fixed: {
    label: 'fixo',
    tone: 'text-income border-income/40 bg-income-soft',
    help: 'Cai todo mês e dá para contar com ele. Entra na renda e no previsto.',
    toast: 'ganho fixo',
  },
  variable: {
    label: 'variável',
    tone: 'text-savings border-savings/40 bg-savings-soft',
    help: 'É renda sua, mas não dá para prever. Entra na renda, não no previsto.',
    toast: 'ganho variável',
  },
  reimbursement: {
    label: 'reembolso',
    tone: 'text-ink-3 border-line-strong',
    help: 'Entra na conta mas não é seu: alguém te pagando de volta. Fica fora da renda — e a despesa que ele quita também é abatida.',
    toast: 'reembolso — fora da renda',
  },
};

const ORDEM: IncomeKind[] = ['fixed', 'variable', 'reimbursement'];

/** Clica e roda entre os três. Três estados não merecem um dropdown. */
export function IncomeKindPicker({ cat, onPick }: { cat: Category; onPick: (k: IncomeKind) => void }) {
  const atual: IncomeKind = (cat.income_kind as IncomeKind) ?? 'variable';
  const info = INCOME_KIND[atual];
  const proximo = ORDEM[(ORDEM.indexOf(atual) + 1) % ORDEM.length]!;

  return (
    <button
      onClick={() => onPick(proximo)}
      title={`${info.help}

Clique para mudar para "${INCOME_KIND[proximo].label}".`}
      className={`shrink-0 cursor-pointer rounded-[var(--radius-control)] border px-1.5 py-0.5 text-[11px] leading-4 ${info.tone}`}
    >
      {info.label}
    </button>
  );
}