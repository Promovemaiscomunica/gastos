/**
 * Quem usa o app: nome, como recebe, em que dias -- e se ja passou pelas
 * boas-vindas.
 *
 * Mora em `settings`, como o resto da configuracao: sao meia duzia de valores
 * soltos, e uma tabela aqui so compraria migracao.
 */
import { db, getSetting, setSetting } from './db.ts';

/**
 * Como a pessoa recebe. So `clt` e `servidor` tem 13o e ferias -- e o que
 * `labor.ts` le para decidir se o modulo de trabalho fala ou se cala.
 */
export const WORK_REGIMES = ['clt', 'servidor', 'pj', 'autonomo', 'estudante', 'aposentado', 'outro'] as const;
export type WorkRegime = (typeof WORK_REGIMES)[number];

export interface Profile {
  name: string | null;
  regime: WorkRegime | null;
  /** Dias do mes em que a renda costuma cair. */
  payDays: number[];
  onboardingDone: boolean;
  /** Ja existe lancamento? */
  hasData: boolean;
  /** Onde as boas-vindas gravam "quanto entra por mes". */
  incomeCategoryId: number | null;
  /** So pode haver uma reserva; as boas-vindas nao criam a segunda. */
  hasReserve: boolean;
}

function clearSetting(key: string): void {
  db.prepare('DELETE FROM settings WHERE key = ?').run(key);
}

function hasTransactions(): boolean {
  return db.prepare('SELECT 1 FROM transactions LIMIT 1').get() !== undefined;
}

function hasReserve(): boolean {
  return db.prepare("SELECT 1 FROM goals WHERE kind = 'reserve' AND archived = 0 LIMIT 1").get() !== undefined;
}

export function payDays(): number[] {
  try {
    const v: unknown = JSON.parse(getSetting('profile.payDays') ?? '[]');
    return Array.isArray(v) ? v.filter((d): d is number => Number.isInteger(d) && d >= 1 && d <= 31) : [];
  } catch {
    return [];
  }
}

/**
 * A categoria da renda principal. A que o modulo de trabalho usa, quando voce
 * a fixou; senao a primeira receita fixa; senao a que comeca com "Sal".
 * Reembolso nunca: dinheiro que volta nao e renda.
 */
export function incomeCategoryId(): number | null {
  const explicit = Number(getSetting('labor.salaryCategory') ?? '');
  if (explicit) return explicit;
  const row = db
    .prepare(`
      SELECT id FROM categories
       WHERE type = 'income' AND archived = 0 AND COALESCE(income_kind, '') <> 'reimbursement'
       ORDER BY (income_kind = 'fixed') DESC, (lower(name) LIKE 'sal%') DESC, sort_order
       LIMIT 1
    `)
    .get() as { id: number } | undefined;
  return row?.id ?? null;
}

export function profile(): Profile {
  const regime = getSetting('profile.regime');
  return {
    name: getSetting('profile.name'),
    regime: (WORK_REGIMES as readonly string[]).includes(regime ?? '') ? (regime as WorkRegime) : null,
    payDays: payDays(),
    onboardingDone: getSetting('onboarding.done') === '1',
    hasData: hasTransactions(),
    incomeCategoryId: incomeCategoryId(),
    hasReserve: hasReserve(),
  };
}

export interface ProfileUpdate {
  name?: string | null;
  regime?: WorkRegime | null;
  payDays?: number[] | null;
  onboardingDone?: boolean;
  /** As boas-vindas passaram pela tela dos essenciais, mesmo sem mudar nada. */
  essentialsReviewed?: boolean;
}

/** `undefined` nao mexe; `null` ou vazio apaga. */
export function updateProfile(u: ProfileUpdate): Profile {
  const put = (key: string, value: string | null | undefined) => {
    if (value === undefined) return;
    if (value === null || value === '') clearSetting(key);
    else setSetting(key, value);
  };
  put('profile.name', u.name === undefined ? undefined : u.name?.trim() || null);
  put('profile.regime', u.regime);
  put(
    'profile.payDays',
    u.payDays === undefined
      ? undefined
      : u.payDays?.length
        ? JSON.stringify([...new Set(u.payDays)].sort((a, b) => a - b))
        : null,
  );
  // '0', e nao apagar: quem pediu para refazer as boas-vindas e fechou o app
  // no meio precisa cair nelas de novo -- sem a chave, o banco com dado seria
  // "adotado" outra vez na abertura.
  if (u.onboardingDone !== undefined) setSetting('onboarding.done', u.onboardingDone ? '1' : '0');
  if (u.essentialsReviewed) setSetting('profile.essentialsReviewed', '1');
  return profile();
}

