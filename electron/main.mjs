/**
 * O processo principal do app instalado.
 *
 * Ele faz três coisas, nesta ordem:
 *
 *   1. Sobe o servidor de sempre (o mesmo Fastify do `npm run dev`) dentro
 *      deste processo, em 127.0.0.1 numa porta livre. O front continua
 *      falando HTTP com `/api` — nenhuma tela precisa saber que virou desktop.
 *   2. Gera um token aleatório para a sessão e o injeta em toda requisição da
 *      janela. Sem ele a API responde 401: outro programa no PC que descubra a
 *      porta não lê os seus dados.
 *   3. Abre a janela.
 *   4. Confere se há versão nova nos Releases do GitHub e a baixa em segundo
 *      plano (ver `atualizacoes`).
 *
 * O X da janela pode esconder o app na bandeja em vez de fechá-lo, e o app pode
 * abrir com o Windows (ver `preferencias` e `prepararFechamento`).
 *
 * O banco mora em %APPDATA%\Gastos\gastos.db. O `.env` do projeto nunca é
 * lido aqui: o servidor só procura um `gastos.env` opcional na mesma pasta do
 * banco, e cada pessoa digita a própria credencial do Pluggy no app.
 */
import { app, BrowserWindow, dialog, Menu, nativeImage, safeStorage, screen, session, shell, Tray } from 'electron';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import updater from 'electron-updater';

const here = dirname(fileURLToPath(import.meta.url));

// Uma instância só: duas subiriam dois servidores sobre o mesmo banco. A
// segunda sai na hora — `app.quit()` aqui não impede o `iniciar` de rodar — e
// a primeira mostra a janela (ver `second-instance`).
const primeira = app.requestSingleInstanceLock();
if (!primeira) app.exit(0);

/** @type {BrowserWindow | null} */
let janela = null;
/** @type {Tray | null} */
let bandeja = null;
// Vira true quando o app vai mesmo fechar: aí o X não pergunta nem esconde.
let saindo = false;

// Abrir o Gastos de novo com ele escondido na bandeja traz a janela de volta.
app.on('second-instance', () => mostrarJanela());

app.on('before-quit', () => {
  saindo = true;
});

app.on('window-all-closed', () => app.quit());

function mostrarJanela() {
  if (!janela) return;
  if (janela.isMinimized()) janela.restore();
  janela.show();
  janela.focus();
}

function sair() {
  saindo = true;
  app.quit();
}

// O Windows abre o app com esta marca no login: é como ele sabe que não foi você.
const MARCA_LOGIN = '--ao-ligar';

/**
 * Preferências da janela, que valem para este computador e não para os dados:
 * ficam num arquivo ao lado do banco, e não dentro dele — restaurar um backup
 * não muda o que o X faz. Abrir com o Windows não mora aqui: quem sabe é o
 * registro do Windows, e é lá que se pergunta.
 */
function preferencias(dados) {
  const arquivo = join(dados, 'preferencias.json');
  /** @type {{ onClose: 'ask' | 'tray' | 'quit', startMinimized: boolean, trayHintShown: boolean }} */
  let atual = { onClose: 'ask', startMinimized: true, trayHintShown: false };
  try {
    atual = { ...atual, ...JSON.parse(readFileSync(arquivo, 'utf8')) };
  } catch {
    // Primeira vez, ou arquivo estragado: valem os padrões.
  }
  const loginItem = { args: [MARCA_LOGIN] };

  const gravar = (mudanca) => {
    atual = { ...atual, ...mudanca };
    writeFileSync(arquivo, JSON.stringify(atual, null, 2));
  };
  /** O que a tela de Contas mostra e muda (/api/app/settings). */
  const paraTela = () => ({
    openAtLogin: app.getLoginItemSettings(loginItem).openAtLogin,
    startMinimized: atual.startMinimized,
    onClose: atual.onClose,
  });

  return {
    get valores() {
      return atual;
    },
    gravar,
    paraTela,
    daTela({ openAtLogin, startMinimized, onClose }) {
      if (typeof openAtLogin === 'boolean') app.setLoginItemSettings({ ...loginItem, openAtLogin });
      const mudanca = {};
      if (typeof startMinimized === 'boolean') mudanca.startMinimized = startMinimized;
      if (['ask', 'tray', 'quit'].includes(onClose)) mudanca.onClose = onClose;
      if (Object.keys(mudanca).length) gravar(mudanca);
      return paraTela();
    },
  };
}

