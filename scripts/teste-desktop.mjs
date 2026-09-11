/**
 * Abre o app empacotado de verdade e confere por dentro.
 *
 * Roda o Gastos.exe de release/win-unpacked com uma pasta de dados temporária
 * (para não tocar no %APPDATA%\Gastos de ninguém), conecta pelo protocolo de
 * depuração do Chromium e verifica: a janela carrega a tela, a API responde
 * pela janela, a API RECUSA quem chega sem o token da sessão, e o banco é
 * criado na pasta de dados — não na pasta do projeto.
 *
 * Depois faz o primeiro uso de um amigo: as boas-vindas inteiras como PJ, até
 * o Painel, com uma captura de cada tela em %TEMP%\gastos-boas-vindas.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';

const exe = resolve('release/win-unpacked/Gastos.exe');
const dados = join(tmpdir(), 'gastos-teste-desktop');
const porta = 9333;
const tela = process.argv[2] ?? join(tmpdir(), 'gastos-desktop.png');
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

if (!existsSync(exe)) throw new Error(`não achei ${exe} — rode npm run desktop:testar`);
rmSync(dados, { recursive: true, force: true });
mkdirSync(dados, { recursive: true });

// cwd numa pasta vazia: prova que nenhum .env do projeto é lido por acaso.
const app = spawn(exe, [`--user-data-dir=${dados}`, `--remote-debugging-port=${porta}`], {
  cwd: dados,
  stdio: 'ignore',
});

let ok = 0;
let total = 0;
const confere = (nome, cond, detalhe = '') => {
  total += 1;
  if (cond) ok += 1;
  console.log(`${cond ? 'ok  ' : 'ERRO'} ${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

try {
  let navegador = null;
  for (let i = 0; i < 60 && !navegador; i += 1) {
    try {
      navegador = await chromium.connectOverCDP(`http://127.0.0.1:${porta}`);
    } catch {
      await esperar(500);
    }
  }
  if (!navegador) throw new Error('o app não abriu a porta de depuração em 30 s');

  let pagina = null;
  for (let i = 0; i < 60 && !pagina; i += 1) {
    pagina = navegador.contexts().flatMap((c) => c.pages()).find((p) => p.url().startsWith('http://127.0.0.1')) ?? null;
    if (!pagina) await esperar(500);
  }
  if (!pagina) throw new Error('a janela não carregou o app em 30 s');

  await pagina.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
  await esperar(1500);
  const origem = new URL(pagina.url()).origin;

  confere('janela carregou o app', pagina.url().startsWith('http://127.0.0.1'), pagina.url());
  // Banco novo abre nas boas-vindas: o título é "Boas-vindas · Gastos".
  confere('título da janela', /Gastos$/.test(await pagina.title()), await pagina.title());
  const texto = await pagina.evaluate(() => document.body.innerText);
  confere('a tela renderizou', texto.length > 200 && !/Acesso negado/.test(texto), `${texto.length} caracteres`);

  const pelaJanela = await pagina.evaluate(async () => (await fetch('/api/status')).status);
  confere('API responde pela janela (token injetado)', pelaJanela === 200, `HTTP ${pelaJanela}`);

  const semToken = await fetch(`${origem}/api/status`).then((r) => r.status).catch(() => -1);
  confere('API recusa quem chega sem o token', semToken === 401, `HTTP ${semToken}`);

  const front = await pagina.evaluate(async () => (await fetch('/lancamentos')).status);
  confere('link direto para uma tela funciona', front === 200, `HTTP ${front}`);

  // O token vale para tudo, não só para /api: nem a tela sai sem ele, e grafar
  // /api de outro jeito (/%61pi, que o roteador decodifica) não fura.
  const telaSemToken = await fetch(`${origem}/lancamentos`).then((r) => r.status).catch(() => -1);
  confere('tela sem o token também é recusada', telaSemToken === 401, `HTTP ${telaSemToken}`);
  const codificada = await fetch(`${origem}/%61pi/status`).then((r) => r.status).catch(() => -1);
  confere('/%61pi/status não fura o token', codificada === 401, `HTTP ${codificada}`);

  confere('banco criado na pasta de dados', existsSync(join(dados, 'gastos.db')), join(dados, 'gastos.db'));

  const categorias = await pagina.evaluate(async () => (await (await fetch('/api/categories')).json()).map((c) => c.name));
  confere('banco novo não traz categoria pessoal', !categorias.includes('Neto'), categorias.join(', '));

  // --- Boas-vindas: o caminho de um PJ, do começo ao Painel. Sem a tela de
  // 13º e férias, e com cada resposta gravada onde o resto do app lê.
  const capturas = join(tmpdir(), 'gastos-boas-vindas');
  rmSync(capturas, { recursive: true, force: true });
  mkdirSync(capturas, { recursive: true });
  let n = 0;
  const foto = (nome) =>
    pagina.screenshot({ path: join(capturas, `${String(++n).padStart(2, '0')}-${nome}.png`), fullPage: true });
  const aparece = (texto) => pagina.getByText(texto).first().waitFor({ timeout: 10000 });
  const botao = (nome) => pagina.getByRole('button', { name: nome, exact: true });
  const caminho = () => new URL(pagina.url()).pathname;

  confere('banco novo abre nas boas-vindas', caminho() === '/boas-vindas', caminho());
  await aparece('Boas-vindas ao Gastos');
  await foto('inicio');
  await pagina.getByPlaceholder('Seu nome ou apelido').fill('Ana Teste');
  await botao('Começar').click();

  await aparece('Como o dinheiro entra');
  await pagina.getByRole('radio', { name: /^PJ/ }).click();
  await pagina.getByPlaceholder('5', { exact: true }).fill('5 e 20');
  await pagina.getByPlaceholder('R$ 0,00').fill('6.500');
  await foto('renda');
  await botao('Continuar').click();

  await aparece('O que não dá para cortar');
  confere('PJ pula a tela de 13º e férias', true);
  await botao('Pet').click();
  await foto('essenciais');
  await botao('Continuar').click();

  await aparece('De onde vêm os lançamentos');
  await pagina.getByRole('radio', { name: /^Automático, pelo Pluggy/ }).click();
  await aparece('Client ID');
  await foto('dados-pluggy');
  await pagina.getByRole('radio', { name: /^Importar o extrato/ }).click();
  await foto('dados-extrato');
  await botao('Continuar').click();

  await aparece('Sua reserva de emergência');
  const doze = await pagina.getByRole('radio', { name: /^12 meses/ }).getAttribute('aria-checked');
  confere('PJ: reserva sugerida de 12 meses', doze === 'true');
  await pagina.getByPlaceholder('R$ 0,00').fill('2.000');
  await foto('reserva');
  await botao('Criar a reserva').click();

  await aparece('Tudo pronto, Ana');
  await foto('pronto');
  await botao('Abrir o Painel').click();
  await pagina.waitForURL((u) => new URL(u).pathname === '/', { timeout: 10000 });
  await aparece('Primeiros passos');
  await esperar(1200);

  const painel = await pagina.evaluate(() => document.body.innerText);
  // innerText devolve o texto como aparece, e títulos de seção são caixa-alta:
  // sem o /i, o "sem Férias e 13º" passaria mesmo com o bloco na tela.
  confere('Painel mostra os primeiros passos', /Primeiros passos/iu.test(painel));
  confere('Painel de PJ sem "Férias e 13º"', !/Férias e 13º/iu.test(painel));
  const inicial = (await pagina.getByRole('button', { name: 'Seu perfil' }).innerText()).trim();
  confere('avatar com a inicial do nome', inicial === 'A', inicial);

  const perfil = await pagina.evaluate(async () => (await fetch('/api/profile')).json());
  confere(
    'respostas gravadas no perfil',
    perfil.name === 'Ana Teste' && perfil.regime === 'pj' && JSON.stringify(perfil.payDays) === '[5,20]' &&
      perfil.onboardingDone && perfil.hasReserve,
    JSON.stringify(perfil),
  );
  const orcamento = await pagina.evaluate(
    async (ano) => (await fetch(`/api/budgets?year=${ano}`)).json(),
    new Date().getFullYear(),
  );
  confere('renda virou orçamento', orcamento.some((b) => b.type === 'income' && b.amount === 6500), `${orcamento.length} linhas`);
  const trabalho = await pagina.evaluate(async () => (await fetch('/api/labor')).json());
  confere('PJ: módulo de 13º e férias calado', trabalho.applies === false && trabalho.events.length === 0);

  await pagina.screenshot({ path: tela });
  console.log(`\ncaptura: ${tela}`);

  await pagina.getByRole('button', { name: 'Ajuda e guias' }).click();
  await aparece('Conectar o banco pelo Pluggy');
  confere('botão de ajuda abre /ajuda', caminho() === '/ajuda', caminho());
  await foto('ajuda');

  // As boas-vindas foram trocadas, não empilhadas: do Painel, o Voltar não
  // volta para elas.
  await pagina.goBack();
  await esperar(600);
  confere('Voltar da Ajuda leva ao Painel', caminho() === '/', caminho());
  await pagina.goBack().catch(() => null);
  await esperar(600);
  confere('boas-vindas fora do histórico', caminho() !== '/boas-vindas', pagina.url());
  console.log(`boas-vindas: ${capturas}`);
  await navegador.close().catch(() => {});
} catch (e) {
  confere('execução do teste', false, e instanceof Error ? e.message : String(e));
} finally {
  app.kill();
  await esperar(800);
  spawn('taskkill', ['/F', '/T', '/IM', 'Gastos.exe'], { stdio: 'ignore' });
}

console.log(`\n${ok}/${total} passaram`);
process.exit(ok === total ? 0 : 1);
