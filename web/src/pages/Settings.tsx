import { useCallback, useEffect, useRef, useState } from 'react';
import { PluggyConnect } from 'react-pluggy-connect';
import {
  api, BRL, formatDate,
  type Account, type AppSettings, type BillPaymentSuggestion, type Labor, type OnClose,
  type VacationBalance, type VacationPeriod, type Profile, type WorkRegime, fileToBase64,
} from '../api.ts';
import { Button, Card, Empty, ErrorBox, Field, Input, Select, Spinner } from '../components/ui.tsx';
import { PluggyCredentialsForm } from '../components/PluggyCredentials.tsx';
import { useAppState } from '../AppState.tsx';
import { REGIMES, REGIME_INFO, formatPayDays, parsePayDays } from '../profile.ts';

export default function Settings() {
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [pluggy, setPluggy] = useState<Awaited<ReturnType<typeof api.pluggyStatus>> | null>(null);
  const [perfil, setPerfil] = useState<Profile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [connecting, setConnecting] = useState(false);

  const load = useCallback(async () => {
    try {
      const [accs, status, prof] = await Promise.all([api.accounts(), api.pluggyStatus(), api.profile()]);
      setAccounts(accs);
      setPluggy(status);
      setPerfil(prof);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function sync(refresh: boolean) {
    setSyncing(true);
    setError(null);
    try {
      const r = await api.pluggySync(refresh);
      setToast(
        `${r.inserted} novos, ${r.updated} atualizados, ${r.skipped} já existiam (${r.accounts} contas).` +
          (r.errors.length ? ` Problemas: ${r.errors.join(' | ')}` : ''),
      );
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSyncing(false);
    }
  }

  if (error && !accounts) return <ErrorBox message={error} />;
  if (!accounts) return <Spinner />;

  return (
    <div className="space-y-6">
      {error && <ErrorBox message={error} />}
      {toast && (
        <div className="rounded-[var(--radius-control)] border border-income/30 bg-income-soft px-4 py-3 text-sm text-income">
          {toast}
        </div>
      )}

      <ImportCard accounts={accounts} onDone={(msg) => { setToast(msg); load(); }} onError={setError} />

      <Card title="Sincronização automática (Meu Pluggy)">
        {!pluggy?.configured ? (
          <PluggyCredentialsForm onSaved={load} />
        ) : (
          <div className="space-y-4">
            <CredentialLine onChanged={load} />
            {pluggy.error && <ErrorBox message={pluggy.error} />}
            <div className="flex flex-wrap gap-3">
              <Button onClick={() => setConnecting(true)} disabled={connecting}>
                + Conectar banco
              </Button>
              <Button variant="ghost" onClick={() => sync(false)} disabled={syncing}>
                {syncing ? 'Sincronizando…' : 'Sincronizar'}
              </Button>
              <Button variant="ghost" onClick={() => sync(true)} disabled={syncing}>
                Forçar atualização no banco
              </Button>
            </div>

            {connecting && (
              <ConnectWidget
                onDone={async (itemId, connector) => {
                  setConnecting(false);
                  try {
                    await api.addPluggyItem(itemId, connector);
                    setToast(`Conexão adicionada (${connector ?? itemId}). Agora clique em Sincronizar.`);
                    await load();
                  } catch (e) {
                    setError(e instanceof Error ? e.message : String(e));
                  }
                }}
                onCancel={() => setConnecting(false)}
                onError={setError}
              />
            )}

            {pluggy.items.length === 0 ? (
              <Empty>
                Nenhuma conexão ainda. Clique em “Conectar banco” — escolha o conector
                <strong> Meu Pluggy</strong> para trazer de uma vez todos os bancos que você já ligou lá.
              </Empty>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs uppercase tracking-wide text-ink-3 border-b border-line">
                    <th className="py-2 font-medium">Instituição</th>
                    <th className="py-2 font-medium">Status</th>
                    <th className="py-2 font-medium">Última atualização</th>
                    <th className="py-2 font-medium"></th>
                  </tr>
                </thead>
                <tbody>
                  {pluggy.items.map((i) => (
                    <tr key={i.id} className="border-b border-line/60 last:border-0">
                      <td className="py-2">
                        {i.connector ?? '—'}
                        <div className="text-xs text-ink-3 font-mono">{i.id.slice(0, 8)}…</div>
                      </td>
                      <td className="py-2">
                        <span
                          className={`rounded px-2 py-0.5 text-xs ${
                            i.status === 'UPDATED'
                              ? 'bg-income-soft text-income'
                              : i.status === 'ERRO'
                                ? 'bg-expense-soft text-expense'
                                : 'bg-warn-soft text-warn'
                          }`}
                        >
                          {i.status}
                        </span>
                        {i.error && <div className="mt-1 text-xs text-expense">{i.error}</div>}
                      </td>
                      <td className="py-2 text-ink-3 tnum">
                        {i.lastUpdatedAt ? formatDate(i.lastUpdatedAt) : '—'}
                      </td>
                      <td className="py-2 text-right">
                        <button
                          onClick={async () => {
                            await api.removePluggyItem(i.id);
                            load();
                          }}
                          className="text-xs text-ink-3 hover:text-expense"
                        >
                          remover
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </Card>

      <AccountsCard accounts={accounts} onChange={load} onError={setError} onToast={setToast} />

      <FaturasCard onError={setError} onToast={setToast} />

      <ProfileCard perfil={perfil} onSaved={load} onToast={setToast} onError={setError} />

      {/* 13º e férias não se aplicam a todo regime: o quadro some junto com eles. */}
      {perfil?.regime && !REGIME_INFO[perfil.regime].laborRights ? null : (
        <TrabalhoCard onError={setError} onToast={setToast} />
      )}

      <AppCard onError={setError} />

      <BackupCard onError={setError} onToast={setToast} />
    </div>
  );
}

/**
 * Abrir com o Windows e o que o X faz. Só existe no app instalado: no
 * `npm run dev` não há janela, e o quadro nem aparece. Cada mudança vale na
 * hora, sem botão de salvar.
 */
function AppCard({ onError }: { onError: (msg: string) => void }) {
  const [opcoes, setOpcoes] = useState<AppSettings | null>(null);

  useEffect(() => {
    api.appSettings().then(setOpcoes).catch(() => {});
  }, []);

  async function mudar(mudanca: Partial<Pick<AppSettings, 'openAtLogin' | 'startMinimized' | 'onClose'>>) {
    const antes = opcoes;
    setOpcoes((o) => (o ? { ...o, ...mudanca } : o));
    try {
      setOpcoes(await api.updateAppSettings(mudanca));
    } catch (e) {
      setOpcoes(antes);
      onError(e instanceof Error ? e.message : String(e));
    }
  }

  if (!opcoes?.desktop) return null;

  return (
    <Card title="Aplicativo">
      <div className="space-y-4">
        <div className="space-y-2.5">
          <label className="flex cursor-pointer items-center gap-2.5 text-sm text-ink-2">
            <input
              type="checkbox"
              checked={!!opcoes.openAtLogin}
              onChange={(e) => mudar({ openAtLogin: e.target.checked })}
              className="size-4 accent-accent"
            />
            Abrir o Gastos quando o Windows iniciar
          </label>
          {opcoes.openAtLogin && (
            <label className="ml-6.5 flex cursor-pointer items-center gap-2.5 text-sm text-ink-2">
              <input
                type="checkbox"
                checked={!!opcoes.startMinimized}
                onChange={(e) => mudar({ startMinimized: e.target.checked })}
                className="size-4 accent-accent"
              />
              Já abrir minimizado na bandeja, sem mostrar a janela
            </label>
          )}
        </div>
        <div className="max-w-sm">
          <Field
            label="Ao clicar no X da janela"
            hint="Na bandeja o app continua aberto, com o ícone perto do relógio. Para sair, clique nele com o botão direito."
          >
            <Select
              value={opcoes.onClose ?? 'ask'}
              onChange={(v) => mudar({ onClose: v as OnClose })}
              ariaLabel="Ao clicar no X da janela"
            >
              <option value="ask">Perguntar o que fazer</option>
              <option value="tray">Minimizar na bandeja</option>
              <option value="quit">Fechar o app</option>
            </Select>
          </Field>
        </div>
      </div>
    </Card>
  );
}

function ImportCard({
  accounts,
  onDone,
  onError,
}: {
  accounts: Account[];
  onDone: (message: string) => void;
  onError: (message: string) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [accountId, setAccountId] = useState<number | ''>('');
  const [creditCardBill, setCreditCardBill] = useState(false);
  const [busy, setBusy] = useState(false);

  async function handleFile(file: File) {
    setBusy(true);
    try {
      const content = await file.text();
      const r = await api.importFile({
        filename: file.name,
        content,
        accountId: accountId === '' ? null : accountId,
        creditCardBill,
      });
      onDone(
        `${file.name}: ${r.parsed} linhas lidas → ${r.inserted} novos, ${r.updated} atualizados, ${r.skipped} já existiam.`,
      );
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  return (
    <Card title="Importar extrato (OFX / CSV)">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <label className="block text-xs font-medium text-ink-3 mb-1">Conta de destino</label>
          <select
            value={accountId}
            onChange={(e) => setAccountId(e.target.value ? Number(e.target.value) : '')}
            className="rounded-[var(--radius-control)] border border-line-strong bg-surface px-3 py-2 text-sm min-w-52"
          >
            <option value="">Sem conta específica</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} {a.kind === 'credit' ? '(cartão)' : ''}
              </option>
            ))}
          </select>
        </div>
        <label className="flex items-center gap-2 text-sm text-ink-2 pb-2">
          <input
            type="checkbox"
            checked={creditCardBill}
            onChange={(e) => setCreditCardBill(e.target.checked)}
          />
          É fatura de cartão (valores positivos = gasto)
        </label>
        <input
          ref={fileRef}
          type="file"
          accept=".ofx,.csv,.txt"
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) handleFile(file);
          }}
          className="text-sm file:mr-3 file:rounded-[var(--radius-control)] file:border-0 file:bg-accent file:px-3.5 file:py-2 file:text-sm file:font-medium file:text-accent-ink hover:file:brightness-110"
        />
      </div>
      <p className="mt-3 text-xs text-ink-3">
        Nubank: extrato da conta em CSV/OFX e fatura do cartão em CSV, no app ou no site. Itaú: OFX pelo internet
        banking. Importar o mesmo arquivo duas vezes não duplica nada — a deduplicação é por conteúdo.
      </p>
    </Card>
  );
}

function AccountsCard({
  accounts,
  onChange,
  onError,
  onToast,
}: {
  accounts: Account[];
  onChange: () => void;
  onError: (m: string) => void;
  onToast: (m: string) => void;
}) {
  const [name, setName] = useState('');
  const [kind, setKind] = useState<'bank' | 'credit'>('credit');

  async function add() {
    if (!name.trim()) return;
    try {
      await api.createAccount({ name: name.trim(), kind });
      setName('');
      onChange();
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
  }

  async function rename(account: Account, name: string) {
    try {
      await api.updateAccount(account.id, { name });
      onToast(`Conta renomeada para "${name}".`);
      onChange();
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
  }

  async function updateDay(account: Account, field: 'closing_day' | 'due_day', value: string) {
    const parsed = value === '' ? null : Number(value);
    if (parsed !== null && (!Number.isInteger(parsed) || parsed < 1 || parsed > 31)) return;
    try {
      const r = await api.updateAccount(account.id, { [field]: parsed });
      onToast(`Competência recalculada em ${r.recalculated} lançamento(s) de ${account.name}.`);
      onChange();
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <Card title="Contas e cartões">
      <p className="mb-4 text-sm text-ink-2">
        Para cartão de crédito, preencha o dia de fechamento e o de vencimento. É o que faz uma compra de 28/jan
        contar na fatura de fevereiro — a mesma ideia da coluna <em>Effective Date</em> da sua planilha, só que
        calculada sozinha. Clique no nome para renomear; o apelido que você escolher sobrevive às
        sincronizações.
      </p>
      {accounts.some((a) => a.kind === 'credit' && !a.closing_day) && (
        <div className="mb-4 rounded-[var(--radius-control)] border border-warn/30 bg-warn-soft px-4 py-3 text-sm text-warn">
          O Pluggy não informou o <strong>dia de fechamento</strong> desses cartões (vem <code>null</code> na
          API). Sem ele, as compras entram na competência do dia da compra, não na da fatura. Preencha nos
          campos destacados — está na fatura do app do banco, e o histórico é recalculado na hora.
        </div>
      )}

      {accounts.length === 0 ? (
        <Empty>Nenhuma conta ainda. Crie abaixo ou sincronize com o Pluggy.</Empty>
      ) : (
        <div className="mb-5 overflow-x-auto">
        <table className="w-full min-w-[42rem] text-sm">
          <thead>
            <tr className="text-left text-xs uppercase tracking-wide text-ink-3 border-b border-line">
              <th className="py-2 pr-3 font-medium">Conta</th>
              <th className="py-2 pr-3 font-medium">Tipo</th>
              <th className="py-2 pr-3 font-medium">Origem</th>
              <th className="py-2 pr-3 font-medium">Fechamento</th>
              <th className="py-2 pr-3 font-medium">Vencimento</th>
              <th className="py-2 font-medium text-right">Saldo</th>
            </tr>
          </thead>
          <tbody>
            {accounts.map((a) => (
              <tr key={a.id} className="border-b border-line/60 last:border-0">
                <td className="py-2 pr-3">
                  <input
                    defaultValue={a.name}
                    onBlur={(e) => {
                      const value = e.target.value.trim();
                      if (value && value !== a.name) rename(a, value);
                    }}
                    className="w-full rounded border border-transparent px-1.5 py-1 hover:border-line focus:border-savings focus:outline-none"
                  />
                  {a.bank_name && a.bank_name !== a.name && (
                    <div className="px-1.5 text-xs text-ink-3">no banco: {a.bank_name}</div>
                  )}
                </td>
                <td className="py-2 pr-3 text-ink-3">{a.kind === 'credit' ? 'Cartão' : 'Conta'}</td>
                <td className="py-2 pr-3 text-ink-3 text-xs">{a.source}</td>
                <td className="py-2 pr-3">
                  {a.kind === 'credit' ? (
                    <input
                      type="number"
                      min={1}
                      max={31}
                      defaultValue={a.closing_day ?? ''}
                      onBlur={(e) => updateDay(a, 'closing_day', e.target.value)}
                      placeholder="preencher"
                      className={`w-24 rounded border px-2 py-1 text-xs tnum ${
                        a.closing_day
                          ? 'border-line'
                          : 'border-warn bg-warn-soft placeholder:text-warn'
                      }`}
                    />
                  ) : (
                    <span className="text-ink-3">—</span>
                  )}
                </td>
                <td className="py-2 pr-3">
                  {a.kind === 'credit' ? (
                    <input
                      type="number"
                      min={1}
                      max={31}
                      defaultValue={a.due_day ?? ''}
                      onBlur={(e) => updateDay(a, 'due_day', e.target.value)}
                      placeholder="dia"
                      className="w-16 rounded border border-line px-2 py-1 text-xs tnum"
                    />
                  ) : (
                    <span className="text-ink-3">—</span>
                  )}
                </td>
                <td className="py-2 text-right tnum text-ink-3">
                  {a.balance != null ? a.balance.toFixed(2) : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}

      <div className="flex flex-wrap items-end gap-3 border-t border-line pt-4">
        <div>
          <label className="block text-xs font-medium text-ink-3 mb-1">Nova conta</label>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="ex: Nubank Cartão"
            className="rounded-[var(--radius-control)] border border-line-strong px-3 py-2 text-sm"
          />
        </div>
        <select
          value={kind}
          onChange={(e) => setKind(e.target.value as 'bank' | 'credit')}
          className="rounded-[var(--radius-control)] border border-line-strong bg-surface px-3 py-2 text-sm"
        >
          <option value="credit">Cartão de crédito</option>
          <option value="bank">Conta corrente</option>
        </select>
        <Button onClick={add} disabled={!name.trim()}>Adicionar</Button>
      </div>
    </Card>
  );
}

/**
 * Widget oficial do Pluggy Connect.
 *
 * Roda com um connectToken de 30 minutos gerado no servidor -- o clientSecret
 * nunca chega ao browser. O fluxo de autenticacao acontece dentro do iframe da
 * Pluggy (e, nos conectores de Open Finance, dentro do app do seu banco).
 * O que volta para nos e so o itemId.
 */
function ConnectWidget({
  onDone,
  onCancel,
  onError,
}: {
  onDone: (itemId: string, connector: string | null) => void;
  onCancel: () => void;
  onError: (message: string) => void;
}) {
  const [token, setToken] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .connectToken()
      .then((r) => {
        if (!cancelled) setToken(r.accessToken);
      })
      .catch((e) => {
        onError(e instanceof Error ? e.message : String(e));
        onCancel();
      });
    return () => {
      cancelled = true;
    };
    // Roda uma vez: o token vale 30 min e o widget monta uma vez só.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!token) return <div className="text-sm text-ink-3">Abrindo conexão segura…</div>;

  return (
    <PluggyConnect
      connectToken={token}
      language="pt"
      includeSandbox={false}
      onSuccess={(data) => onDone(data.item.id, data.item.connector?.name ?? null)}
      onError={(err) => {
        onError(err.message || 'Não foi possível concluir a conexão.');
        onCancel();
      }}
      onClose={onCancel}
    />
  );
}

/**
 * Trabalho — os quatro dados que o extrato não conta.
 *
 * O banco mostra o salário líquido. FGTS é 8% do bruto e o desconto da 2ª
 * parcela do 13º incide sobre o bruto; sem esse número o app diz que não sabe
 * em vez de chutar alíquota. Os outros três só refinam o que ele já deduziu
 * sozinho do histórico — nenhum é obrigatório.
 */
function TrabalhoCard({
  onError,
  onToast,
}: {
  onError: (msg: string) => void;
  onToast: (msg: string) => void;
}) {
  const [labor, setLabor] = useState<Labor | null>(null);
  const [bruto, setBruto] = useState('');
  const [admissao, setAdmissao] = useState('');
  const [reset, setReset] = useState('');
  const [saldoFgts, setSaldoFgts] = useState('');
  const [periodos, setPeriodos] = useState<VacationPeriod[]>([]);
  const [vende, setVende] = useState('nao');
  const [aniversario, setAniversario] = useState('');
  const [saqueAniv, setSaqueAniv] = useState('nao');
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    api
      .labor()
      .then((l) => {
        setLabor(l);
        setBruto(l.settings?.grossSalary ?? '');
        setAdmissao(l.settings?.admission ?? '');
        setReset(l.settings?.vacationReset ?? String(l.vacationBalance.resetMonth));
        setSaldoFgts(l.settings?.fgtsBalance ?? '');
        setPeriodos(l.vacations);
        setVende(l.settings?.sellVacationDays === '10' ? 'sim' : 'nao');
        setAniversario(l.settings?.birthday ?? '');
        setSaqueAniv(l.settings?.fgtsAnniversary === '1' ? 'sim' : 'nao');
      })
      .catch((e) => onError(e.message));
  }, [onError]);

  async function salvar() {
    setSalvando(true);
    try {
      const atualizado = await api.updateLabor({
        // Campo numérico em pt-BR aceita vírgula; Number('8953,42') é NaN.
        grossSalary: bruto ? Number(bruto.replace(',', '.')) : null,
        admission: admissao || null,
        vacationReset: reset ? Number(reset) : null,
        fgtsBalance: saldoFgts ? Number(saldoFgts.replace(/\./g, '').replace(',', '.')) : null,
        // Linha em branco não vira período: o botão "+" cria uma vazia.
        vacations: periodos.filter((p) => p.start && p.days > 0),
        sellVacationDays: vende === 'sim',
        birthday: aniversario || null,
        fgtsAnniversary: saqueAniv === 'sim',
      });
      setLabor(atualizado);
      setPeriodos(atualizado.vacations);
      onToast('Dados de trabalho salvos. O Painel já usa os novos números.');
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Card title="Trabalho — 13º, férias e FGTS">
      <p className="mb-4 text-sm text-ink-3">
        Tudo aqui é opcional. O app já achou seu salário recorrente sozinho
        {labor && labor.baseSalary > 0 && (
          <>
            {' '}
            (<span className="mono">{BRL.format(labor.baseSalary)}</span> líquidos por mês)
          </>
        )}
        ; estes campos existem para as contas que o extrato não permite fechar.
      </p>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <Field
          label="Salário bruto"
          hint="Só com ele dá para estimar FGTS (8% do bruto) e o desconto da 2ª parcela."
        >
          <Input value={bruto} onChange={setBruto} type="number" placeholder="0,00" />
        </Field>

        <Field label="Admissão" hint="Define os avos do 13º e o acumulado do FGTS.">
          <Input value={admissao} onChange={setAdmissao} type="date" />
        </Field>

        <Field
          label="Férias reiniciam em"
          hint="Mês em que o período aquisitivo vira e você ganha outros 30 dias."
        >
          <Select value={reset} onChange={setReset} ariaLabel="Mês do período aquisitivo">
            {MESES_CHEIOS.map((m, i) => (
              <option key={m} value={i + 1}>{m}</option>
            ))}
          </Select>
        </Field>

        <Field
          label="Saldo do FGTS"
          hint="O número do app da Caixa. Sem ele o app estima por 8% do bruto de hoje — e erra alto."
        >
          <Input value={saldoFgts} onChange={setSaldoFgts} placeholder="0,00" />
        </Field>

        <Field label="Vender 10 dias" hint="Abono pecuniário (CLT art. 143). O 1/3 continua sobre os 30 dias.">
          <Select value={vende} onChange={setVende} ariaLabel="Vender 10 dias de férias">
            <option value="nao">Não</option>
            <option value="sim">Sim</option>
          </Select>
        </Field>

        <Field
          label="Aniversário"
          hint="Só o dia e o mês são usados: definem a janela do saque — o mês do aniversário e os dois seguintes."
        >
          <Input value={aniversario} onChange={setAniversario} type="date" />
        </Field>

        <Field
          label="Saque-aniversário"
          hint="Se você aderiu. Quem adere perde o saque-rescisão — numa demissão sai só a multa de 40%."
        >
          <Select value={saqueAniv} onChange={setSaqueAniv} ariaLabel="Optou pelo saque-aniversário do FGTS">
            <option value="nao">Não</option>
            <option value="sim">Sim</option>
          </Select>
        </Field>
      </div>

      <FeriasEditor
        periodos={periodos}
        onChange={setPeriodos}
        saldo={labor?.vacationBalance ?? null}
      />

      <div className="mt-4 flex items-center gap-3">
        <Button onClick={salvar} disabled={salvando}>
          {salvando ? 'Salvando…' : 'Salvar'}
        </Button>
        {labor && labor.untilDecember > 0 && (
          <span className="text-sm text-ink-3">
            Ainda caem <span className="mono font-semibold text-income">{BRL.format(labor.untilDecember)}</span>{' '}
            até dezembro.
          </span>
        )}
      </div>
    </Card>
  );
}

const MESES_CHEIOS = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

/**
 * Os períodos de férias.
 *
 * Férias não são um mês por ano: são um saldo de 30 dias que você gasta em até
 * três pedaços (CLT art. 134, §1º). O app deduzia um mês só, do maior extra do
 * histórico — e acertava o mês do PAGAMENTO, não o do gozo, porque a
 * remuneração cai antes. Quem tirou 15 dias em abril aparecia com férias
 * inteiras em março.
 *
 * O adiantamento do 13º é por período, não por ano: ele sai junto de UMAS
 * férias (Lei 4.749/1965, art. 2º, §2º) e não sai de novo em novembro. Sem
 * marcar isso, o app projetava meio salário que não vem.
 */
function FeriasEditor({
  periodos,
  onChange,
  saldo,
}: {
  periodos: VacationPeriod[];
  onChange: (p: VacationPeriod[]) => void;
  saldo: VacationBalance | null;
}) {
  const mexer = (i: number, campo: Partial<VacationPeriod>) =>
    onChange(periodos.map((p, j) => (j === i ? { ...p, ...campo } : p)));

  return (
    <div className="mt-5 border-t border-line pt-4">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold text-ink">Férias marcadas e tiradas</h3>
        {saldo && (
          <span className="text-xs text-ink-3">
            <span className="mono font-semibold text-ink-2">{saldo.daysLeft}</span> de 30 dias
            neste período · próximos 30 em{' '}
            {MESES_CHEIOS[saldo.resetMonth - 1]?.toLowerCase()}/{saldo.nextReset.slice(2, 4)}
          </span>
        )}
      </div>

      {periodos.length === 0 ? (
        <p className="mb-3 text-sm text-ink-3">
          Nenhum período. Sem eles o app deduz o mês do histórico — e o histórico mostra quando o
          dinheiro caiu, não quando você viajou.
        </p>
      ) : (
        <ul className="mb-3 space-y-2">
          {periodos.map((p, i) => (
            <li key={i} className="flex flex-wrap items-center gap-2">
              {/* O Input é w-full por dentro; quem dá a medida é a caixa. */}
              <div className="w-[168px]">
                <Input
                  value={p.start}
                  onChange={(v) => mexer(i, { start: v })}
                  type="date"
                  ariaLabel="Primeiro dia de férias"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <div className="w-[68px]">
                  <Input
                    value={String(p.days)}
                    onChange={(v) => mexer(i, { days: Math.max(1, Math.min(30, Number(v) || 0)) })}
                    type="number"
                    ariaLabel="Dias de férias"
                  />
                </div>
                <span className="text-xs text-ink-3">dias</span>
              </div>
              <label className="flex cursor-pointer items-center gap-1.5 text-xs text-ink-2">
                <input
                  type="checkbox"
                  checked={p.advance13}
                  onChange={(e) => mexer(i, { advance13: e.target.checked })}
                  className="size-3.5 cursor-pointer accent-[var(--color-accent)]"
                />
                13º adiantado junto
              </label>
              <Button
                variant="subtle"
                size="sm"
                onClick={() => onChange(periodos.filter((_, j) => j !== i))}
                title="Remover este período"
              >
                Remover
              </Button>
            </li>
          ))}
        </ul>
      )}

      <Button
        variant="ghost"
        size="sm"
        onClick={() => onChange([...periodos, { start: '', days: 15, advance13: false }])}
      >
        + período
      </Button>
    </div>
  );
}

/**
 * Pagamento de fatura: a fila de decisão.
 *
 * Quando você paga a fatura do cartão do Itaú pela conta do Nubank, o mesmo
 * dinheiro entra duas vezes: uma nas compras do cartão, que já foram contadas
 * uma a uma, e outra na saída da conta. Foi o que inflou agosto em mais de
 * R$ 2 mil sem que nada de errado tivesse acontecido.
 *
 * O app resolve sozinho o caso provável — pagamento que bate ao centavo com
 * uma fatura sua, na janela do vencimento. O que sobra aqui é o duvidoso: um
 * Pix para uma instituição financeira que pode ser fatura, empréstimo ou
 * compra dentro do app dela. Nenhuma conta decide isso; só você.
 *
 * O que você marcar aqui vira decisão `manual` e nunca mais é desfeito pela
 * sincronização — foi exatamente esse o bug que fazia a marcação sumir.
 */
function FaturasCard({
  onError,
  onToast,
}: {
  onError: (msg: string) => void;
  onToast: (msg: string) => void;
}) {
  const [fila, setFila] = useState<BillPaymentSuggestion[] | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const carregar = useCallback(() => {
    api.billSuggestions().then(setFila).catch(() => setFila([]));
  }, []);

  useEffect(carregar, [carregar]);

  async function procurar() {
    setOcupado(true);
    try {
      const r = await api.matchBillPayments();
      onToast(
        r.marked > 0
          ? `${r.marked} pagamento(s) de fatura bateram ao centavo e saíram dos totais.`
          : 'Nenhum pagamento novo bateu exatamente com uma fatura.',
      );
      carregar();
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setOcupado(false);
    }
  }

  async function desconsiderar(s: BillPaymentSuggestion) {
    setOcupado(true);
    try {
      await api.bulkUpdate({ ids: [s.id], ignored: true });
      setFila((atual) => (atual ?? []).filter((x) => x.id !== s.id));
      onToast(`${BRL.format(s.amount)} saiu dos totais. Continua na lista de lançamentos.`);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setOcupado(false);
    }
  }

  if (!fila) return null;

  return (
    <Card title="Pagamentos de fatura">
      <p className="mb-3 text-sm leading-relaxed text-ink-3">
        Pagar a fatura do cartão é quitar uma dívida cujas compras já estão contadas aqui uma a uma
        — contar de novo infla o mês. O botão abaixo procura pagamentos que batem{' '}
        <em>ao centavo</em> com uma fatura sua e os tira dos totais sozinho.
      </p>

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Button onClick={procurar} disabled={ocupado}>
          {ocupado ? 'Procurando…' : 'Procurar pagamentos de fatura'}
        </Button>
        <span className="text-xs text-ink-3">
          Roda sozinho a cada sincronização. Aqui é só para não esperar a próxima.
        </span>
      </div>

      {fila.length === 0 ? (
        <p className="text-sm text-ink-3">
          Nada pendente: nenhuma despesa para instituição financeira está contando hoje.
        </p>
      ) : (
        <>
          <p className="mb-2 text-sm leading-relaxed text-ink-3">
            Estas <strong className="text-ink">{fila.length}</strong> ainda contam e o app não tem
            como decidir sozinho. Pergunte de cada uma: <em>esse dinheiro paga uma dívida que já
            está registrada aqui?</em> Se sim, tire dos totais.
          </p>
          <div className="divide-y divide-line border border-line">
            {fila.map((s) => (
              <div key={s.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm text-ink">{s.description}</div>
                  <div className="text-xs text-ink-3">
                    {formatDate(s.date)} · {s.accountName}
                  </div>
                </div>
                <div className="mono text-sm font-semibold text-expense">{BRL.format(s.amount)}</div>
                <Button size="sm" variant="subtle" onClick={() => desconsiderar(s)} disabled={ocupado}>
                  Não contar
                </Button>
              </div>
            ))}
          </div>
          <p className="mt-3 text-xs text-ink-3">
            Reversível: o lançamento continua visível em Lançamentos e pode voltar aos totais por
            lá. Sua decisão não é desfeita pelas sincronizações seguintes.
          </p>
        </>
      )}
    </Card>
  );
}

/** De onde vem a credencial em uso, com trocar e remover. */
function CredentialLine({ onChanged }: { onChanged: () => void }) {
  const [cred, setCred] = useState<Awaited<ReturnType<typeof api.pluggyCredentials>> | null>(null);
  const [trocando, setTrocando] = useState(false);

  const carregar = useCallback(() => {
    api.pluggyCredentials().then(setCred).catch(() => setCred(null));
  }, []);
  useEffect(carregar, [carregar]);

  if (!cred?.configured) return null;

  if (trocando) {
    return (
      <div className="border border-line bg-surface-2 p-4">
        <PluggyCredentialsForm
          onSaved={() => {
            setTrocando(false);
            carregar();
            onChanged();
          }}
        />
        <button onClick={() => setTrocando(false)} className="mt-3 text-xs text-ink-3 underline hover:text-ink">
          cancelar
        </button>
      </div>
    );
  }

  return (
    <p className="text-xs text-ink-3">
      Credencial <span className="mono text-ink-2">{cred.clientId}</span> ·{' '}
      {cred.source === 'env' ? 'lida do arquivo .env (modo de desenvolvimento)' : 'salva neste computador, cifrada'}{' '}
      ·{' '}
      <button onClick={() => setTrocando(true)} className="underline underline-offset-2 hover:text-ink">
        trocar
      </button>
      {cred.source === 'app' && (
        <>
          {' '}·{' '}
          <button
            onClick={async () => {
              if (!window.confirm('Remover a credencial? A sincronização para até você informar outra.')) return;
              await api.clearPluggyCredentials();
              carregar();
              onChanged();
            }}
            className="underline underline-offset-2 hover:text-expense"
          >
            remover
          </button>
        </>
      )}
    </p>
  );
}

/**
 * Backup e restauração.
 *
 * Todos os dados num arquivo só. É também o caminho entre computadores — e o
 * que leva os dados de hoje para dentro do app instalado: backup aqui,
 * restaurar lá.
 */
function BackupCard({
  onError,
  onToast,
}: {
  onError: (msg: string) => void;
  onToast: (msg: string) => void;
}) {
  const [restaurando, setRestaurando] = useState(false);
  const arquivo = useRef<HTMLInputElement>(null);

  async function restaurar(f: File) {
    const confirma = window.confirm(
      'Restaurar substitui TODOS os dados atuais pelos do backup. O banco de agora fica guardado como cópia na mesma pasta. Continuar?',
    );
    if (!confirma) return;
    setRestaurando(true);
    try {
      const r = await api.restoreBackup(await fileToBase64(f));
      onToast(
        r.restart === 'auto'
          ? 'Backup aceito. O app vai reiniciar para concluir a restauração.'
          : 'Backup aceito. Reinicie o servidor para concluir a restauração.',
      );
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setRestaurando(false);
      if (arquivo.current) arquivo.current.value = '';
    }
  }

  return (
    <Card title="Backup">
      <p className="mb-4 text-sm text-ink-3">
        Todos os seus dados — lançamentos, categorias, regras, metas — num arquivo só. É também como
        levar os dados de um computador para outro: backup aqui, restaurar lá.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <a
          href="/api/backup"
          download
          className="inline-flex items-center rounded-[var(--radius-control)] border border-line-strong px-3 py-1.5 text-sm font-medium text-ink transition-colors duration-150 hover:bg-surface-2"
        >
          Baixar backup
        </a>
        <Button variant="ghost" onClick={() => arquivo.current?.click()} disabled={restaurando}>
          {restaurando ? 'Restaurando…' : 'Restaurar de um arquivo'}
        </Button>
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
      </div>
    </Card>
  );
}

/**
 * Seu perfil: nome, como você recebe, e em que dias.
 *
 * É o que as boas-vindas perguntaram, editável depois. O regime não é
 * cosmético — ele decide se 13º, férias e FGTS entram nas contas.
 */
function ProfileCard({
  perfil,
  onSaved,
  onToast,
  onError,
}: {
  perfil: Profile | null;
  onSaved: () => void;
  onToast: (msg: string) => void;
  onError: (msg: string) => void;
}) {
  const { setTab } = useAppState();
  const [nome, setNome] = useState('');
  const [regime, setRegime] = useState<WorkRegime | ''>('');
  const [dias, setDias] = useState('');
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    setNome(perfil?.name ?? '');
    setRegime(perfil?.regime ?? '');
    setDias(formatPayDays(perfil?.payDays ?? []));
  }, [perfil]);

  async function salvar() {
    setSalvando(true);
    try {
      await api.updateProfile({ name: nome.trim() || null, regime: regime || null, payDays: parsePayDays(dias) });
      onToast('Perfil salvo.');
      onSaved();
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Card title="Seu perfil">
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Como te chamar">
          <Input value={nome} onChange={setNome} placeholder="Seu nome" />
        </Field>
        <Field label="Como você recebe" hint={regime ? REGIME_INFO[regime].hint : undefined}>
          <Select value={regime} onChange={(v) => setRegime(v as WorkRegime | '')} ariaLabel="Como você recebe">
            <option value="">— escolha —</option>
            {REGIMES.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Dias em que o dinheiro cai" hint="Ex.: 5 e 20">
          <Input value={dias} onChange={setDias} placeholder="5, 20" />
        </Field>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-4">
        <Button onClick={salvar} disabled={salvando}>
          {salvando ? 'Salvando…' : 'Salvar'}
        </Button>
        <button
          onClick={async () => {
            await api.updateProfile({ onboardingDone: false });
            setTab('welcome');
          }}
          className="text-xs text-ink-3 underline underline-offset-2 hover:text-ink"
        >
          Refazer as boas-vindas
        </button>
      </div>
    </Card>
  );
}