/**
 * Banco que ja tem lancamento nao e primeiro uso: e o seu banco de antes do
 * perfil existir, ou um backup restaurado. Quem ja usa o app nao deveria cair
 * nas boas-vindas nem ganhar uma lista de "primeiros passos". Roda uma vez so:
 * depois dela, `onboarding.done` existe.
 */
export function adoptExistingDatabase(): void {
  if (getSetting('onboarding.done') !== null) return;
  if (!hasTransactions()) return;
  setSetting('onboarding.done', '1');
  setSetting('profile.essentialsReviewed', '1');
  setSetting('checklist.dismissed', '1');
  // Quem ja preencheu admissao, ferias ou FGTS tem carteira.
  const temTrabalho = db.prepare("SELECT 1 FROM settings WHERE key LIKE 'labor.%' LIMIT 1").get();
  if (temTrabalho && !getSetting('profile.regime')) setSetting('profile.regime', 'clt');
}

export type ChecklistId = 'dados' | 'classificar' | 'renda' | 'essenciais' | 'reserva';

export interface Checklist {
  items: { id: ChecklistId; done: boolean; detail: string }[];
  done: number;
  total: number;
  dismissed: boolean;
}

/**
 * O que falta para o app responder de verdade, na ordem em que um passo
 * destrava o outro: sem dado nao ha o que classificar; sem renda no
 * orcamento o "previsto" nao existe; sem essenciais a reserva nao tem tamanho.
 */
export function checklist(): Checklist {
  const count = (sql: string, ...params: unknown[]) => (db.prepare(sql).get(...params) as { n: number }).n;
  const fmt = (n: number) => n.toLocaleString('pt-BR');

  const lancamentos = count('SELECT COUNT(*) AS n FROM transactions WHERE ignored = 0');
  const semCategoria = count('SELECT COUNT(*) AS n FROM transactions WHERE ignored = 0 AND category_id IS NULL');
  const renda = count(
    `SELECT COUNT(*) AS n FROM budgets b JOIN categories c ON c.id = b.category_id
      WHERE c.type = 'income' AND b.year = ? AND b.amount > 0`,
    new Date().getFullYear(),
  );
  const essenciais = count(
    "SELECT COUNT(*) AS n FROM categories WHERE type = 'expense' AND archived = 0 AND essential = 1",
  );
  // O seed ja marca quatro: sem essa marca o passo nasceria feito.
  const revisou = getSetting('profile.essentialsReviewed') === '1';
  const reserva = hasReserve();

  const items: Checklist['items'] = [
    {
      id: 'dados',
      done: lancamentos > 0,
      detail: lancamentos > 0 ? `${fmt(lancamentos)} lançamentos no app` : 'Pelo Pluggy ou importando o extrato, em Contas.',
    },
    {
      id: 'classificar',
      done: lancamentos > 0 && semCategoria === 0,
      detail:
        lancamentos === 0
          ? 'Vem depois dos dados.'
          : semCategoria > 0
            ? `${fmt(semCategoria)} sem categoria — cada correção vira regra.`
            : 'Tudo classificado.',
    },
    {
      id: 'renda',
      done: renda > 0,
      detail: renda > 0 ? 'A renda está no orçamento.' : 'Sem isso, o app não sabe o que ainda vai entrar no mês.',
    },
    {
      id: 'essenciais',
      done: revisou && essenciais > 0,
      detail:
        revisou && essenciais > 0
          ? `${essenciais} categorias marcadas.`
          : 'Os gastos que continuam sem renda — eles dão o tamanho da reserva.',
    },
    {
      id: 'reserva',
      done: reserva,
      detail: reserva ? 'Criada em Metas.' : 'Quanto guardar para meses sem renda.',
    },
  ];

  return {
    items,
    done: items.filter((i) => i.done).length,
    total: items.length,
    dismissed: getSetting('checklist.dismissed') === '1',
  };
}

export function dismissChecklist(): void {
  setSetting('checklist.dismissed', '1');
}
