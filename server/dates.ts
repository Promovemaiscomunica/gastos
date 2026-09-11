/**
 * A regra de data efetiva.
 *
 * Numa conta corrente, gastar e sentir acontecem no mesmo dia. Num cartao de
 * credito, nao: uma compra em 28/jan cai na fatura que vence em 10/fev. A
 * planilha resolvia isso com uma coluna `Effective Date` preenchida na mao.
 * Aqui a conta e automatica a partir do dia de fechamento e vencimento do cartao.
 */

export function toISODate(d: Date): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Hoje, no fuso de quem usa -- o servidor roda na maquina dele.
 *
 * Nao e `toISOString()`: as 21h de Sao Paulo ja e o dia seguinte em UTC, e um
 * retrato gravado com a data de amanha ou uma projecao cortada no dia errado
 * sao erros que so aparecem a noite, que e quando se olha o app.
 */
export function todayLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function parseISODate(s: string): Date {
  return new Date(`${s.slice(0, 10)}T00:00:00Z`);
}

function daysInMonth(year: number, month0: number): number {
  return new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate();
}

/** Constroi uma data segura mesmo quando o dia nao existe no mes (ex: 31/fev -> 28/fev). */
function clampedDate(year: number, month0: number, day: number): Date {
  const max = daysInMonth(year, month0);
  return new Date(Date.UTC(year, month0, Math.min(day, max)));
}

/**
 * Data em que a compra efetivamente pesa no bolso.
 *
 * - Conta corrente (sem closingDay): a propria data da compra.
 * - Cartao: o vencimento da primeira fatura que fecha em ou depois da compra.
 *   Se o vencimento cai antes do fechamento no calendario, ele pertence ao mes
 *   seguinte (fecha dia 28, vence dia 10 -> vence no mes seguinte).
 */
export function effectiveDateFor(
  purchaseDate: string,
  closingDay: number | null | undefined,
  dueDay: number | null | undefined,
): string {
  if (!closingDay || !dueDay) return purchaseDate.slice(0, 10);

  const d = parseISODate(purchaseDate);
  const year = d.getUTCFullYear();
  const month0 = d.getUTCMonth();

  // A fatura que fecha neste mes. Compra no proprio dia do fechamento ja
  // entra na fatura seguinte, que e como os bancos operam na pratica.
  let closing = clampedDate(year, month0, closingDay);
  if (d >= closing) closing = clampedDate(year, month0 + 1, closingDay);

  // O vencimento e o proximo dia `dueDay` a partir do fechamento.
  let due = clampedDate(closing.getUTCFullYear(), closing.getUTCMonth(), dueDay);
  if (due < closing) due = clampedDate(closing.getUTCFullYear(), closing.getUTCMonth() + 1, dueDay);

  return toISODate(due);
}

export function monthKey(iso: string): string {
  return iso.slice(0, 7);
}

/** Mesma data N meses adiante (ou atras). Dia 31 vira o ultimo dia do mes curto. */
export function addMonths(iso: string, months: number): string {
  const d = parseISODate(iso);
  return toISODate(clampedDate(d.getUTCFullYear(), d.getUTCMonth() + months, d.getUTCDate()));
}

/**
 * Vencimento da fatura de um mes informado pelo banco ("2027-08").
 *
 * Quando o proprio emissor diz em qual fatura a parcela cai, nao ha o que
 * inferir: e melhor que qualquer conta a partir do dia de fechamento.
 */
export function dueDateForBillMonth(billMonth: string, dueDay: number): string {
  const [year, month] = billMonth.split('-').map(Number);
  if (!year || !month) return billMonth;
  return toISODate(clampedDate(year, month - 1, dueDay));
}

export function monthRange(year: number, month: number): { from: string; to: string } {
  const from = toISODate(new Date(Date.UTC(year, month - 1, 1)));
  const to = toISODate(new Date(Date.UTC(year, month, 0)));
  return { from, to };
}

export function yearRange(year: number): { from: string; to: string } {
  return { from: `${year}-01-01`, to: `${year}-12-31` };
}

export const MONTH_NAMES_PT = [
  'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro',
];