/**
 * O ícone perto do relógio. O Windows desenha o ícone da bandeja pequeno (16 px
 * em 100% de escala), e reduzir o PNG de 512 px aqui fica bem mais nítido do
 * que deixar ele encolher sozinho.
 */
function criarBandeja() {
  if (bandeja) return bandeja;
  const lado = Math.round(16 * screen.getPrimaryDisplay().scaleFactor);
  const icone = nativeImage.createFromPath(join(here, 'icone.png')).resize({ width: lado, height: lado, quality: 'best' });
  bandeja = new Tray(icone);
  bandeja.setToolTip('Gastos');
  bandeja.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Abrir o Gastos', click: mostrarJanela },
      { type: 'separator' },
      { label: 'Sair', click: sair },
    ]),
  );
  bandeja.on('click', mostrarJanela);
  return bandeja;
}

function esconderNaBandeja(prefs) {
  criarBandeja();
  janela?.hide();
  // Na primeira vez o app some da barra de tarefas: vale dizer onde ele foi parar.
  if (!prefs.valores.trayHintShown) {
    bandeja?.displayBalloon({
      iconType: 'info',
      title: 'O Gastos continua aberto',
      content: 'Ele fica aqui, perto do relógio. Clique no ícone para voltar, ou com o botão direito para sair.',
    });
    prefs.gravar({ trayHintShown: true });
  }
}

/**
 * O X da janela principal: fecha, esconde na bandeja ou pergunta, conforme a
 * preferência. Fechar pelo menu da bandeja, pela atualização ou pelo desligar
 * do Windows passa direto — `saindo` já vem true.
 */
function prepararFechamento(prefs) {
  let perguntando = false;
  const fimDeSessao = () => {
    saindo = true;
  };
  janela?.on('query-session-end', fimDeSessao);
  janela?.on('session-end', fimDeSessao);

  janela?.on('close', async (evento) => {
    if (saindo) return;
    evento.preventDefault();
    const { onClose } = prefs.valores;
    if (onClose === 'quit') return sair();
    if (onClose === 'tray') return esconderNaBandeja(prefs);
    if (perguntando || !janela) return;

    perguntando = true;
    try {
      const { response, checkboxChecked } = await dialog.showMessageBox(janela, {
        type: 'question',
        title: 'Fechar o Gastos',
        message: 'Quer fechar o Gastos ou deixar ele minimizado na bandeja?',
        detail: 'Na bandeja ele continua aberto, com o ícone perto do relógio. Dá para mudar isto depois em Contas → Aplicativo.',
        buttons: ['Minimizar na bandeja', 'Fechar', 'Cancelar'],
        defaultId: 0,
        cancelId: 2,
        checkboxLabel: 'Não perguntar de novo',
        noLink: true,
      });
      if (response === 2) return;
      if (checkboxChecked) prefs.gravar({ onClose: response === 0 ? 'tray' : 'quit' });
      if (response === 0) esconderNaBandeja(prefs);
      else sair();
    } finally {
      perguntando = false;
    }
  });
}

/** Uma porta livre em 127.0.0.1, escolhida pelo sistema. */
function portaLivre() {
  return new Promise((ok, falha) => {
    const s = createServer();
    s.unref();
    s.on('error', falha);
    s.listen(0, '127.0.0.1', () => {
      const endereco = s.address();
      const porta = typeof endereco === 'object' && endereco ? endereco.port : 0;
      s.close(() => ok(porta));
    });
  });
}

