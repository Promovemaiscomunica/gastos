/**
 * Um banco de demonstração, com a vida financeira de uma pessoa que não existe.
 *
 * É o que aparece nos prints do README e o que `npm run demo` abre: doze meses
 * de salário, contas da casa, mercado, delivery, compras parceladas, uma
 * reserva, metas e uma carteira pequena. Os valores saem de uma semente fixa —
 * rodar de novo dá o mesmo banco, só que sempre terminando no mês de hoje.
 *
 * Os tickers da carteira são inventados (LOGX11, DEMO3…) de propósito: um
 * print de README não é recomendação de investimento.
 *
 * Grava em data/demo.db. O seu banco não é tocado.
 */
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';
import type { IncomingTransaction } from '../server/ingest.ts';

const BANCO = resolve('data/demo.db');
for (const ext of ['', '-wal', '-shm']) rmSync(BANCO + ext, { force: true });
// Os módulos do servidor abrem o banco ao serem importados: DB_PATH vem antes.
process.env.DB_PATH = BANCO;

const { db, setSetting } = await import('../server/db.ts');
const { seed } = await import('../server/seed.ts');
const { ingest } = await import('../server/ingest.ts');
const { updateProfile } = await import('../server/profile.ts');
const { setCaixinhaBalance, backfillCaixinhaSnapshots, recordDailySnapshot } = await import('../server/snapshots.ts');
const { backfillProjectionHistory } = await import('../server/accuracy.ts');

seed();

/* --- Sorteio reprodutível ------------------------------------------------- */

