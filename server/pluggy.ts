/**
 * Cliente da API do Pluggy (https://api.pluggy.ai).
 *
 * Escopo deliberadamente pequeno: so leitura de contas e transacoes. Nao ha
 * nenhuma chamada de iniciacao de pagamento aqui, e nao deve haver -- o app
 * precisa enxergar o dinheiro, nunca move-lo.
 *
 * Credenciais: Meu Pluggy (meu.pluggy.ai) e gratuito para uso pessoal e da um
 * clientId/clientSecret em dashboard.pluggy.ai. Eles ficam no .env local.
 */
import 'dotenv/config';

import { db, getSetting, setSetting } from './db.ts';

const BASE = 'https://api.pluggy.ai';

export class PluggyError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = 'PluggyError';
  }
}

export interface PluggyAccount {
  id: string;
  itemId: string;
  type: 'BANK' | 'CREDIT';
  subtype?: string;
  name: string;
  marketingName?: string | null;
  number?: string;
  balance: number;
  currencyCode: string;
  /** Nome do titular, como string. Usado para detectar transferencia entre contas suas. */
  owner?: string | null;
  creditData?: {
    level?: string;
    brand?: string;
    balanceCloseDate?: string;
    balanceDueDate?: string;
    creditLimit?: number;
    availableCreditLimit?: number;
  } | null;
}

export interface PluggyTransaction {
  id: string;
  accountId: string;
  date: string;
  description: string;
  descriptionRaw?: string | null;
  amount: number;
  currencyCode: string;
  /**
   * O valor ja convertido para a moeda da conta (BRL). O Pluggy preenche isto
   * em compra internacional, onde `amount` vem na moeda de origem (USD) e
   * `currencyCode` diz qual e. Sem usar este campo, uma assinatura de US$ 21
   * entraria como R$ 20 em vez dos ~R$ 110 que o cartao cobrou.
   */
  amountInAccountCurrency?: number | null;
  type?: 'DEBIT' | 'CREDIT';
  category?: string | null;
  status?: string;
  merchant?: { name?: string; businessName?: string; category?: string } | null;
  creditCardMetadata?: {
    installmentNumber?: number | null;
    totalInstallments?: number | null;
    totalAmount?: number | null;
    purchaseDate?: string | null;
    /**
     * Mes da fatura em que ESTA parcela cai ("2027-08"). E o unico campo que
     * distingue as parcelas quando o emissor manda o plano inteiro de uma vez,
     * todas com a mesma data.
     */
    billForecastDate?: string | null;
  } | null;
  paymentData?: {
    payer?: { name?: string | null } | null;
    receiver?: { name?: string | null } | null;
  } | null;
}

export interface PluggyItem {
  id: string;
  status: string;
  connector: { id: number; name: string; institutionUrl?: string; imageUrl?: string };
  lastUpdatedAt?: string | null;
  statusDetail?: unknown;
}

interface Paged<T> {
  results: T[];
  page: number;
  totalPages: number;
  total: number;
}

let cachedKey: { key: string; expiresAt: number } | null = null;

/* ------------------------------------------------------------------ *
 * De onde vem a credencial
 * ------------------------------------------------------------------ */

/**
 * Quem cifra o segredo. No app instalado, o processo do Electron coloca aqui
 * o `safeStorage`, que no Windows usa a DPAPI: o segredo só abre na mesma
 * conta de usuário do mesmo PC. Copiar o arquivo do banco para outra máquina
 * não leva a credencial junto. Fora do Electron não há cofre, e o segredo fica
 * em texto — que é o mesmo nível do `.env` de quem roda o modo dev.
 */
interface SecretBox {
  encrypt(plain: string): string;
  decrypt(cipher: string): string;
}

function secretBox(): SecretBox | null {
  return (globalThis as { __gastosSecretBox?: SecretBox }).__gastosSecretBox ?? null;
}

export interface Credentials {
  clientId: string;
  clientSecret: string;
  /** `app` = digitada na tela de Contas; `env` = arquivo .env do modo dev. */
  source: 'app' | 'env';
}

/**
 * A credencial em uso. A digitada no app vence; o `.env` só entra quando não
 * há nenhuma salva, para o modo de desenvolvimento continuar funcionando.
 *
 * Cada pessoa usa a PRÓPRIA credencial. Embutir uma no instalador faria o
 * segredo viajar dentro do pacote, e quem o tivesse leria pela API a conta
 * bancária de todos que conectassem.
 */
export function credentials(): Credentials | null {
  const id = getSetting('pluggy.clientId');
  const guardado = getSetting('pluggy.clientSecret');
  if (id && guardado) {
    let segredo: string | null = null;
    try {
      if (guardado.startsWith('enc:')) segredo = secretBox()?.decrypt(guardado.slice(4)) ?? null;
      else segredo = guardado.replace(/^raw:/, '');
    } catch {
      // Cofre de outro usuário ou outro PC: para este aqui, é como não ter.
      segredo = null;
    }
    if (segredo) return { clientId: id, clientSecret: segredo, source: 'app' };
  }
  const envId = process.env.PLUGGY_CLIENT_ID;
  const envSecret = process.env.PLUGGY_CLIENT_SECRET;
  if (envId && envSecret) return { clientId: envId, clientSecret: envSecret, source: 'env' };
  return null;
}

