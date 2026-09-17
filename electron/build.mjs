/**
 * Monta a pasta que vira o instalador: `electron/app`.
 *
 * O instalador nunca vê a pasta do projeto. Ele recebe só isto:
 *
 *   main.mjs      o processo principal do Electron
 *   server.mjs    o servidor inteiro num arquivo, minificado — sem os
 *                 comentários do código
 *   schema.sql    o único arquivo que o servidor lê em tempo de execução
 *   icone.png     o ícone da bandeja, perto do relógio
 *   web/          o front, saído do `vite build`
 *   package.json  com as dependências que o servidor importa de verdade
 *   node_modules/ só essas dependências — o `better-sqlite3` é recompilado
 *                 para o Electron aqui dentro, e o `node_modules` do projeto
 *                 continua servindo o `npm run dev` com o Node de sempre
 *
 * O `.env`, a pasta `data/` com o seu banco, o ROADMAP e os scripts ficam de
 * fora por construção: nada é copiado sem estar nesta lista.
 */
import { build } from 'esbuild';
import { execSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const raiz = resolve(here, '..');
const saida = resolve(here, 'app');

const passo = (texto) => console.log(`\n▸ ${texto}`);

passo('Limpando electron/app');
rmSync(saida, { recursive: true, force: true });
mkdirSync(saida, { recursive: true });

passo('Front: vite build');
execSync('npx vite build', { cwd: raiz, stdio: 'inherit' });
cpSync(resolve(raiz, 'dist'), resolve(saida, 'web'), { recursive: true });

passo('Servidor: um arquivo só, minificado');
const resultado = await build({
  entryPoints: [resolve(raiz, 'server/index.ts')],
  outfile: resolve(saida, 'server.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  minify: true,
  legalComments: 'none',
  // Dependências ficam como pacotes normais em node_modules: empacotar
  // CommonJS dentro de ESM quebra `require` dinâmico em metade delas.
  packages: 'external',
  metafile: true,
  logLevel: 'warning',
});

// Só entram no package.json do app os pacotes que o servidor importa de fato.
const importados = new Set();
for (const saidaMeta of Object.values(resultado.metafile.outputs)) {
  for (const imp of saidaMeta.imports) {
    if (!imp.external || isBuiltin(imp.path)) continue;
    const partes = imp.path.split('/');
    importados.add(imp.path.startsWith('@') ? `${partes[0]}/${partes[1]}` : partes[0]);
  }
}

const pkg = JSON.parse(readFileSync(resolve(raiz, 'package.json'), 'utf8'));
const dependencias = {};
for (const nome of [...importados].sort()) {
  const versao = pkg.dependencies?.[nome];
  if (!versao) throw new Error(`O servidor importa "${nome}", mas ele não está em dependencies do package.json.`);
  dependencias[nome] = versao;
}
// O main.mjs não passa pelo esbuild, e é ele que importa o atualizador.
for (const nome of ['electron-updater']) {
  const versao = pkg.dependencies?.[nome];
  if (!versao) throw new Error(`O main.mjs importa "${nome}", mas ele não está em dependencies do package.json.`);
  dependencias[nome] = versao;
}
console.log('  dependências do app:', Object.keys(dependencias).join(', '));

cpSync(resolve(raiz, 'server/schema.sql'), resolve(saida, 'schema.sql'));
cpSync(resolve(here, 'main.mjs'), resolve(saida, 'main.mjs'));
// O ícone da bandeja: o .exe já carrega o dele, mas a bandeja pede uma imagem.
cpSync(resolve(here, 'build/icon.png'), resolve(saida, 'icone.png'));

writeFileSync(
  resolve(saida, 'package.json'),
  JSON.stringify(
    {
      name: 'gastos',
      productName: 'Gastos',
      version: pkg.version,
      description: 'Controle de gastos pessoal',
      author: 'Gastos',
      private: true,
      type: 'module',
      main: 'main.mjs',
      dependencies: dependencias,
    },
    null,
    2,
  ),
);

passo('Instalando as dependências do app');
execSync('npm install --omit=dev --no-audit --no-fund --loglevel=error', { cwd: saida, stdio: 'inherit' });

console.log('\n✓ electron/app pronto. O electron-builder recompila o better-sqlite3 para o Electron ao empacotar.');