let semente = 20260911;
/** mulberry32: a mesma sequência a cada execução. */
function sorteio(): number {
  semente = (semente + 0x6d2b79f5) | 0;
  let t = Math.imul(semente ^ (semente >>> 15), 1 | semente);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const entre = (min: number, max: number) => Math.round((min + sorteio() * (max - min)) * 100) / 100;
const inteiro = (min: number, max: number) => Math.floor(min + sorteio() * (max - min + 1));
const umDe = <T,>(lista: T[]): T => lista[Math.floor(sorteio() * lista.length)] as T;

/* --- Datas ---------------------------------------------------------------- */

const hoje = new Date();
hoje.setHours(0, 0, 0, 0);
const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Um dia do mês (1–12), ou null se ainda não chegou. O mês de hoje fica pela metade, como na vida. */
function dia(ano: number, mes: number, d: number): string | null {
  const ultimo = new Date(ano, mes, 0).getDate();
  const data = new Date(ano, mes - 1, Math.min(d, ultimo));
  return data <= hoje ? iso(data) : null;
}

const MESES: { ano: number; mes: number }[] = [];
for (let i = 11; i >= 0; i -= 1) {
  const d = new Date(hoje.getFullYear(), hoje.getMonth() - i, 1);
  MESES.push({ ano: d.getFullYear(), mes: d.getMonth() + 1 });
}

/* --- Contas --------------------------------------------------------------- */

const novaConta = db.prepare(`
  INSERT INTO accounts (name, institution, kind, balance, closing_day, due_day, source)
  VALUES (?, 'Banco Exemplo', ?, ?, ?, ?, 'manual')
`);
const CONTA = Number(novaConta.run('Conta corrente', 'bank', 4870.35, null, null).lastInsertRowid);
const CARTAO = Number(novaConta.run('Cartão de crédito', 'credit', 2415.8, 3, 10).lastInsertRowid);

/* --- Lançamentos ---------------------------------------------------------- */

const linhas: IncomingTransaction[] = [];
let seq = 0;
/** Positivo entra, negativo sai — como no extrato. Devolve o id para marcar depois. */
function lanca(conta: number, data: string | null, descricao: string, valor: number, extra: Partial<IncomingTransaction> = {}) {
  if (!data) return null;
  const externalId = `demo-${(seq += 1)}`;
  linhas.push({ externalId, accountId: conta, date: data, description: descricao, signedAmount: valor, source: 'demo', ...extra });
  return externalId;
}

const aportesReserva: string[] = [];
const aportesCarteira: string[] = [];
const freelas: string[] = [];

MESES.forEach(({ ano, mes }, i) => {
  // Renda: CLT com adiantamento no dia 20 e o resto no dia 5.
  lanca(CONTA, dia(ano, mes, 5), 'PAGAMENTO DE SALARIO', 3720);
  lanca(CONTA, dia(ano, mes, 20), 'PAGAMENTO DE SALARIO ADIANTAMENTO', 2480);
  if (mes === 11) lanca(CONTA, dia(ano, mes, 28), 'PAGAMENTO DE SALARIO 13O 1A PARCELA', 3900);
  if (mes === 12) lanca(CONTA, dia(ano, mes, 18), 'PAGAMENTO DE SALARIO 13O 2A PARCELA', 2350);
  if (i % 4 === 2) {
    const id = lanca(CONTA, dia(ano, mes, 14), 'PIX RECEBIDO ESTUDIO CRIATIVO LTDA', entre(700, 1400));
    if (id) freelas.push(id);
  }

  // Contas da casa, saúde, e o que vai para a reserva, na conta corrente.
  lanca(CONTA, dia(ano, mes, 28), 'ALUGUEL APARTAMENTO', -1850);
  lanca(CONTA, dia(ano, mes, 25), 'CONDOMINIO RESIDENCIAL', -480);
  lanca(CONTA, dia(ano, mes, 15), 'ENEL DISTRIBUICAO', -entre(135, 215));
  lanca(CONTA, dia(ano, mes, 12), 'VIVO FIBRA', -119.9);
  lanca(CONTA, dia(ano, mes, 20), 'UNIMED PLANO DE SAUDE', -389);
  const reserva = lanca(CONTA, dia(ano, mes, 6), 'APLICACAO CAIXINHA RESERVA', -700);
  if (reserva) aportesReserva.push(reserva);
  if (mes % 3 === 0) {
    const aporte = lanca(CONTA, dia(ano, mes, 21), 'APLICACAO TESOURO DIRETO', -500);
    if (aporte) aportesCarteira.push(aporte);
  }

  // O dia a dia, no cartão.
  const mercados = inteiro(4, 5);
  for (let k = 0; k < mercados; k += 1) {
    lanca(CARTAO, dia(ano, mes, 2 + k * 6 + inteiro(0, 2)), 'SUPERMERCADO BOA COMPRA', -entre(110, 360));
  }
  const pedidos = inteiro(5, 9);
  for (let k = 0; k < pedidos; k += 1) {
    const loja = umDe(['IFOOD *SUSHI DA ESQUINA', 'IFOOD *PIZZARIA BELLA', 'IFOOD *HAMBURGUERIA 21', 'IFOOD *COMIDA CASEIRA']);
    lanca(CARTAO, dia(ano, mes, inteiro(1, 28)), loja, -entre(32, 88));
  }
  const corridas = inteiro(5, 10);
  for (let k = 0; k < corridas; k += 1) lanca(CARTAO, dia(ano, mes, inteiro(1, 28)), 'UBER *TRIP', -entre(14, 42));
  lanca(CARTAO, dia(ano, mes, inteiro(2, 12)), 'POSTO IPIRANGA', -entre(170, 250));
  lanca(CARTAO, dia(ano, mes, inteiro(15, 27)), 'POSTO SHELL', -entre(150, 230));
  lanca(CARTAO, dia(ano, mes, 17), 'NETFLIX.COM', -55.9);
  // Os dois últimos meses ficaram mais caros: é o que acende o alerta de reajuste.
  lanca(CARTAO, dia(ano, mes, 9), 'SPOTIFY', i >= MESES.length - 2 ? -23.9 : -21.9);
  lanca(CARTAO, dia(ano, mes, 3), 'SMARTFIT', -119.9);
  lanca(CARTAO, dia(ano, mes, inteiro(1, 28)), 'RESTAURANTE SABOR DO MAR', -entre(70, 160));
  if (sorteio() < 0.8) lanca(CARTAO, dia(ano, mes, inteiro(1, 28)), 'DROGASIL', -entre(24, 96));
  if (sorteio() < 0.5) lanca(CARTAO, dia(ano, mes, inteiro(1, 28)), 'CINEMARK', -entre(58, 96));
  if (sorteio() < 0.35) lanca(CARTAO, dia(ano, mes, inteiro(1, 28)), 'RENNER', -entre(120, 280));
  if (sorteio() < 0.3) lanca(CARTAO, dia(ano, mes, inteiro(1, 28)), 'STEAM PURCHASE', -entre(20, 90));
  if (sorteio() < 0.6) lanca(CARTAO, dia(ano, mes, inteiro(1, 28)), 'PETZ', -entre(85, 170));
  if (sorteio() < 0.4) lanca(CARTAO, dia(ano, mes, inteiro(1, 28)), 'BARBEARIA DO CENTRO', -45);
});

/**
 * Uma compra parcelada com o plano inteiro, fatura por fatura — como o Pluggy
 * manda nos emissores que informam as parcelas futuras. É o que deixa o Painel
 * e a Projeção saberem quanto das próximas faturas já está comprometido.
 */
function parcelado(descricao: string, mesesAtras: number, diaCompra: number, total: number, parcela: number) {
  const compra = new Date(hoje.getFullYear(), hoje.getMonth() - mesesAtras, diaCompra);
  for (let k = 1; k <= total; k += 1) {
    // O cartão fecha no dia 3: a compra feita depois disso cai na fatura seguinte.
    const fatura = new Date(compra.getFullYear(), compra.getMonth() + k, 1);
    const billMonth = `${fatura.getFullYear()}-${String(fatura.getMonth() + 1).padStart(2, '0')}`;
    lanca(CARTAO, iso(compra), descricao, -parcela, {
      installment: { current: k, total },
      purchaseDate: iso(compra),
      billMonth,
    });
  }
}
parcelado('MAGAZINE LUIZA NOTEBOOK', 4, 14, 10, 389.9);
parcelado('LATAM AIRLINES', 1, 22, 6, 412.5);
parcelado('DECATHLON BICICLETA', 8, 6, 8, 187.4);

const resultado = ingest(linhas);

/* --- O que é decisão sua, e não do extrato --------------------------------- */

const categoria = (nome: string): number => {
  const c = db.prepare('SELECT id FROM categories WHERE name = ?').get(nome) as { id: number } | undefined;
  if (!c) throw new Error(`categoria "${nome}" não existe no seed`);
  return c.id;
};

const idFreelas = Number(
  db
    .prepare(
      `INSERT INTO categories (name, type, sort_order, color, icon, income_kind)
       VALUES ('Freelas', 'income', 50, '#20c997', 'briefcase', 'variable')`,
    )
    .run().lastInsertRowid,
);

// Aplicação é poupança — o extrato só sabe que saiu dinheiro.
const poupanca = db.prepare(`
  UPDATE transactions
     SET type = 'savings', category_id = ?, category_source = 'manual', ignored = 0, ignored_source = 'manual'
   WHERE external_id = ?
`);
for (const id of aportesReserva) poupanca.run(categoria('Reserva de emergência'), id);
for (const id of aportesCarteira) poupanca.run(categoria('Carteira de investimentos'), id);
const manual = db.prepare(`UPDATE transactions SET category_id = ?, category_source = 'manual' WHERE external_id = ?`);
for (const id of freelas) manual.run(idFreelas, id);

/* --- Orçamento, metas, perfil ---------------------------------------------- */

const ORCAMENTO: [string, number][] = [
  ['Salário', 6200],
  ['Casa', 2700],
  ['Mercado', 1300],
  ['Comida', 650],
  ['Carro', 650],
  ['Saúde e Bem-Estar', 560],
  ['Assinaturas', 200],
  ['Entretenimento e Lazer', 250],
  ['Despesas Pessoais', 300],
  ['Pet', 150],
  ['Jogos', 80],
  ['Viagem', 450],
  ['Outros', 450],
];
const orcar = db.prepare(`
  INSERT INTO budgets (year, month, category_id, amount) VALUES (?, ?, ?, ?)
  ON CONFLICT(year, month, category_id) DO UPDATE SET amount = excluded.amount
`);
for (const ano of new Set(MESES.map((m) => m.ano))) {
  for (let m = 1; m <= 12; m += 1) for (const [nome, valor] of ORCAMENTO) orcar.run(ano, m, categoria(nome), valor);
}

const daquiA = (meses: number) => iso(new Date(hoje.getFullYear(), hoje.getMonth() + meses, 1));
const meta = db.prepare(`
  INSERT INTO goals (name, kind, target_amount, reserve_months, target_date, saved_amount, priority, color, icon)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
`);
meta.run('Reserva de emergência', 'reserve', null, 6, null, 9400, 1, null, null);
meta.run('Viagem para o Chile', 'goal', 12000, null, daquiA(10), 3800, 0, '#e8590c', 'plane');
meta.run('Entrada do apartamento', 'goal', 40000, null, null, 6500, 0, '#1971c2', 'house');

updateProfile({ name: 'Ana', regime: 'clt', payDays: [5, 20], onboardingDone: true, essentialsReviewed: true });
setSetting('checklist.dismissed', '1');
setSetting('labor.grossSalary', '7800');
setSetting('labor.admission', '2022-03-14');
setSetting('labor.vacations', JSON.stringify([{ start: iso(new Date(hoje.getFullYear(), hoje.getMonth() + 3, 5)), days: 20, advance13: false }]));
setSetting('labor.sellVacationDays', '10');
setSetting('labor.fgtsBalance', '18450');
setSetting('labor.birthday', '1994-06-18');
setSetting('labor.fgtsAnniversary', '0');

/* --- Carteira -------------------------------------------------------------- */

const posicao = db.prepare(`
  INSERT INTO investments (id, item_id, institution, name, code, issuer, type, subtype, quantity, unit_value, balance, status, quote_date, due_date)
  VALUES (@id, 'demo', 'Corretora Exemplo', @name, @code, @issuer, @type, @subtype, @quantity, @unit_value, @balance, @status, @quote_date, @due_date)
`);
const POSICOES = [
  { id: 'demo-selic', name: 'Tesouro Selic 2029', code: null, issuer: 'Tesouro Nacional', type: 'FIXED_INCOME', subtype: 'TREASURY', quantity: 0.52, unit_value: 16150, due_date: '2029-03-01' },
  { id: 'demo-cdb', name: 'CDB Banco Exemplo 110% CDI', code: null, issuer: 'Banco Exemplo', type: 'FIXED_INCOME', subtype: 'CDB', quantity: 1, unit_value: 5234.1, due_date: '2027-06-15' },
  { id: 'demo-logx', name: 'FII Logística Exemplo', code: 'LOGX11', issuer: 'Gestora Exemplo', type: 'EQUITY', subtype: 'REAL_ESTATE_FUND', quantity: 18, unit_value: 158.4, due_date: null },
  { id: 'demo-renx', name: 'FII Renda Urbana Exemplo', code: 'RENX11', issuer: 'Gestora Exemplo', type: 'EQUITY', subtype: 'REAL_ESTATE_FUND', quantity: 15, unit_value: 139.9, due_date: null },
  { id: 'demo-demo', name: 'Indústria Demo ON', code: 'DEMO3', issuer: 'Indústria Demo', type: 'EQUITY', subtype: 'STOCK', quantity: 40, unit_value: 41.8, due_date: null },
  { id: 'demo-fict', name: 'Fictícia Holding PN', code: 'FICT4', issuer: 'Fictícia Holding', type: 'EQUITY', subtype: 'STOCK', quantity: 200, unit_value: 10.35, due_date: null },
  { id: 'demo-etfx', name: 'ETF Global Exemplo', code: 'ETFX11', issuer: 'Gestora Exemplo', type: 'ETF', subtype: 'ETF', quantity: 5, unit_value: 352.6, due_date: null },
];
for (const p of POSICOES) {
  posicao.run({ ...p, balance: Math.round(p.quantity * p.unit_value * 100) / 100, status: 'ACTIVE', quote_date: iso(hoje) });
}
// Uma posição já vendida, para a Carteira ter o que mostrar em "encerradas".
posicao.run({
  id: 'demo-varx', name: 'FII Varejo Exemplo', code: 'VARX11', issuer: 'Gestora Exemplo', type: 'EQUITY',
  subtype: 'REAL_ESTATE_FUND', quantity: 0, unit_value: 92.5, balance: 0, status: 'TOTAL_WITHDRAWAL', quote_date: iso(hoje), due_date: null,
});

const movimento = db.prepare(`
  INSERT INTO investment_movements (id, investment_id, item_id, code, name, issuer, type, subtype, kind, date, quantity, unit_value, amount, description)
  VALUES (@id, @investment_id, 'demo', @code, @name, @issuer, @type, @subtype, @kind, @date, @quantity, @unit_value, @amount, @description)
`);
let mov = 0;
function movimenta(p: { id: string; code: string | null; name: string; issuer: string; type: string; subtype: string }, kind: string, data: string | null, valor: number, quantidade: number | null = null) {
  if (!data) return;
  movimento.run({
    id: `demo-mov-${(mov += 1)}`, investment_id: p.id, code: p.code, name: p.name, issuer: p.issuer, type: p.type,
    subtype: p.subtype, kind, date: data, quantity: quantidade, unit_value: null, amount: valor, description: kind,
  });
}
const achar = (id: string) => POSICOES.find((p) => p.id === id)!;
const varx = { id: 'demo-varx', code: 'VARX11', name: 'FII Varejo Exemplo', issuer: 'Gestora Exemplo', type: 'EQUITY', subtype: 'REAL_ESTATE_FUND' };

MESES.forEach(({ ano, mes }, i) => {
  movimenta(achar('demo-logx'), 'INTEREST', dia(ano, mes, 14), 19.8);
  movimenta(achar('demo-renx'), 'INTEREST', dia(ano, mes, 15), 14.25);
  if (mes % 3 === 0) movimenta(achar('demo-fict'), 'INTEREST', dia(ano, mes, 1), 24);
  if (mes % 6 === 0) movimenta(achar('demo-demo'), 'INTEREST', dia(ano, mes, 20), 18);
  if (mes % 3 === 0) movimenta(achar('demo-selic'), 'BUY', dia(ano, mes, 21), 500);
  if (i < 8) movimenta(varx, 'INTEREST', dia(ano, mes, 16), 9.6);
});
movimenta(achar('demo-cdb'), 'BUY', iso(new Date(hoje.getFullYear(), hoje.getMonth() - 10, 12)), 5000);
movimenta(varx, 'SELL', iso(new Date(hoje.getFullYear(), hoje.getMonth() - 4, 9)), 1480, 16);

/* --- Histórico: reserva, patrimônio e o placar da Projeção ----------------- */

setCaixinhaBalance(9400);
backfillCaixinhaSnapshots();

const mercado = POSICOES.reduce((s, p) => s + p.quantity * p.unit_value, 0);
const retrato = db.prepare(`
  INSERT OR REPLACE INTO investment_snapshots (date, market, caixinha, total, positions, source)
  VALUES (?, ?, ?, ?, ?, 'live')
`);
for (let semana = 26; semana >= 1; semana -= 1) {
  const d = new Date(hoje);
  d.setDate(d.getDate() - semana * 7);
  const t = 1 - semana / 26;
  const valor = Math.round(mercado * (0.7 + 0.3 * t) * (0.98 + sorteio() * 0.04) * 100) / 100;
  const caixinha = Math.max(9400 - Math.ceil(semana / 4.3) * 700, 0);
  retrato.run(iso(d), valor, caixinha, valor + caixinha, POSICOES.length);
}
recordDailySnapshot();
backfillProjectionHistory('purchase');
backfillProjectionHistory('accrual');

db.pragma('wal_checkpoint(TRUNCATE)');
db.close();

console.log(
  `data/demo.db: ${resultado.inserted} lançamentos em ${MESES.length} meses, ${POSICOES.length} posições na carteira, 3 metas.`,
);