export function hasCredentials(): boolean {
  return credentials() !== null;
}

/** Testa um par antes de salvar: credencial errada salva vira suporte depois. */
export async function testCredentials(clientId: string, clientSecret: string): Promise<boolean> {
  const res = await fetch(`${BASE}/auth`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clientId, clientSecret }),
  });
  return res.ok;
}

export function saveCredentials(clientId: string, clientSecret: string): void {
  const box = secretBox();
  setSetting('pluggy.clientId', clientId.trim());
  setSetting(
    'pluggy.clientSecret',
    box ? `enc:${box.encrypt(clientSecret.trim())}` : `raw:${clientSecret.trim()}`,
  );
  cachedKey = null;
}

export function clearCredentials(): void {
  db.prepare("DELETE FROM settings WHERE key IN ('pluggy.clientId', 'pluggy.clientSecret')").run();
  cachedKey = null;
}

/** A apiKey do Pluggy vale 2h; guardamos com folga de 5 min. */
async function apiKey(): Promise<string> {
  if (cachedKey && cachedKey.expiresAt > Date.now()) return cachedKey.key;

  const cred = credentials();
  if (!cred) {
    throw new PluggyError('Credencial do Pluggy não configurada. Informe o Client ID e o Client Secret em Contas.');
  }
  const { clientId, clientSecret } = cred;

  const res = await fetch(`${BASE}/auth`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clientId, clientSecret }),
  });

  if (!res.ok) {
    throw new PluggyError(
      `Falha ao autenticar no Pluggy (${res.status}). Confira a credencial em Contas.`,
      res.status,
    );
  }

  const data = (await res.json()) as { apiKey: string };
  cachedKey = { key: data.apiKey, expiresAt: Date.now() + 105 * 60 * 1000 };
  return data.apiKey;
}

async function get<T>(path: string, params: Record<string, string | number | undefined> = {}): Promise<T> {
  const url = new URL(BASE + path);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined) url.searchParams.set(k, String(v));
  }

  const res = await fetch(url, { headers: { 'X-API-KEY': await apiKey() } });

  if (res.status === 401) {
    cachedKey = null; // chave expirada: uma nova tentativa reautentica
    throw new PluggyError('Sessão do Pluggy expirou. Tente sincronizar de novo.', 401);
  }
  if (!res.ok) {
    throw new PluggyError(`Pluggy respondeu ${res.status} em ${path}: ${await res.text()}`, res.status);
  }

  return (await res.json()) as T;
}

/**
 * Token de curta duracao (30 min) que o widget Pluggy Connect usa no browser.
 * O clientSecret nunca sai do servidor -- o browser so ve este token, cujo
 * acesso e limitado ao item que ele mesmo criar.
 */
export async function createConnectToken(clientUserId?: string): Promise<string> {
  const res = await fetch(`${BASE}/connect_token`, {
    method: 'POST',
    headers: { 'X-API-KEY': await apiKey(), 'Content-Type': 'application/json' },
    body: JSON.stringify(clientUserId ? { clientUserId } : {}),
  });

  if (!res.ok) {
    throw new PluggyError(`Não foi possível criar o connect token (${res.status}).`, res.status);
  }

  const data = (await res.json()) as { accessToken: string };
  return data.accessToken;
}

export async function getItem(itemId: string): Promise<PluggyItem> {
  return get<PluggyItem>(`/items/${itemId}`);
}

export async function listAccounts(itemId: string): Promise<PluggyAccount[]> {
  const data = await get<Paged<PluggyAccount>>('/accounts', { itemId });
  return data.results ?? [];
}

interface Cursored<T> {
  results: T[];
  /** Query string pronta para a proxima pagina, ou null no fim. */
  next: string | null;
}

/**
 * Transacoes de uma conta, por cursor.
 *
 * Precisa ser `/v2/transactions`: o endpoint antigo (`/transactions` com
 * `page`/`pageSize`) ja responde 410 ENDPOINT_DEPRECATED, antes mesmo do
 * prazo anunciado. Usa `dateFrom`/`dateTo`/`after` e segue o `next` da
 * resposta ate ele virar null.
 */
const TRANSACTIONS_PATH = '/v2/transactions';

