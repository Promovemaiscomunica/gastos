/**
 * O X da janela e o abrir com o Windows, no app empacotado de verdade.
 *
 * Roda o Gastos.exe de release/win-unpacked numa pasta de dados temporária e
 * confere: as opções chegam à tela, "abrir com o Windows" grava e apaga a
 * entrada no registro, o X esconde na bandeja sem fechar, abrir o app de novo
 * traz a janela de volta, o X fecha de verdade quando a opção manda, e aberto
 * pelo login o app nasce escondido.
 *
 * A pergunta do X ("Minimizar ou fechar?") é um diálogo nativo: esta parte fica
 * para olhar na mão.
 *
 * Só mata os processos que ele mesmo abriu — nunca um Gastos seu aberto.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';

const exe = resolve('release/win-unpacked/Gastos.exe');
const dados = join(tmpdir(), 'gastos-teste-janela');
const porta = 9335;
const RUN = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

if (!existsSync(exe)) throw new Error(`não achei ${exe} — rode npm run desktop:testar`);
rmSync(dados, { recursive: true, force: true });
mkdirSync(dados, { recursive: true });

let ok = 0;
let total = 0;
const confere = (nome, cond, detalhe = '') => {
  total += 1;
  if (cond) ok += 1;
  console.log(`${cond ? 'ok  ' : 'ERRO'} ${nome}${detalhe ? ` — ${detalhe}` : ''}`);
};

/** As linhas do Run do usuário que abrem algum Gastos.exe. */
const entradasNoRun = () =>
  spawnSync('reg', ['query', RUN], { encoding: 'latin1' })
    .stdout.split(/\r?\n/)
    .filter((l) => /gastos\.exe/i.test(l))
    .map((l) => l.trim());

/** @type {Set<import('node:child_process').ChildProcess>} */
const abertos = new Set();

function abrir(...extras) {
  const filho = spawn(exe, [`--user-data-dir=${dados}`, ...extras], { cwd: dados, stdio: 'ignore' });
  abertos.add(filho);
  filho.on('exit', () => abertos.delete(filho));
  return filho;
}

const saiu = (filho, ms) =>
  new Promise((ok) => {
    if (filho.exitCode !== null) return ok(true);
    const t = setTimeout(() => ok(false), ms);
    filho.once('exit', () => {
      clearTimeout(t);
      ok(true);
    });
  });

