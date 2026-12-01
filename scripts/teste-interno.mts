/**
 * Transferencia interna e pagamento de fatura, contra os formatos reais de
 * bancos brasileiros (Itau, Sicredi, Mercado Pago). Roda num banco temporario: nunca no seu.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'gastos-teste-interno-'));
process.env.DB_PATH = join(dir, 'teste.db');

const { db } = await import('../server/db.ts');
const { isInternal, matchCardPayments } = await import('../server/internal.ts');

let ok = 0;
let total = 0;
function confere(nome: string, obtido: unknown, esperado: unknown) {
  total += 1;
  const passou = obtido === esperado;
  if (passou) ok += 1;
  console.log(`${passou ? 'ok  ' : 'ERRO'} ${nome}${passou ? '' : ` -> ${String(obtido)} (esperado ${String(esperado)})`}`);
}

// --- Pix para si mesma com o nome abreviado (Itau) --------------------------
const DONA = 'FULANA BELTRANA CICRANA SOUZA';
confere('Itau abrevia o titular: "F B C SOUZA" e interno',
  isInternal('Pix recebido F B C SOUZA', DONA), true);
confere('Itau antigo: so iniciais colado na data ("F B C S18/09") e interno',
  isInternal('PIX RECEBIDO PIX TRANSF F B C S14/01', DONA), true);
confere('nome completo continua valendo',
  isInternal('PAGAMENTO PIX 00000000000 FULANA BELTRANA C SOUZA', DONA), true);
confere('parente com uma inicial so ("F SOUZA") nao e interno',
  isInternal('Pix recebido F SOUZA', DONA), false);
confere('outra pessoa com parte das iniciais ("F B SOUZA") nao e interno',
  isInternal('Pix recebido F B SOUZA', DONA), false);
confere('titular com dois nomes nao gera abreviacao',
  isInternal('Pix recebido F SOUZA', 'FULANA SOUZA'), false);
confere('cliente pagando continua receita',
  isInternal('RECEBIMENTO PIX 11222333000144 CLIENTE EXEMPLO LTDA', DONA), false);

// --- Fatura paga: as duas pontas saem dos totais -----------------------------
const conta = (nome: string, kind: string) =>
  Number(db.prepare('INSERT INTO accounts (name, kind) VALUES (?, ?)').run(nome, kind).lastInsertRowid);
const ITAU = conta('Conta A', 'bank');
const SICREDI = conta('Conta B', 'bank');
const PERSON = conta('Cartao A', 'credit');
const SICVISA = conta('Cartao B', 'credit');
const MP = conta('Cartao C', 'credit');

let n = 0;
const lanca = (account: number, type: string, amount: number, date: string, description: string, ignored = 0) =>
  Number(db.prepare(`
    INSERT INTO transactions (dedupe_key, account_id, date, effective_date, description, amount, type, ignored)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(`t${n++}`, account, date, date, description, amount, type, ignored).lastInsertRowid);

const cartaoDebAuto = lanca(PERSON, 'income', 1500, '2026-11-25', 'PAGAMENTO DEBITO AUTOMATICO');
const contaDebAuto = lanca(ITAU, 'expense', 1500, '2026-11-25', 'Débito automático Fatura Visa Exemplo');
const cartaoSicredi = lanca(SICVISA, 'income', 800, '2026-11-06', 'PAGAMENTO 012345678');
const contaSicredi = lanca(SICREDI, 'expense', 800, '2026-11-06', 'DEB.CTA.FATURA 99888777000166 COOPERATIVA EXEMPLO');
// Ja escondido pela palavra-chave; a perna da conta ainda contava.
const cartaoMP = lanca(MP, 'income', 450.25, '2026-11-17', 'Pagamento recebido', 1);
const contaMP = lanca(ITAU, 'expense', 450.25, '2026-11-17', 'Pagamento de Pix QR Code MERCADO PAGO INSTITUICAO DE PAGAMEN');
// Cartao que nao esta no app: o pagamento e o unico registro do gasto.
const cartaoFora = lanca(SICREDI, 'expense', 320, '2026-11-16', 'PAGAMENTO PIX 11222333000199 EMISSORA DE CARTAO SA');
// Estorno abate a fatura de verdade.
const estorno = lanca(PERSON, 'income', 12.9, '2026-11-20', 'CANCELAMENTO PARCIAL DE COMPRA - FARMACIA EXEMPLO');
// Mesmo valor, mas longe demais no tempo para ser a mesma fatura.
const cartaoLonge = lanca(SICVISA, 'income', 700, '2026-10-01', 'PAGAMENTO 031111111');
const contaLonge = lanca(SICREDI, 'expense', 700, '2026-10-20', 'PAGAMENTO PIX 11111111000111 FORNECEDOR');

matchCardPayments();

const ignorado = (id: number) =>
  (db.prepare('SELECT ignored FROM transactions WHERE id = ?').get(id) as { ignored: number }).ignored;

confere('pagamento no cartao (debito automatico) sai da receita', ignorado(cartaoDebAuto), 1);
confere('debito da fatura na conta sai da despesa', ignorado(contaDebAuto), 1);
confere('pagamento no cartao Sicredi sai da receita', ignorado(cartaoSicredi), 1);
confere('DEB.CTA.FATURA na conta sai da despesa', ignorado(contaSicredi), 1);
confere('Mercado Pago: cartao continua fora', ignorado(cartaoMP), 1);
confere('Mercado Pago: Pix da conta para a fatura sai da despesa', ignorado(contaMP), 1);
confere('fatura de cartao fora do app continua despesa', ignorado(cartaoFora), 0);
confere('estorno no cartao continua contando', ignorado(estorno), 0);
confere('pagamento no cartao sem par ainda nao e receita', ignorado(cartaoLonge), 1);
confere('saida de mesmo valor 19 dias depois nao e a fatura', ignorado(contaLonge), 0);

db.close();
rmSync(dir, { recursive: true, force: true });

console.log(`\n${ok}/${total} passaram`);
if (ok !== total) process.exitCode = 1;