export async function listTransactions(
  accountId: string,
  dateFrom?: string,
  dateTo?: string,
): Promise<PluggyTransaction[]> {
  const all: PluggyTransaction[] = [];

  const params = new URLSearchParams({ accountId });
  if (dateFrom) params.set('dateFrom', dateFrom);
  if (dateTo) params.set('dateTo', dateTo);

  let path = `${TRANSACTIONS_PATH}?${params.toString()}`;

  for (let page = 0; page < 100; page += 1) {
    const data = await get<Cursored<PluggyTransaction>>(path);
    all.push(...(data.results ?? []));
    if (!data.next) break;
    // `next` ja vem como query string completa ("?accountId=...&after=...").
    path = `${TRANSACTIONS_PATH}${data.next.startsWith('?') ? '' : '?'}${data.next}`;
  }

  return all;
}

/**
 * Pede ao Pluggy que atualize os dados do item junto ao banco.
 *
 * Devolve `false` quando o conector nao aceita ser disparado por API. E o caso
 * do MeuPluggy (conector 200), que responde 400 "MeuPluggy item cant be
 * updated": quem coleta e o proprio Meu Pluggy, no horario dele
 * (`nextAutoSyncAt`), e o app so le o que ja foi coletado.
 *
 * Isso NAO e erro. Tratar como erro custava caro: o 400 subia, o laco de
 * sincronizacao abortava o item inteiro no catch, e as contas e transacoes
 * daquela conexao nao chegavam a ser lidas -- um aviso cosmetico que na
 * verdade pulava o banco todo.
 */
export async function refreshItem(itemId: string): Promise<boolean> {
  const res = await fetch(`${BASE}/items/${itemId}`, {
    method: 'PATCH',
    headers: { 'X-API-KEY': await apiKey(), 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });

  if (res.ok) return true;
  // Excesso de chamadas: o item continua valido, so nao atualiza agora.
  if (res.status === 429) return false;

  const corpo = await res.text();
  if (res.status === 400 && /can'?t be updated/i.test(corpo)) return false;

  /*
   * O corpo diz o motivo; a versao anterior mandava so o numero e transformava
   * qualquer falha num "(400)" que nao dava para diagnosticar sem ir na API na
   * mao.
   */
  throw new PluggyError(
    `Não foi possível atualizar o item ${itemId} (${res.status}): ${corpo.slice(0, 300)}`,
    res.status,
  );
}

/* ------------------------------------------------------------------ *
 * Investimentos
 * ------------------------------------------------------------------ */

/**
 * Uma posicao de investimento.
 *
 * A API devolve muito mais campo do que isto; ficam aqui os que sobrevivem a
 * todos os conectores. `balance` e o valor de mercado hoje, e e o unico numero
 * que sempre vem -- quantidade e preco medio dependem do produto.
 */
export interface PluggyInvestment {
  id: string;
  itemId: string;
  /** MUTUAL_FUND, EQUITY, FIXED_INCOME, ETF, SECURITY, COE... */
  type: string;
  subtype: string | null;
  name: string;
  /** Ticker, quando existe. */
  code: string | null;
  isin: string | null;
  /** Valor de mercado hoje. */
  balance: number;
  /** O que foi aplicado. */
  amount: number | null;
  quantity: number | null;
  /** Preco medio de compra. */
  amountOriginal: number | null;
  value: number | null;
  /** Rendimento acumulado, quando o conector informa. */
  annualRate: number | null;
  lastMonthRate: number | null;
  date: string | null;
  dueDate: string | null;
  /** DAILY, D_PLUS_1 ... Diz o que conta como reserva de emergencia. */
  status: string | null;
  currencyCode: string | null;
}

export async function listInvestments(itemId: string): Promise<PluggyInvestment[]> {
  const data = await get<Paged<PluggyInvestment>>('/investments', { itemId });
  return data.results ?? [];
}

/**
 * Movimentacoes de UMA posicao: compra, venda, provento, taxa.
 *
 * E o que o produto INVESTMENTS_TRANSACTIONS entrega, e o unico caminho para
 * saber quanto custou uma posicao -- o saldo so diz quanto ela vale hoje.
 */
export interface PluggyInvestmentTransaction {
  id: string;
  /** BUY, SELL, TAX, TRANSFER, INTEREST, AMORTIZATION... varia por conector. */
  type: string;
  movementType?: 'CREDIT' | 'DEBIT' | null;
  quantity: number | null;
  /** Preco unitario. */
  value: number | null;
  /** Valor bruto da movimentacao. */
  amount: number | null;
  netAmount?: number | null;
  date: string;
  tradeDate?: string | null;
  description?: string | null;
}

export async function listInvestmentTransactions(
  investmentId: string,
): Promise<PluggyInvestmentTransaction[]> {
  const all: PluggyInvestmentTransaction[] = [];
  for (let page = 1; page <= 50; page += 1) {
    const data = await get<Paged<PluggyInvestmentTransaction>>(
      `/investments/${investmentId}/transactions`,
      { page, pageSize: 500 },
    );
    all.push(...(data.results ?? []));
    if (!data.totalPages || page >= data.totalPages) break;
  }
  return all;
}