async function conectar() {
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

const api = (p, metodo = 'GET', corpo) =>
  p.evaluate(
    async ([url, method, body]) => {
      const r = await fetch(url, {
        method,
        headers: body ? { 'content-type': 'application/json' } : {},
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: r.status, json: await r.json().catch(() => null) };
    },
    ['/api/app/settings', metodo, corpo],
  );
const powershell = (script) =>
  spawnSync('powershell', ['-NoProfile', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')]).status;

/**
 * A janela aparece na tela? Pergunta ao Windows, e não à página: o
 * `document.visibilityState` continua "visible" com a janela escondida. O
 * MainWindowHandle só enxerga janela visível — escondida, ele volta 0.
 */
const janelaVisivel = (filho) => powershell(`if ((Get-Process -Id ${filho.pid}).MainWindowHandle -eq 0) { exit 1 }`) === 0;

/**
 * O clique no X, do jeito que o Windows entrega: um WM_CLOSE para a janela. O
 * `window.close()` da página não serve — ele fecha direto, sem passar pela
 * escolha do X.
 */
function clicarNoX(filho) {
  const status = powershell(`
    Add-Type -Name W -Namespace U -MemberDefinition '[DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);'
    $h = (Get-Process -Id ${filho.pid}).MainWindowHandle
    if ($h -eq 0) { exit 2 }
    [void][U.W]::PostMessage($h, 0x10, [IntPtr]::Zero, [IntPtr]::Zero)
  `);
  if (status !== 0) throw new Error(`não achei a janela do processo ${filho.pid} para clicar no X`);
}
const prefsNoDisco = () => JSON.parse(readFileSync(join(dados, 'preferencias.json'), 'utf8'));

const antes = entradasNoRun();

try {
  const depuracao = `--remote-debugging-port=${porta}`;
  let app = abrir(depuracao);
  let { nav, p } = await conectar();

  const inicio = await api(p);
  confere(
    'padrões: pergunta no X, sem abrir com o Windows, login já escondido',
    inicio.json?.desktop === true && inicio.json.onClose === 'ask' && inicio.json.openAtLogin === false &&
      inicio.json.startMinimized === true,
    JSON.stringify(inicio.json),
  );

  // --- Abrir com o Windows. Se já houver um Gastos no Run (o instalado, de
  // alguém que ligou a opção), o teste não mexe: é a mesma entrada.
  if (antes.length) {
    console.log(`pulei o registro: já existe uma entrada do Gastos no Run — ${antes.join(' | ')}`);
  } else {
    const liga = await api(p, 'PUT', { openAtLogin: true });
    const entrada = entradasNoRun();
    confere('ligar grava no Run do usuário', liga.json?.openAtLogin === true && entrada.length === 1, entrada[0] ?? 'nada');
    confere(
      'a entrada abre este exe com a marca do login',
      entrada[0]?.toLowerCase().includes(exe.toLowerCase()) && entrada[0].includes('--ao-ligar'),
    );
    const desliga = await api(p, 'PUT', { openAtLogin: false });
    confere('desligar apaga a entrada', desliga.json?.openAtLogin === false && entradasNoRun().length === 0);
  }

  const invalida = await api(p, 'PUT', { onClose: 'explodir' });
  confere('opção inválida é recusada', invalida.status === 400, `HTTP ${invalida.status}`);

  // --- X com "minimizar na bandeja": a janela some, o app continua.
  const bandeja = await api(p, 'PUT', { onClose: 'tray' });
  confere('grava a escolha do X', bandeja.json?.onClose === 'tray' && prefsNoDisco().onClose === 'tray');
  confere('janela começa visível', janelaVisivel(app));
  clicarNoX(app);
  await esperar(1500);
  confere('X na bandeja não fecha o app', app.exitCode === null);
  confere('X na bandeja esconde a janela', !janelaVisivel(app));
  const escondido = await p.evaluate(async () => (await fetch('/api/status')).status);
  confere('escondido, a API continua de pé', escondido === 200, `HTTP ${escondido}`);
  confere('o aviso da bandeja aparece uma vez só', prefsNoDisco().trayHintShown === true);

  // Abrir o Gastos de novo (atalho, menu Iniciar) traz a janela escondida.
  const segundo = abrir();
  confere('a segunda cópia sai sozinha', await saiu(segundo, 10000));
  await esperar(1000);
  confere('abrir de novo mostra a janela', janelaVisivel(app));

  // --- X com "fechar o app": fecha mesmo.
  await api(p, 'PUT', { onClose: 'quit' });
  clicarNoX(app);
  confere('X com "fechar" encerra o app', await saiu(app, 15000));
  await nav.close().catch(() => {});

  // --- Aberto pelo Windows no login: nasce escondido na bandeja...
  app = abrir(depuracao, '--ao-ligar');
  ({ nav, p } = await conectar());
  await esperar(1500);
  confere('pelo login, abre escondido', !janelaVisivel(app));
  await nav.close().catch(() => {});
  spawnSync('taskkill', ['/F', '/T', '/PID', String(app.pid)], { stdio: 'ignore' });
  await saiu(app, 10000);

  // ...a não ser que a opção esteja desligada. Aberto por você, sempre aparece.
  writeFileSync(join(dados, 'preferencias.json'), JSON.stringify({ ...prefsNoDisco(), startMinimized: false }));
  app = abrir(depuracao, '--ao-ligar');
  ({ nav, p } = await conectar());
  await esperar(1500);
  confere('pelo login sem "minimizado", abre visível', janelaVisivel(app));
  await nav.close().catch(() => {});
} catch (e) {
  confere('execução do teste', false, e instanceof Error ? e.message : String(e));
} finally {
  for (const filho of abertos) spawnSync('taskkill', ['/F', '/T', '/PID', String(filho.pid)], { stdio: 'ignore' });
  await esperar(800);
  // Nunca deixar uma entrada do exe de teste para trás.
  if (!antes.length) {
    for (const linha of entradasNoRun()) {
      const nome = linha.split(/\s{2,}|\t/)[0];
      if (nome) spawnSync('reg', ['delete', RUN, '/v', nome, '/f'], { stdio: 'ignore' });
    }
  }
  rmSync(dados, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
}

console.log(`\n${ok}/${total} passaram`);
process.exit(ok === total ? 0 : 1);