/**
 * Links para fora abrem no navegador, não dentro do app — com uma exceção: o
 * widget de conexão do Pluggy abre janelas próprias (login no banco, Open
 * Finance) e espera receber a resposta de volta nelas. Mandar essas para o
 * navegador quebraria a conexão no meio.
 */
function ehDoFluxoPluggy(url, referrer) {
  const host = (u) => {
    try {
      return new URL(u).hostname;
    } catch {
      return '';
    }
  };
  const doPluggy = (h) => h === 'pluggy.ai' || h.endsWith('.pluggy.ai');
  // O dashboard e o Meu Pluggy são sites para você usar logado no seu navegador.
  const sitesPessoais = new Set(['dashboard.pluggy.ai', 'meu.pluggy.ai', 'pluggy.ai', 'www.pluggy.ai', 'docs.pluggy.ai']);
  const h = host(url);
  if (doPluggy(h) && !sitesPessoais.has(h)) return true;
  return doPluggy(host(referrer)) && !sitesPessoais.has(host(referrer));
}

/**
 * Uma cópia do banco antes de uma versão nova abri-lo — e rodar as migrações
 * dela. Numa atualização automática, uma migração com defeito chega a todo
 * mundo de uma vez; com a cópia, dá para voltar. Ficam as cinco mais recentes,
 * em %APPDATA%\Gastos\backups.
 */
function backupDeVersao(dados) {
  const banco = join(dados, 'gastos.db');
  const marca = join(dados, 'versao.txt');
  const atual = app.getVersion();
  const anterior = existsSync(marca) ? readFileSync(marca, 'utf8').trim() : null;
  if (anterior === atual) return;

  if (existsSync(banco)) {
    const pasta = join(dados, 'backups');
    mkdirSync(pasta, { recursive: true });
    const nome = `gastos-antes-da-${atual}-${Date.now()}.db`;
    // O servidor ainda não subiu: banco fechado, e o arquivo com o WAL ao lado
    // formam uma cópia consistente.
    for (const ext of ['', '-wal', '-shm']) {
      if (existsSync(banco + ext)) copyFileSync(banco + ext, join(pasta, nome + ext));
    }
    const copias = readdirSync(pasta)
      .filter((f) => /^gastos-antes-da-.*\.db$/.test(f))
      .sort((a, b) => statSync(join(pasta, a)).mtimeMs - statSync(join(pasta, b)).mtimeMs);
    for (const velha of copias.slice(0, -5)) {
      for (const ext of ['', '-wal', '-shm']) rmSync(join(pasta, velha + ext), { force: true });
    }
  }
  writeFileSync(marca, atual);
}

/**
 * Atualização automática. Confere os Releases dez segundos depois de abrir e a
 * cada seis horas; baixa em segundo plano e confere o hash; a tela avisa, e a
 * versão nova instala quando você fechar o app — ou na hora, se você pedir.
 * Sem internet falha em silêncio: não há o que avisar.
 */
function atualizacoes(estado) {
  const { autoUpdater } = updater;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.logger = null;
  // Gancho de teste: um servidor local com um latest.yml no lugar do GitHub.
  if (process.env.GASTOS_UPDATE_URL) {
    autoUpdater.setFeedURL({ provider: 'generic', url: process.env.GASTOS_UPDATE_URL });
  }

  autoUpdater.on('update-available', (info) => {
    Object.assign(estado, { status: 'downloading', version: info.version, progress: 0, error: null });
  });
  autoUpdater.on('download-progress', (p) => {
    estado.progress = Math.round(p.percent);
  });
  autoUpdater.on('update-downloaded', (info) => {
    Object.assign(estado, { status: 'ready', version: info.version, progress: 100, error: null });
  });
  autoUpdater.on('update-not-available', () => {
    if (estado.status !== 'ready') estado.status = 'current';
  });
  autoUpdater.on('error', (erro) => {
    if (estado.status !== 'ready') Object.assign(estado, { status: 'error', error: erro?.message ?? String(erro) });
  });

  const conferir = () => autoUpdater.checkForUpdates().catch(() => {});
  setTimeout(conferir, 10_000);
  setInterval(conferir, 6 * 60 * 60 * 1000);
}

