/**
 * Como a pessoa recebe — e o que isso muda no app.
 *
 * O regime decide uma coisa concreta: se 13º, férias e FGTS entram nas contas.
 * O servidor faz a mesma leitura (`server/labor.ts`), então esta lista e a de
 * lá precisam concordar sobre quem tem esses direitos.
 */
import type { WorkRegime } from './api.ts';

export interface RegimeInfo {
  id: WorkRegime;
  label: string;
  /** Uma linha sobre o que muda para quem escolhe isto. */
  hint: string;
  /** 13º e férias com 1/3 fazem parte da renda. */
  laborRights: boolean;
}

export const REGIMES: RegimeInfo[] = [
  { id: 'clt', label: 'CLT — carteira assinada', hint: '13º, férias com 1/3 e FGTS entram nas contas.', laborRights: true },
  { id: 'servidor', label: 'Servidor público', hint: '13º e férias com 1/3 entram nas contas.', laborRights: true },
  { id: 'pj', label: 'PJ', hint: 'Sem 13º nem férias pagas — a reserva pesa mais.', laborRights: false },
  { id: 'autonomo', label: 'Autônomo / freelancer', hint: 'Renda que varia de mês a mês.', laborRights: false },
  { id: 'estudante', label: 'Estudante / estágio', hint: 'Bolsa, estágio ou mesada como renda.', laborRights: false },
  { id: 'aposentado', label: 'Aposentado / pensionista', hint: 'O benefício entra como renda fixa.', laborRights: false },
  { id: 'outro', label: 'Outro / misto', hint: 'Mais de uma fonte de renda.', laborRights: false },
];

export const REGIME_INFO = Object.fromEntries(REGIMES.map((r) => [r.id, r])) as Record<WorkRegime, RegimeInfo>;

/** "5 e 20", "5, 20", "dia 5 e dia 20" → [5, 20]. Ignora o que não é dia. */
export function parsePayDays(texto: string): number[] {
  const dias = (texto.match(/\d{1,2}/g) ?? []).map(Number).filter((d) => d >= 1 && d <= 31);
  return [...new Set(dias)].sort((a, b) => a - b);
}

export function formatPayDays(dias: number[]): string {
  return dias.join(', ');
}

/** [5] → "dia 5"; [5, 20] → "dias 5 e 20". */
export function describePayDays(dias: number[]): string {
  if (dias.length === 0) return '';
  if (dias.length === 1) return `dia ${dias[0]}`;
  return `dias ${dias.slice(0, -1).join(', ')} e ${dias[dias.length - 1]}`;
}
