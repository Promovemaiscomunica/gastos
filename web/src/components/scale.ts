/**
 * A régua dos gráficos nativos.
 *
 * Dois gráficos desenham dinheiro em barras — o fluxo mensal do Painel e a
 * projeção — e os dois precisam da mesma régua: um teto redondo acima do maior
 * valor e um rótulo curto no eixo. Quando cada um tinha a sua, um dizia "12k"
 * e o outro "12.000" na mesma tela.
 */

/** Teto "redondo" (1/2/2.5/5 × 10ⁿ) logo acima do maior valor, para o eixo. */
export function niceCeil(v: number): number {
  if (v <= 0) return 1;
  const pow = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / pow;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
  return step * pow;
}

/** 12.400 → "12k"; 6.250 → "6,3k"; 800 → "800". */
export function axisLabel(v: number): string {
  if (v === 0) return '0';
  if (v >= 1000) {
    const k = v / 1000;
    return `${(Number.isInteger(k) ? k : k.toFixed(1)).toLocaleString('pt-BR')}k`;
  }
  return String(Math.round(v));
}

export const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

export const MESES_LONGOS = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];