async function iniciar() {
  app.setAppUserModelId('com.gastos.app');

  const porta = await portaLivre();
  const token = randomBytes(24).toString('hex');
  const dados = app.getPath('userData');

  // O servidor lê a configuração do ambiente na hora do import — por isso tudo
  // é definido antes de importá-lo.
  process.env.NODE_ENV = 'production';
  process.env.PORT = String(porta);
  process.env.DB_PATH = join(dados, 'gastos.db');
  process.env.GASTOS_DIST = join(here, 'web');
  process.env.GASTOS_TOKEN = token;
  process.env.DOTENV_CONFIG_PATH = join(dados, 'gastos.env');

  // O cofre do Windows (DPAPI) para o segredo do Pluggy. Sem ele disponível, o
  // servidor guarda em texto — o mesmo nível de um .env.
  globalThis.__gastosSecretBox = safeStorage.isEncryptionAvailable()
    ? {
        encrypt: (texto) => safeStorage.encryptString(texto).toString('base64'),
        decrypt: (cifrado) => safeStorage.decryptString(Buffer.from(cifrado, 'base64')),
      }
    : undefined;

  // Restaurar um backup troca o arquivo do banco, e isso só é seguro com o
  // servidor desligado: o app reinicia e a troca acontece na abertura.
  // O servidor lê daqui a versão e o estado da atualização (/api/app/update).
  const atualizacao = { status: 'idle', version: null, progress: 0, error: null };
  const prefs = preferencias(dados);
  globalThis.__gastosDesktop = {
    version: app.getVersion(),
    update: atualizacao,
    settings: { get: prefs.paraTela, set: prefs.daTela },
    installUpdate: () => updater.autoUpdater.quitAndInstall(true, true),
    relaunch: () => {
      app.relaunch();
      app.exit(0);
    },
  };

  backupDeVersao(dados);
  await import(pathToFileURL(join(here, 'server.mjs')).href);

  const origem = `http://127.0.0.1:${porta}`;
  session.defaultSession.webRequest.onBeforeSendHeaders({ urls: [`${origem}/*`] }, (detalhes, pronto) => {
    detalhes.requestHeaders['X-Gastos-Token'] = token;
    pronto({ requestHeaders: detalhes.requestHeaders });
  });

  janela = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    title: 'Gastos',
    backgroundColor: '#0a0e14',
    autoHideMenuBar: true,
    show: false,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  // Aberto pelo Windows no login, o app pode nascer só com o ícone na bandeja.
  const escondido = process.argv.includes(MARCA_LOGIN) && prefs.valores.startMinimized;
  janela.once('ready-to-show', () => (escondido ? criarBandeja() : janela?.show()));
  prepararFechamento(prefs);

  janela.webContents.setWindowOpenHandler(({ url, referrer }) => {
    // Link do próprio app em janela nova (a Ajuda aberta ao lado das boas-vindas):
    // mesma cara da principal, e não uma janela crua com barra de menu.
    if (url.startsWith(origem)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 1100,
          height: 820,
          backgroundColor: '#0a0e14',
          autoHideMenuBar: true,
          webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
        },
      };
    }
    if (ehDoFluxoPluggy(url, referrer?.url ?? '')) return { action: 'allow' };
    shell.openExternal(url);
    return { action: 'deny' };
  });
  janela.webContents.on('will-navigate', (evento, url) => {
    if (url.startsWith(origem)) return;
    evento.preventDefault();
    shell.openExternal(url);
  });

  await janela.loadURL(origem);

  if (app.isPackaged) atualizacoes(atualizacao);
}

if (primeira) {
  app
    .whenReady()
    .then(iniciar)
    .catch((erro) => {
      dialog.showErrorBox(
        'O Gastos não conseguiu abrir',
        `${erro instanceof Error ? erro.message : String(erro)}\n\nSe continuar, apague a pasta %APPDATA%\\Gastos só depois de fazer backup.`,
      );
      app.exit(1);
    });
}
