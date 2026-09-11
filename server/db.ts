import Database from 'better-sqlite3';
import { existsSync, readFileSync, mkdirSync, renameSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import 'dotenv/config';

const here = dirname(fileURLToPath(import.meta.url));
export const dbPath = resolve(process.env.DB_PATH ?? './data/gastos.db');

mkdirSync(dirname(dbPath), { recursive: true });

/*
 * Restauração pendente.
 *
 * Trocar o arquivo do banco com ele aberto corromperia os dois, então a
 * restauração só deixa o arquivo novo ao lado (`.restore`) e a troca acontece
 * aqui, antes de abrir. O banco que estava em uso não é apagado: vira um
 * `.bak-restauracao-<data>` junto com o WAL dele, para dar para voltar atrás.
 */
const pendente = `${dbPath}.restore`;
if (existsSync(pendente)) {
  const antigo = `${dbPath}.bak-restauracao-${Date.now()}`;
  for (const ext of ['', '-wal', '-shm']) {
    if (existsSync(dbPath + ext)) renameSync(dbPath + ext, antigo + ext);
  }
  renameSync(pendente, dbPath);
}

export const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.exec(readFileSync(resolve(here, 'schema.sql'), 'utf8'));

/**
 * Migracoes incrementais. O schema.sql usa CREATE TABLE IF NOT EXISTS e roda
 * a cada boot, entao colunas novas em tabelas ja existentes entram por aqui.
 */
function addColumnIfMissing(table: string, column: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

// Nome dado por voce a uma conta. Fica separado de `name` (que vem do banco)
// para que a sincronizacao nunca sobrescreva o apelido que voce escolheu.
addColumnIfMissing('accounts', 'custom_name', 'TEXT');

// Descricao da compra sem o sufixo de parcela ("Pg *Loja Exemplo de 1/12"
// -> "Pg *Loja Exemplo de"). E o rotulo do grupo na tela de parcelas.
addColumnIfMissing('transactions', 'installment_label', 'TEXT');

// Gasto essencial: o que voce pagaria mesmo sem renda (moradia, comida,
// saude, transporte). E o denominador dos "meses de autonomia".
addColumnIfMissing('categories', 'essential', 'INTEGER NOT NULL DEFAULT 0');

// Nome de um icone lucide ("utensils", "car"...). Guardamos o nome, nao o SVG:
// o desenho e responsabilidade da interface, o banco so guarda a escolha.
addColumnIfMissing('categories', 'icon', 'TEXT');

// Data da compra original de uma parcela. `date` e o mes DESTA parcela;
// `purchase_date` e o dia em que a compra inteira aconteceu, igual nas 21.
// Sao coisas diferentes e antes estavam na mesma coluna -- o que empilhava
// as 21 parcelas num mes so.
addColumnIfMissing('transactions', 'purchase_date', 'TEXT');

/*
 * O que uma entrada de dinheiro significa. So vale para categorias de receita:
 *
 *   fixed         cai todo mes e da para contar com ele (salario, aluguel)
 *   variable      e renda sua, mas nao da para prever (freela, bonus, venda)
 *   reimbursement entra na conta e NAO e renda: alguem te pagando de volta
 *
 * A diferenca nao e cosmetica. Reembolso inflava a renda mediana, que e o
 * denominador da taxa de poupanca, do 50/30/20 e do comprometimento -- e a
 * base do quanto o app sugere separar por mes. Contar dinheiro de terceiro
 * como renda faz o app achar que voce ganha mais do que ganha.
 *
 * Nulo conta como "variable": e o comportamento que existia antes desta
 * coluna, e uma migracao nao pode mudar numero nenhum sozinha.
 */
addColumnIfMissing('categories', 'income_kind', 'TEXT');

/*
 * Quem decidiu que este lancamento fica fora dos totais.
 *
 *   auto    o detector de transferencias internas, ou o de pagamento de fatura
 *   manual  voce, na tela
 *
 * A distincao nao e burocratica: `reclassifyInternal()` roda depois de cada
 * sincronizacao e reavalia TUDO -- inclusive desmarcando o que a heuristica
 * nao reconhece. Sem esta coluna, esconder na mao um pagamento de fatura que
 * o detector nao pega dura ate a proxima sincronizacao, e o valor volta aos
 * totais sem aviso nenhum.
 *
 * E a mesma regra que `category_source` ja aplica as categorias: o que voce
 * escolheu na mao nunca e sobrescrito por regra depois.
 *
 * O padrao e 'auto' porque toda linha que existe hoje foi decidida por
 * heuristica -- uma migracao nao pode inventar que voce escolheu algo.
 */
addColumnIfMissing('transactions', 'ignored_source', "TEXT NOT NULL DEFAULT 'auto'");

/*
 * Apelido: o nome que VOCE da para a compra.
 *
 * O extrato diz "PAGSEGURO *LOJADOJOAO" e voce nao faz ideia do que foi --
 * ainda mais numa parcela que reaparece por doze meses. A descricao original
 * nunca e sobrescrita: ela e a prova do que o banco mandou, e as regras de
 * categorizacao dependem dela. O apelido so entra na frente na hora de
 * mostrar.
 *
 * Serve para qualquer lancamento, nao so parcela.
 */
addColumnIfMissing('transactions', 'alias', 'TEXT');

/*
 * Moeda de origem de compra internacional.
 *
 * `amount` guarda sempre o valor em real (o que o cartao cobrou). Estes dois
 * guardam o valor e a moeda originais -- US$ 21,52 -- so quando diferem da
 * moeda da conta, para mostrar discretamente na lista de onde veio o numero.
 */
addColumnIfMissing('transactions', 'original_amount', 'REAL');
addColumnIfMissing('transactions', 'original_currency', 'TEXT');

// O que uma categoria de poupanca guarda. Duas naturezas que o tipo sozinho
// nao separa: a RESERVA (caixinha, liquidez para imprevisto) e a CARTEIRA
// (acao, FII -- aporte e venda). A caixinha e reconstruida somando os fluxos
// de poupanca, e sem esta distincao a venda de um FII entrava na conta como
// resgate da reserva. Flag, e nao nome: renomear a categoria nao pode quebrar
// a reconstrucao.
addColumnIfMissing('categories', 'savings_kind', 'TEXT');
db.prepare("UPDATE categories SET savings_kind = 'wallet' WHERE type = 'savings' AND name = 'Carteira de investimentos' AND savings_kind IS NULL").run();

export type TxType = 'income' | 'expense' | 'savings';

export interface CategoryRow {
  id: number;
  name: string;
  type: TxType;
  sort_order: number;
  color: string | null;
  icon: string | null;
  essential: number;
  /** So em receitas: fixed | variable | reimbursement. */
  income_kind: string | null;
  archived: number;
}

export interface AccountRow {
  id: number;
  external_id: string | null;
  item_id: string | null;
  name: string;
  institution: string | null;
  kind: 'bank' | 'credit';
  number: string | null;
  balance: number | null;
  currency: string;
  closing_day: number | null;
  due_day: number | null;
  source: string;
  last_sync_at: string | null;
  archived: number;
  custom_name: string | null;
}

export interface TransactionRow {
  id: number;
  dedupe_key: string;
  external_id: string | null;
  account_id: number | null;
  date: string;
  effective_date: string;
  description: string;
  description_raw: string | null;
  /** O nome que você deu. Quando existe, é o que aparece na tela. */
  alias: string | null;
  merchant: string | null;
  amount: number;
  type: TxType;
  category_id: number | null;
  category_source: 'none' | 'rule' | 'manual' | 'provider';
  installment_current: number | null;
  installment_total: number | null;
  installment_key: string | null;
  installment_amount: number | null;
  source: string;
  notes: string | null;
  ignored: number;
  /** Quem decidiu o `ignored`: 'auto' (heurística) ou 'manual' (você). */
  ignored_source: 'auto' | 'manual';
  created_at: string;
  updated_at: string;
}

export interface RuleRow {
  id: number;
  pattern: string;
  is_regex: number;
  category_id: number;
  type: TxType;
  priority: number;
  hits: number;
  enabled: number;
  created_at: string;
}

export function getSetting(key: string): string | null {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
    | { value: string | null }
    | undefined;
  return row?.value ?? null;
}

export function setSetting(key: string, value: string): void {
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(key, value);
}
