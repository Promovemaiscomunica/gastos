/**
 * A atualização automática de ponta a ponta — até antes de instalar.
 *
 * Gera uma "versão seguinte" do app (o mesmo pacote, com a versão +1) em
 * release-update/, serve essa pasta num servidor HTTP local e abre o app atual
 * (release/win-unpacked) apontado para ele pelo GASTOS_UPDATE_URL. Confere que
 * o app acha a versão nova, baixa, confere o hash e mostra o botão
 * "Atualizar". Não instala: instalar rodaria o instalador de verdade no seu
 * Windows.
 *
 * Pré-requisito: npm run desktop:testar. Com --sem-build, reaproveita o
 * release-update/ que já existir.
 */
import { execSync, spawn, spawnSync } from 'node:child_process';
import { copyFileSync, createReadStream, existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

const exe = path.resolve('release/win-unpacked/Gastos.exe');
if (!existsSync(exe)) throw new Error('não achei o app — rode antes: npm run desktop:testar');

const atual = JSON.parse(readFileSync('package.json', 'utf8')).version;
const [maior, menor, correcao] = atual.split('.').map(Number);
const proxima = `${maior}.${menor}.${correcao + 1}`;
const pasta = path.resolve('release-update');
const dados = path.join(os.tmpdir(), 'gastos-teste-atualizacao');
const cache = path.join(process.env.LOCALAPPDATA ?? os.tmpdir(), 'gastos-updater');
const porta = 9335;
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

let ok = 0;
let total = 0;
const confere = (nome, cond, detalhe = '') => {
  total += 1;
  if (cond) ok += 1;
  console.log(`${cond ? 'ok  ' : 'ERRO'} ${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

if (!process.argv.includes('--sem-build')) {
  rmSync(pasta, { recursive: true, force: true });
  execSync(
    `npx electron-builder --win nsis --publish never -c.extraMetadata.version=${proxima} -c.directories.output=release-update`,
    { stdio: 'inherit' },
  );
}
if (!existsSync(path.join(pasta, 'latest.yml'))) throw new Error('release-update/ sem latest.yml');

// O "GitHub" local: só entrega arquivos de release-update/.
const servidor = http.createServer((req, res) => {
  const nome = decodeURIComponent(new URL(req.url ?? '/', 'http://local').pathname.slice(1));
  const arquivo = path.join(pasta, nome);
  if (!arquivo.startsWith(pasta) || !existsSync(arquivo) || !statSync(arquivo).isFile()) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { 'Content-Length': statSync(arquivo).size });
  createReadStream(arquivo).pipe(res);
});
await new Promise((pronto) => servidor.listen(0, '127.0.0.1', pronto));
const feed = `http://127.0.0.1:${servidor.address().port}/`;

// O `--dir` não gera o app-update.yml que o app instalado tem — o instalador
// NSIS gera. O feed vem do GASTOS_UPDATE_URL; o arquivo só completa a
// configuração do atualizador.
const yml = path.resolve('release/win-unpacked/resources/app-update.yml');
if (!existsSync(yml)) copyFileSync(path.join(pasta, 'win-unpacked/resources/app-update.yml'), yml);

rmSync(dados, { recursive: true, force: true });
mkdirSync(dados, { recursive: true });
rmSync(cache, { recursive: true, force: true });
const app = spawn(exe, [`--user-data-dir=${dados}`, `--remote-debugging-port=${porta}`], {
  cwd: dados,
  stdio: 'ignore',
  env: { ...process.env, GASTOS_UPDATE_URL: feed },
});

try {
  let navegador = null;
  let pagina = null;
  for (let i = 0; i < 80 && !pagina; i += 1) {
    try {
      navegador ??= await chromium.connectOverCDP(`http://127.0.0.1:${porta}`);
      pagina = navegador.contexts().flatMap((c) => c.pages()).find((p) => p.url().startsWith('http://127.0.0.1')) ?? null;
    } catch {
      /* ainda abrindo */
    }
    if (!pagina) await esperar(500);
  }
  if (!pagina) throw new Error('o app não abriu em 40 s');
  await pagina.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});

  const estado = () => pagina.evaluate(async () => (await fetch('/api/app/update')).json());
  let e = await estado();
  confere('o app sabe a própria versão', e.desktop === true && e.current === atual, `${e.current}`);

  // Confere 10 s depois de abrir; o download de um arquivo local leva segundos.
  const vistos = new Set();
  for (let i = 0; i < 90 && e.status !== 'ready' && e.status !== 'error'; i += 1) {
    await esperar(2000);
    e = await estado();
    vistos.add(e.status);
  }
  confere('achou a versão nova', e.version === proxima, `${e.version ?? '—'} (${[...vistos].join(' → ')})`);
  confere('baixou e conferiu o hash', e.status === 'ready', e.error ?? e.status);

  // Banco novo abre nas boas-vindas, que ocupam a tela sem o topo: pula-as
  // para o botão ter onde aparecer.
  await pagina.evaluate(async () => {
    await fetch('/api/profile', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ onboardingDone: true }),
    });
  });
  await pagina.goto(new URL('/', pagina.url()).href, { waitUntil: 'networkidle' });
  const botao = pagina.getByRole('button', { name: `Atualizar para ${proxima}` });
  await botao.waitFor({ timeout: 10000 }).catch(() => {});
  confere('o botão "Atualizar" aparece no topo', await botao.isVisible());

  const baixado = existsSync(cache) ? spawnSync('cmd', ['/c', 'dir', '/s', '/b', cache], { encoding: 'utf8' }).stdout : '';
  confere('o instalador baixado está no cache do atualizador', /Gastos-Setup/i.test(baixado));

  await navegador.close().catch(() => {});
} catch (erro) {
  confere('execução do teste', false, erro instanceof Error ? erro.message : String(erro));
} finally {
  app.kill();
  await esperar(800);
  spawnSync('taskkill', ['/F', '/T', '/IM', 'Gastos.exe'], { stdio: 'ignore' });
  servidor.close();
  await esperar(500);
  rmSync(dados, { recursive: true, force: true });
  rmSync(cache, { recursive: true, force: true });
}

console.log(`\n${ok}/${total} passaram`);
process.exit(ok === total ? 0 : 1);
