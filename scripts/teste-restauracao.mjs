/**
 * O caminho dos seus dados até o app instalado, de ponta a ponta.
 *
 * Tira um backup do servidor local (o banco de verdade), abre o app empacotado
 * numa pasta de dados temporária — banco novo, vazio —, restaura o backup por
 * dentro da janela e confere: o app reinicia sozinho, volta com os
 * lançamentos, e o banco vazio de antes fica guardado como cópia.
 *
 * A pasta temporária é apagada no fim: o backup tem dados reais.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';

const exe = resolve('release/win-unpacked/Gastos.exe');
const dados = join(tmpdir(), 'gastos-teste-restauracao');
const porta = 9334;
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

let ok = 0;
let total = 0;
const confere = (nome, cond, detalhe = '') => {
  total += 1;
  if (cond) ok += 1;
  console.log(`${cond ? 'ok  ' : 'ERRO'} ${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

async function paginaDoApp() {
  for (let i = 0; i < 80; i += 1) {
    try {
      const nav = await chromium.connectOverCDP(`http://127.0.0.1:${porta}`);
      const p = nav.contexts().flatMap((c) => c.pages()).find((x) => x.url().startsWith('http://127.0.0.1'));
      if (p) {
        await p.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
        return { nav, p };
      }
      await nav.close().catch(() => {});
    } catch {
      /* ainda subindo */
    }
    await esperar(500);
  }
  throw new Error('o app não abriu em 40 s');
}

const matar = () => spawnSync('taskkill', ['/F', '/T', '/IM', 'Gastos.exe'], { stdio: 'ignore' });

rmSync(dados, { recursive: true, force: true });
mkdirSync(dados, { recursive: true });

try {
  const resp = await fetch('http://127.0.0.1:3001/api/backup');
  const backup = Buffer.from(await resp.arrayBuffer());
  confere('backup do servidor local', resp.ok && backup.subarray(0, 15).toString() === 'SQLite format 3', `${(backup.length / 1024).toFixed(0)} KB`);

  spawn(exe, [`--user-data-dir=${dados}`, `--remote-debugging-port=${porta}`], { cwd: dados, stdio: 'ignore', detached: true }).unref();
  let { nav, p } = await paginaDoApp();

  const antes = await p.evaluate(async () => (await (await fetch('/api/transactions?limit=1')).json()).total);
  confere('app novo começa vazio', antes === 0, `${antes} lançamentos`);
  await esperar(800);
  confere('app novo abre nas boas-vindas', new URL(p.url()).pathname === '/boas-vindas', p.url());

  const lixo = await p.evaluate(async () => (await fetch('/api/backup/restore', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: btoa('nao sou um banco'.repeat(20)) }) })).status);
  confere('arquivo que não é banco é recusado', lixo === 400, `HTTP ${lixo}`);

  const r = await p.evaluate(async (conteudo) => {
    const res = await fetch('/api/backup/restore', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: conteudo }) });
    return { status: res.status, body: await res.json() };
  }, backup.toString('base64'));
  confere('restauração aceita, com reinício automático', r.status === 200 && r.body.restart === 'auto', JSON.stringify(r.body));

  await nav.close().catch(() => {});
  await esperar(2500);
  ({ nav, p } = await paginaDoApp());

  const depois = await p.evaluate(async () => (await (await fetch('/api/transactions?limit=1')).json()).total);
  confere('depois de reiniciar, os lançamentos estão lá', depois > 100, `${depois} lançamentos`);

  // Quem restaura um backup já usa o app: nada de boas-vindas nem de lista de
  // primeiros passos, e o regime vem dos dados de trabalho que o backup trouxe.
  await esperar(800);
  const perfil = await p.evaluate(async () => (await fetch('/api/profile')).json());
  confere(
    'backup restaurado pula as boas-vindas',
    perfil.onboardingDone === true && new URL(p.url()).pathname !== '/boas-vindas',
    `${new URL(p.url()).pathname}, regime ${perfil.regime}`,
  );

  const copia = readdirSync(dados).filter((f) => f.startsWith('gastos.db.bak-restauracao-'));
  confere('o banco anterior ficou guardado como cópia', copia.length > 0, copia.join(', '));
  confere('sem .restore pendente sobrando', !existsSync(join(dados, 'gastos.db.restore')));

  await nav.close().catch(() => {});
} catch (e) {
  confere('execução do teste', false, e instanceof Error ? e.message : String(e));
} finally {
  matar();
  await esperar(1000);
  rmSync(dados, { recursive: true, force: true });
}

console.log(`\n${ok}/${total} passaram`);
process.exit(ok === total ? 0 : 1);
