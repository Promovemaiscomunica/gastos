PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

-- Categorias de Income / Expenses / Savings (espelha a planilha).
CREATE TABLE IF NOT EXISTS categories (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT    NOT NULL,
  type        TEXT    NOT NULL CHECK (type IN ('income','expense','savings')),
  sort_order  INTEGER NOT NULL DEFAULT 0,
  color       TEXT,
  archived    INTEGER NOT NULL DEFAULT 0,
  UNIQUE (name, type)
);

-- Uma conta ou cartao. Vem do Pluggy, de um arquivo OFX, ou criada na mao.
CREATE TABLE IF NOT EXISTS accounts (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  external_id    TEXT UNIQUE,              -- id da conta no Pluggy
  item_id        TEXT,                     -- itemId do Pluggy (a conexao com o banco)
  name           TEXT    NOT NULL,
  institution    TEXT,
  kind           TEXT    NOT NULL DEFAULT 'bank' CHECK (kind IN ('bank','credit')),
  number         TEXT,
  balance        REAL,
  currency       TEXT    NOT NULL DEFAULT 'BRL',
  -- Cartao de credito: usados para calcular a data efetiva (competencia da fatura).
  closing_day    INTEGER,
  due_day        INTEGER,
  source         TEXT    NOT NULL DEFAULT 'manual',
  last_sync_at   TEXT,
  archived       INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS transactions (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  -- Chave de deduplicacao. Para o Pluggy e o id deles; para OFX e o FITID;
  -- para importacao sem id estavel e um hash de conta+data+valor+descricao.
  dedupe_key          TEXT    NOT NULL UNIQUE,
  external_id         TEXT,
  account_id          INTEGER REFERENCES accounts(id) ON DELETE SET NULL,

  -- date = quando a compra aconteceu. effective_date = quando pesa no bolso
  -- (para cartao, o vencimento da fatura). Mesma ideia da planilha.
  date                TEXT    NOT NULL,
  effective_date      TEXT    NOT NULL,

  description         TEXT    NOT NULL,
  description_raw     TEXT,
  -- O nome que VOCE deu. Entra na frente da descricao so na hora de mostrar;
  -- a original continua guardada, porque as regras dependem dela.
  alias               TEXT,
  merchant            TEXT,

  amount              REAL    NOT NULL,   -- sempre positivo; o sinal vive em `type`
  type                TEXT    NOT NULL CHECK (type IN ('income','expense','savings')),

  -- Compra internacional: valor e moeda de origem (ex.: 21.52 "USD"), so quando
  -- diferentes da moeda da conta. `amount` acima ja e o valor convertido em real.
  original_amount     REAL,
  original_currency   TEXT,

  category_id         INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  category_source     TEXT    NOT NULL DEFAULT 'none'
                        CHECK (category_source IN ('none','rule','manual','provider')),

  -- Parcelas: a planilha ja registrava "- Parcela 7/10" no texto. Aqui vira dado.
  installment_current INTEGER,
  installment_total   INTEGER,
  installment_key     TEXT,               -- agrupa as parcelas da mesma compra
  installment_amount  REAL,               -- valor total da compra, quando conhecido

  source              TEXT    NOT NULL DEFAULT 'manual',
  notes               TEXT,
  ignored             INTEGER NOT NULL DEFAULT 0,  -- fora de relatorios (ex: transferencia interna)
  -- Quem decidiu o `ignored`. 'manual' e blindado contra a reavaliacao que
  -- roda a cada sync: o que voce escolheu na mao nao volta sozinho.
  ignored_source      TEXT    NOT NULL DEFAULT 'auto'
                        CHECK (ignored_source IN ('auto','manual')),
  created_at          TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at          TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_tx_effective  ON transactions(effective_date);
CREATE INDEX IF NOT EXISTS idx_tx_date       ON transactions(date);
CREATE INDEX IF NOT EXISTS idx_tx_category   ON transactions(category_id);
CREATE INDEX IF NOT EXISTS idx_tx_account    ON transactions(account_id);
CREATE INDEX IF NOT EXISTS idx_tx_instkey    ON transactions(installment_key);

-- Regras de categorizacao automatica. Sao dados, nao codigo: toda correcao
-- manual na UI pode virar uma regra nova.
CREATE TABLE IF NOT EXISTS rules (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  pattern     TEXT    NOT NULL,
  is_regex    INTEGER NOT NULL DEFAULT 0,
  category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  type        TEXT    NOT NULL CHECK (type IN ('income','expense','savings')),
  priority    INTEGER NOT NULL DEFAULT 100,   -- menor roda primeiro
  hits        INTEGER NOT NULL DEFAULT 0,
  enabled     INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_rules_priority ON rules(priority, id);

-- Orcamento por categoria/mes (o "Budget Planning" da planilha).
CREATE TABLE IF NOT EXISTS budgets (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  year        INTEGER NOT NULL,
  month       INTEGER NOT NULL CHECK (month BETWEEN 1 AND 12),
  category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  amount      REAL    NOT NULL DEFAULT 0,
  UNIQUE (year, month, category_id)
);

CREATE TABLE IF NOT EXISTS sync_log (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at   TEXT NOT NULL DEFAULT (datetime('now')),
  finished_at  TEXT,
  source       TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'running',
  inserted     INTEGER NOT NULL DEFAULT 0,
  updated      INTEGER NOT NULL DEFAULT 0,
  skipped      INTEGER NOT NULL DEFAULT 0,
  message      TEXT
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT
);

-- Conexoes do Pluggy (items). Nao da para listar pela API: o endpoint
-- GET /items existe mas e opt-in, desabilitado por padrao. O itemId chega
-- pelo onSuccess do widget Pluggy Connect e fica guardado aqui.
CREATE TABLE IF NOT EXISTS pluggy_items (
  item_id     TEXT PRIMARY KEY,
  connector   TEXT,
  status      TEXT,
  added_at    TEXT NOT NULL DEFAULT (datetime('now')),
  last_sync_at TEXT
);

-- Metas e reserva de emergencia.
--
-- A reserva e uma meta como as outras, com uma diferenca: o alvo dela nao e um
-- valor digitado, e um multiplo do gasto essencial mensal -- que muda quando os
-- seus gastos mudam. Por isso `reserve_months` em vez de `target_amount`.
CREATE TABLE IF NOT EXISTS goals (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  name           TEXT    NOT NULL,
  kind           TEXT    NOT NULL DEFAULT 'goal' CHECK (kind IN ('reserve','goal')),
  target_amount  REAL,                      -- meta comum
  reserve_months INTEGER,                   -- reserva: meses de gasto essencial
  target_date    TEXT,                      -- opcional; sem ela nao ha prazo
  saved_amount   REAL    NOT NULL DEFAULT 0,
  priority       INTEGER NOT NULL DEFAULT 0,
  color          TEXT,
  icon           TEXT,
  notes          TEXT,
  archived       INTEGER NOT NULL DEFAULT 0,
  created_at     TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at     TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_goals_active ON goals(archived, priority DESC);

-- Posicoes de investimento, como o Pluggy as devolve.
--
-- Nao ha custo de aquisicao aqui de proposito: os conectores nao mandam preco
-- medio de compra, e um "lucro" calculado sobre um custo inventado seria pior
-- do que nao mostrar lucro nenhum. O que existe e o valor de mercado na data
-- da cotacao -- e e isso que a tela mostra.
CREATE TABLE IF NOT EXISTS investments (
  id            TEXT PRIMARY KEY,         -- id do Pluggy
  item_id       TEXT NOT NULL,
  institution   TEXT,
  name          TEXT NOT NULL,
  code          TEXT,                     -- ticker (RECR11, MGLU3...)
  isin          TEXT,
  issuer        TEXT,
  type          TEXT NOT NULL,            -- EQUITY, FIXED_INCOME, MUTUAL_FUND...
  subtype       TEXT,                     -- REAL_ESTATE_FUND, STOCK, BDR, CDB...
  quantity      REAL,
  unit_value    REAL,                     -- cotacao unitaria
  balance       REAL NOT NULL,            -- valor de mercado
  status        TEXT,                     -- ACTIVE, TOTAL_WITHDRAWAL...
  quote_date    TEXT,                     -- data da cotacao
  due_date      TEXT,
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_investments_item ON investments(item_id);

-- Fotografias da carteira ao longo do tempo.
--
-- A tabela `investments` guarda so o AGORA: cada sync apaga e reinsere, entao
-- nao existe historico. Aqui cada linha e um retrato de um dia, para responder
-- "esta crescendo?".
--
-- `market` (FIIs, acoes, CDB) so existe daqui pra frente: o Pluggy nao devolve
-- cotacao passada, entao em retratos reconstruidos ele fica NULL. A `caixinha`,
-- ao contrario, e reconstruivel para tras a partir dos aportes e resgates
-- (type='savings'), ancorada no saldo atual que voce informa.
CREATE TABLE IF NOT EXISTS investment_snapshots (
  date       TEXT PRIMARY KEY,          -- YYYY-MM-DD
  market     REAL,                       -- renda variavel + fixa do Pluggy; NULL quando reconstruido
  caixinha   REAL NOT NULL DEFAULT 0,    -- reserva em RDB, reconstruida dos fluxos
  total      REAL,                       -- market + caixinha; NULL quando market e desconhecido
  positions  INTEGER NOT NULL DEFAULT 0,
  source     TEXT NOT NULL DEFAULT 'live', -- 'live' (sync) ou 'backfill' (reconstruido)
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Alertas dispensados.
--
-- Guarda o id E a assinatura -- o numero que motivou o alerta, arredondado.
-- Dispensar vale para aquele numero: se o estouro cresce, o alerta volta.
-- Sem isso, um "ok, eu sei" no dia 10 calaria o mes inteiro.
CREATE TABLE IF NOT EXISTS alert_dismissals (
  id           TEXT PRIMARY KEY,
  signature    TEXT NOT NULL,
  dismissed_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- O que a projecao disse, guardado no dia em que ela disse.
--
-- Sem isto nao ha como perguntar "ela acerta?": a projecao e recalculada do
-- zero a cada abertura da tela, com o que se sabe HOJE -- e o que se sabe hoje
-- inclui o mes que ja aconteceu. Comparar a projecao de agora com o passado
-- seria dar nota a quem ja viu o gabarito.
--
-- Uma linha por (mes projetado, mes em que a projecao foi feita). A ultima
-- projecao feita dentro de um mes vence: sao muitas leituras da mesma tela, e
-- o que interessa e o que o app sabia ao fim daquele mes.
--
--   lead     meses de antecedencia (1 = feita no mes anterior ao projetado)
--   source   'live'     gravado quando a projecao foi de fato calculada
--            'backfill' reconstruido depois, a partir do que JA existia na
--                       data de corte (parcela so entra se a compra ja tinha
--                       acontecido). E reconstrucao, nao previsao -- por isso
--                       fica marcado, e uma linha 'live' nunca e sobrescrita.
CREATE TABLE IF NOT EXISTS projection_snapshots (
  target_month TEXT    NOT NULL,              -- AAAA-MM projetado
  made_month   TEXT    NOT NULL,              -- AAAA-MM em que a projecao foi feita
  mode         TEXT    NOT NULL DEFAULT 'purchase',
  made_on      TEXT    NOT NULL,              -- AAAA-MM-DD, a data de corte
  lead         INTEGER NOT NULL,
  income       REAL    NOT NULL DEFAULT 0,
  expense      REAL    NOT NULL DEFAULT 0,
  savings      REAL    NOT NULL DEFAULT 0,
  balance      REAL    NOT NULL DEFAULT 0,
  committed    REAL    NOT NULL DEFAULT 0,
  source       TEXT    NOT NULL DEFAULT 'live' CHECK (source IN ('live','backfill')),
  created_at   TEXT    NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (target_month, made_month, mode)
);

CREATE INDEX IF NOT EXISTS idx_projsnap_target ON projection_snapshots(target_month, mode);

-- O que aconteceu com cada posicao: provento, compra, venda.
--
-- Diferente de `investments`, esta tabela NUNCA e apagada no sync. A posicao
-- some do Pluggy quando zera, e o que ela rendeu nao pode sumir junto -- e a
-- unica prova de que um FII vendido em julho pagou R$ 150 em proventos antes.
--
-- Ticker, nome, emissor e tipo vao desnormalizados pelo mesmo motivo: a linha
-- de `investments` a que o movimento se refere pode nao existir mais.
CREATE TABLE IF NOT EXISTS investment_movements (
  id            TEXT PRIMARY KEY,         -- id do Pluggy
  investment_id TEXT NOT NULL,
  item_id       TEXT NOT NULL,
  code          TEXT,
  name          TEXT,
  issuer        TEXT,
  type          TEXT NOT NULL,            -- EQUITY, FIXED_INCOME...
  subtype       TEXT,
  kind          TEXT NOT NULL,            -- BUY, SELL, INTEREST, TAX...
  date          TEXT NOT NULL,            -- AAAA-MM-DD
  quantity      REAL,
  unit_value    REAL,
  amount        REAL NOT NULL DEFAULT 0,
  description   TEXT,
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_invmov_date ON investment_movements(date);
CREATE INDEX IF NOT EXISTS idx_invmov_investment ON investment_movements(investment_id);
