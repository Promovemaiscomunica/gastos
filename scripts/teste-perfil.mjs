/**
 * Perfil, primeiros passos e o módulo de trabalho, contra o servidor de
 * verdade num banco temporário.
 *
 * Primeiro uso: boas-vindas pendentes, perfil que normaliza o que recebe, 13º
 * e férias que somem para PJ e voltam para CLT, a lista de primeiros passos.
 * Depois um banco que já tem lançamento: ao reabrir ele pula as boas-vindas
 * sozinho — e "refazer as boas-vindas" sobrevive a fechar o app.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gastos-perfil-'));
let passaram = 0;
let total = 0;
const confere = (nome, cond, detalhe = '') => {
  total += 1;
  if (cond) passaram += 1;
  console.log(`${cond ? 'ok  ' : 'ERRO'} ${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

/** O servidor num processo só (node --import tsx): encerrar é um kill, em qualquer sistema. */
async function subir(porta, dbPath) {
  const env = { ...process.env, PORT: String(porta), DB_PATH: dbPath, DOTENV_CONFIG_PATH: path.join(tmp, 'sem.env') };
  delete env.GASTOS_TOKEN;
  const filho = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  filho.stdout.on('data', (d) => (log += d));
  filho.stderr.on('data', (d) => (log += d));
  const base = `http://127.0.0.1:${porta}`;
  for (let i = 0; i < 80; i += 1) {
    try {
      if ((await fetch(`${base}/api/profile`)).status < 500) return { filho, base };
    } catch {
      /* ainda subindo */
    }
    await espera(400);
  }
  filho.kill();
  throw new Error(`o servidor não subiu:\n${log}`);
}

async function parar({ filho }) {
  if (filho.exitCode !== null) return;
  const saiu = new Promise((r) => filho.once('exit', r));
  filho.kill();
  await Promise.race([saiu, espera(5000)]);
}

async function api(base, url, init = {}) {
  const headers = init.body ? { 'Content-Type': 'application/json' } : undefined;
  const r = await fetch(base + url, { ...init, headers });
  return { status: r.status, body: await r.json().catch(() => null) };
}
const put = (base, url, corpo) => api(base, url, { method: 'PUT', body: JSON.stringify(corpo) });

// Um lançamento só, no formato que qualquer banco exporta.
const OFX = [
  'OFXHEADER:100',
  'DATA:OFXSGML',
  'VERSION:102',
  '',
  '<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKTRANLIST>',
  '<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260105<TRNAMT>-42.50<FITID>teste-1<MEMO>PADARIA EXEMPLO</STMTTRN>',
  '</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>',
].join('\n');

let servidor = null;
try {
  // --- Primeiro uso ---------------------------------------------------------
  servidor = await subir(3099, path.join(tmp, 'novo.db'));
  const A = servidor.base;
  const hoje = new Date();

  let r = await api(A, '/api/profile');
  confere('banco novo: boas-vindas pendentes', r.body.onboardingDone === false);
  confere('banco novo: sem dado e sem regime', r.body.hasData === false && r.body.regime === null);
  confere('banco novo: acha a categoria de renda', typeof r.body.incomeCategoryId === 'number');
  const rendaId = r.body.incomeCategoryId;

  r = await api(A, '/api/checklist');
  confere('primeiros passos começam em 0 de 5', r.body.done === 0 && r.body.total === 5, `${r.body.done}/${r.body.total}`);

  r = await put(A, '/api/profile', { name: '  Ana  ', regime: 'pj', payDays: [20, 5, 5] });
  confere('perfil normaliza nome e dias', r.body.name === 'Ana' && JSON.stringify(r.body.payDays) === '[5,20]');

  r = await api(A, '/api/labor');
  confere('PJ: sem 13º nem férias', r.body.applies === false && r.body.events.length === 0);

  r = await api(A, `/api/dashboard?year=${hoje.getFullYear()}&month=${hoje.getMonth() + 1}`);
  confere('Painel: o previsto traz os dias', JSON.stringify(r.body.expected?.payDays) === '[5,20]');

  r = await put(A, '/api/profile', { regime: 'invalido' });
  confere('regime inválido é recusado', r.status === 400, `HTTP ${r.status}`);

  await put(A, '/api/budgets', {
    year: hoje.getFullYear(),
    month: hoje.getMonth() + 1,
    categoryId: rendaId,
    amount: 4000,
    untilDecember: true,
  });
  const categorias = (await api(A, '/api/categories')).body;
  const outra = categorias.find((c) => c.type === 'expense' && !c.essential);
  await api(A, `/api/categories/${outra.id}`, { method: 'PATCH', body: JSON.stringify({ essential: true }) });
  await api(A, '/api/goals', {
    method: 'POST',
    body: JSON.stringify({ name: 'Reserva de emergência', kind: 'reserve', reserveMonths: 12, savedAmount: 1000 }),
  });
  r = await api(A, '/api/checklist');
  const feito = Object.fromEntries(r.body.items.map((i) => [i.id, i.done]));
  confere(
    'renda, essenciais e reserva feitos; dados não',
    feito.renda && feito.essenciais && feito.reserva && !feito.dados && !feito.classificar,
    JSON.stringify(feito),
  );

  await put(A, '/api/profile', { regime: 'clt' });
  confere('CLT: 13º e férias voltam', (await api(A, '/api/labor')).body.applies === true);

  r = await api(A, '/api/checklist/dismiss', { method: 'POST' });
  confere('dispensar a lista (POST sem corpo)', r.status === 200, `HTTP ${r.status}`);
  await parar(servidor);

  // --- Banco que já tem lançamento -----------------------------------------
  const usado = path.join(tmp, 'usado.db');
  servidor = await subir(3098, usado);
  const B = servidor.base;
  r = await api(B, '/api/import', {
    method: 'POST',
    body: JSON.stringify({ filename: 'extrato.ofx', content: OFX, accountId: null, creditCardBill: false }),
  });
  confere('importa um extrato OFX', r.status === 200 && r.body.inserted === 1, JSON.stringify(r.body));
  await api(B, '/api/labor', { method: 'PATCH', body: JSON.stringify({ grossSalary: 5000 }) });
  await parar(servidor);

  servidor = await subir(3098, usado);
  r = await api(B, '/api/profile');
  confere('banco com lançamento pula as boas-vindas', r.body.onboardingDone === true);
  confere('dados de trabalho viram CLT', r.body.regime === 'clt', String(r.body.regime));
  confere('sem lista de primeiros passos', (await api(B, '/api/checklist')).body.dismissed === true);

  await put(B, '/api/profile', { onboardingDone: false });
  await parar(servidor);
  servidor = await subir(3098, usado);
  confere('refazer as boas-vindas sobrevive a reabrir', (await api(B, '/api/profile')).body.onboardingDone === false);
} catch (e) {
  confere('execução do teste', false, e instanceof Error ? e.message : String(e));
} finally {
  if (servidor) await parar(servidor);
  await espera(300);
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`\n${passaram}/${total} passaram`);
process.exit(passaram === total ? 0 : 1);
