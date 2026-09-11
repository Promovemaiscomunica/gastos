/**
 * Os prints do README — sempre com dados de mentira.
 *
 * Gera o banco de demonstração (scripts/demo.mts), sobe o servidor sobre ele,
 * abre as telas num Chromium de 1440×900 e grava em docs/prints/. O seu banco
 * não é tocado: tudo acontece em data/demo.db.
 */
import { execSync, spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const PORTA = 3095;
const BASE = `http://127.0.0.1:${PORTA}`;
const saida = path.resolve('docs/prints');
const banco = path.resolve('data/demo.db');
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

mkdirSync(saida, { recursive: true });
execSync('npx tsx scripts/demo.mts', { stdio: 'inherit' });
execSync('npx vite build', { stdio: 'inherit' });

const env = {
  ...process.env,
  NODE_ENV: 'production',
  PORT: String(PORTA),
  DB_PATH: banco,
  DOTENV_CONFIG_PATH: path.resolve('data/sem.env'),
};
delete env.GASTOS_TOKEN;
const servidor = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { env, stdio: 'ignore' });

const TELAS = [
  ['painel', '/'],
  ['lancamentos', '/lancamentos'],
  ['orcamento', '/orcamento'],
  ['projecao', '/projecao'],
  ['metas', '/metas'],
  ['carteira', '/carteira'],
];

async function foto(pagina, nome) {
  const arquivo = path.join(saida, `${nome}.png`);
  await pagina.screenshot({ path: arquivo });
  console.log(`  docs/prints/${nome}.png`);
}

try {
  let pronto = false;
  for (let i = 0; i < 80 && !pronto; i += 1) {
    try {
      pronto = (await fetch(`${BASE}/api/status`)).ok;
    } catch {
      await espera(400);
    }
  }
  if (!pronto) throw new Error('o servidor da demonstração não subiu');

  const navegador = await chromium.launch();
  for (const tema of ['dark', 'light']) {
    const contexto = await navegador.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
      colorScheme: tema,
    });
    await contexto.addInitScript((t) => localStorage.setItem('gastos:theme', t), tema);
    const pagina = await contexto.newPage();

    // No tema escuro, todas as telas; no claro, só o Painel, para mostrar os dois.
    for (const [nome, caminho] of tema === 'dark' ? TELAS : TELAS.slice(0, 1)) {
      await pagina.goto(BASE + caminho, { waitUntil: 'networkidle' });
      await espera(900);
      await foto(pagina, tema === 'dark' ? nome : `${nome}-claro`);
    }

    if (tema === 'dark') {
      // Boas-vindas: a pergunta do regime, que é a que muda o app.
      await pagina.goto(`${BASE}/boas-vindas`, { waitUntil: 'networkidle' });
      await pagina.getByRole('button', { name: 'Começar', exact: true }).click();
      await pagina.getByText('Como o dinheiro entra').waitFor();
      await espera(400);
      await foto(pagina, 'boas-vindas');
    }
    await contexto.close();
  }
  await navegador.close();
} finally {
  servidor.kill();
}
