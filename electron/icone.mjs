/**
 * Gera o ícone do app (electron/build/icon.png, 512×512) a partir do mesmo
 * desenho da barra superior: a seta de tendência sobre o quadrado verde.
 *
 * O electron-builder converte o PNG em .ico para o Windows. Rodar de novo só
 * é preciso se o desenho mudar: `npm run desktop:icone`.
 */
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const destino = resolve(here, 'build/icon.png');
mkdirSync(dirname(destino), { recursive: true });

// A seta do lucide "trending-up" (grade de 24), escalada para 512 com margem.
const esc = (v) => (96 + v * 13.333).toFixed(1);
const linha = (pts) => pts.map(([x, y]) => `${esc(x)},${esc(y)}`).join(' ');

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="108" fill="#51cf66"/>
  <g fill="none" stroke="#0a0e14" stroke-width="40" stroke-linecap="round" stroke-linejoin="round">
    <polyline points="${linha([[22, 7], [13.5, 15.5], [8.5, 10.5], [2, 17]])}"/>
    <polyline points="${linha([[16, 7], [22, 7], [22, 13]])}"/>
  </g>
</svg>`;

const navegador = await chromium.launch();
const pagina = await navegador.newPage({ viewport: { width: 512, height: 512 } });
await pagina.setContent(`<html><body style="margin:0;background:transparent">${svg}</body></html>`);
await pagina.screenshot({ path: destino, omitBackground: true });
await navegador.close();
console.log(`ícone gerado em ${destino}`);
