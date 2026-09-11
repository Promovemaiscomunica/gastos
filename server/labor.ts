/**
 * A renda que voce ainda vai receber: 13o, ferias e FGTS.
 *
 * Novembro e dezembro nao sao meses normais, e a diferenca e de milhares de
 * reais. Este modulo descobre o salario recorrente no proprio extrato e projeta
 * os pagamentos que a lei garante.
 *
 * Duas decisoes que valem explicar:
 *
 * 1. O numero vem da REGRA, o historico vem junto como conferencia. Tentei o
 *    contrario -- estimar pelo que caiu no ano passado -- e nao sobrevive a um
 *    ano incompleto: quem foi admitido em setembro recebeu 13o proporcional de
 *    4/12, e repetir aquele valor no ano seguinte erraria por metade. Entao a
 *    conta e a da lei, e ao lado dela aparece o que de fato caiu, para voce
 *    julgar se a estimativa faz sentido.
 *
 * 2. Nada aqui inventa tabela de INSS ou IRRF. A 1a parcela do 13o cai liquida
 *    e da para calcular; a 2a absorve os descontos do 13o inteiro e o app diz
 *    isso com todas as letras em vez de chutar aliquota. Se voce informar o
 *    salario bruto, o FGTS entra; sem ele, o cartao pede o dado em vez de
 *    mostrar um numero que nao tem base.
 */
import { db, getSetting } from './db.ts';
import { median } from './plan.ts';

export type LaborKind = '13-1' | '13-2' | 'ferias' | 'fgts' | 'fgts-saque';

/**
 * Saque-aniversario: tabela progressiva sobre o SALDO da conta.
 *
 * Lei 13.932/2019, que inseriu o art. 12-A na Lei 8.036/1990. A aliquota cai
 * conforme o saldo sobe e uma parcela fixa compensa a queda -- por isso os
 * dois numeros andam juntos.
 *
 * Sobre um saldo de R$ 25.000 isso da 5% + R$ 2.900 = R$ 4.150.
 *
 * O que este modulo NAO faz, e nao por esquecimento: nada aqui recomenda
 * aderir. Quem opta pelo saque-aniversario perde o saque-rescisao -- numa
 * demissao sem justa causa sai so a multa de 40%, nao o saldo. E uma troca de
 * liquidez por seguranca, e a escolha e sua.
 */
const SAQUE_ANIVERSARIO: { ate: number; aliquota: number; adicional: number }[] = [
  { ate: 500, aliquota: 0.5, adicional: 0 },
  { ate: 1000, aliquota: 0.4, adicional: 50 },
  { ate: 5000, aliquota: 0.3, adicional: 150 },
  { ate: 10000, aliquota: 0.2, adicional: 650 },
  { ate: 15000, aliquota: 0.15, adicional: 1150 },
  { ate: 20000, aliquota: 0.1, adicional: 1900 },
  { ate: Infinity, aliquota: 0.05, adicional: 2900 },
];

export function saqueAniversario(saldo: number): number {
  const faixa = SAQUE_ANIVERSARIO.find((f) => saldo <= f.ate)!;
  return saldo * faixa.aliquota + faixa.adicional;
}

export interface LaborEvent {
  /** Unico na lista: ferias partidas geram dois eventos do mesmo kind. */
  id: string;
  kind: LaborKind;
  label: string;
  /** Quando cai, em texto curto: "ate 30/nov", "mar/2027". */
  when: string;
  /** Mes de competencia (YYYY-MM), para a projecao casar com o calendario. */
  month: string;
  amount: number;
  /** A regra em uma linha: "50%, sem desconto". */
  note: string;
  /** O que de fato caiu na conta na ultima ocorrencia, quando existe. */
  observed: { amount: number; month: string } | null;
  /** O valor e um teto (a 2a parcela ainda perde INSS e IRRF). */
  ceiling?: boolean;
}

/** Um periodo de ferias que voce marcou ou ja tirou. */
export interface VacationPeriod {
  /** Primeiro dia, AAAA-MM-DD. */
  start: string;
  days: number;
  /** O adiantamento da 1a parcela do 13o saiu junto com estas ferias. */
  advance13: boolean;
}

/**
 * O saldo do periodo aquisitivo.
 *
 * Ferias nao sao "uma vez por ano de 30 dias": sao um saldo de 30 dias que
 * reinicia no mes em que voce completa mais um ano de casa, e que voce gasta
 * em ate tres pedacos (CLT art. 134, §1o). Quem tirou 15 em abril tem 15
 * guardados -- e o app dizia que ele tinha ferias inteiras em marco.
 */
export interface VacationBalance {
  /** Mes em que o periodo reinicia, 1-12. */
  resetMonth: number;
  /** Inicio do periodo corrente, AAAA-MM. */
  periodStart: string;
  /** Quando o proximo saldo de 30 dias abre, AAAA-MM. */
  nextReset: string;
  daysUsed: number;
  daysLeft: number;
}

export interface Labor {
  /**
   * Se 13o, ferias e FGTS se aplicam a voce. Falso para quem marcou no perfil
   * um regime sem esses direitos (PJ, autonomo...): a tela esconde o bloco e a
   * Projecao nao soma um 13o que nao existe.
   */
  applies: boolean;
  /** Salario liquido recorrente, mediana dos meses com salario. */
  baseSalary: number;
  /** Bruto informado por voce. Sem ele nao da para estimar FGTS. */
  grossSalary: number | null;
  /** Meses trabalhados no ano corrente, para o 13o proporcional. */
  monthsWorked: number;
  /** Ferias marcadas e ja tiradas, em ordem de data. */
  vacations: VacationPeriod[];
  vacationBalance: VacationBalance;
  /** Mes das ferias deduzido do historico, quando voce nao marcou nenhuma. */
  vacationMonth: string | null;
  vacationMonthSource: 'informado' | 'historico' | null;
  sellsVacationDays: boolean;
  /** A 1a parcela do 13o ja foi adiantada junto com ferias neste ano. */
  advanced13: boolean;
  events: LaborEvent[];
  /** Soma dos eventos que ainda caem neste ano. */
  untilDecember: number;
  /** A alavanca de planejamento, quando faz sentido mostrar. */
  tip: string | null;
}

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

/** Categoria do salario: a que voce nomeou assim, entre as de receita. */
function salaryCategoryId(): number | null {
  const explicit = getSetting('labor.salaryCategory');
  if (explicit) return Number(explicit);
  const row = db
    .prepare(
      "SELECT id FROM categories WHERE type = 'income' AND lower(name) LIKE 'sal%' ORDER BY sort_order LIMIT 1",
    )
    .get() as { id: number } | undefined;
  return row?.id ?? null;
}

interface SalaryMonth {
  month: string;
  total: number;
}

function salaryByMonth(categoryId: number): SalaryMonth[] {
  return db
    .prepare(`
      SELECT substr(date, 1, 7) AS month, SUM(amount) AS total
        FROM transactions
       WHERE ignored = 0 AND type = 'income' AND category_id = ?
       GROUP BY month
       ORDER BY month
    `)
    .all(categoryId) as SalaryMonth[];
}

/**
 * O extra do mes: o que veio alem do salario recorrente.
 *
 * O piso de 15% existe porque salario varia sozinho -- hora extra, um dia a
 * mais no mes, reajuste. Sem o piso, todo mes vira "evento".
 */
function extras(months: SalaryMonth[], base: number): Map<string, number> {
  const out = new Map<string, number>();
  for (const m of months) {
    const extra = m.total - base;
    if (extra > base * 0.15) out.set(m.month, extra);
  }
  return out;
}

/** dd/mmm de um mes e dia, no formato curto que a lateral usa. */
function prazo(dia: number, mesIndex: number): string {
  return `${dia}/${MESES[mesIndex]}`;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Ferias marcadas, em ordem de data. Setting corrompido nao derruba a tela. */
function vacationsFromSettings(): VacationPeriod[] {
  const raw = getSetting('labor.vacations');
  if (!raw) return [];
  try {
    const lista = JSON.parse(raw) as VacationPeriod[];
    if (!Array.isArray(lista)) return [];
    return lista
      .filter((v) => typeof v?.start === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.start))
      .map((v) => ({
        start: v.start,
        days: Math.max(1, Math.min(30, Math.round(Number(v.days) || 0))),
        advance13: Boolean(v.advance13),
      }))
      .sort((a, b) => a.start.localeCompare(b.start));
  } catch {
    return [];
  }
}

/**
 * O saldo de dias do periodo aquisitivo corrente.
 *
 * O periodo vai do mes de reset ate o mesmo mes do ano seguinte. Ferias
 * tiradas dentro dele descontam do saldo de 30; o que sobrou continua seu ate
 * o proximo reset, quando entram outros 30.
 */
function vacationBalance(resetMonth: number, vacations: VacationPeriod[], today: Date): VacationBalance {
  const ano = today.getFullYear();
  const mes = today.getMonth() + 1;
  const anoInicio = mes >= resetMonth ? ano : ano - 1;
  const periodStart = `${anoInicio}-${pad(resetMonth)}`;
  const nextReset = `${anoInicio + 1}-${pad(resetMonth)}`;

  const daysUsed = vacations
    .filter((v) => {
      const m = v.start.slice(0, 7);
      return m >= periodStart && m < nextReset;
    })
    .reduce((s, v) => s + v.days, 0);

  return { resetMonth, periodStart, nextReset, daysUsed, daysLeft: Math.max(0, 30 - daysUsed) };
}

export function labor(today = new Date()): Labor {
  const feriasMarcadas = vacationsFromSettings();
  const admissao = getSetting('labor.admission');
  /*
   * O reset do periodo aquisitivo. Sem voce dizer, o palpite e o mes seguinte
   * ao da admissao -- que e quando o direito de fato abre. Admissao em
   * 15/02/2023 chuta marco, e voce corrige em Contas se for outro.
   */
  const resetMonth =
    Number(getSetting('labor.vacationReset') ?? '') ||
    (admissao ? (Number(admissao.slice(5, 7)) % 12) + 1 : 1);
  const saldoFerias = vacationBalance(resetMonth, feriasMarcadas, today);

  const vazio: Labor = {
    applies: true,
    baseSalary: 0,
    grossSalary: null,
    monthsWorked: 0,
    vacations: feriasMarcadas,
    vacationBalance: saldoFerias,
    vacationMonth: null,
    vacationMonthSource: null,
    sellsVacationDays: false,
    advanced13: false,
    events: [],
    untilDecember: 0,
    tip: null,
  };

  /*
   * 13o, ferias e FGTS sao direitos de quem tem carteira -- 13o e ferias
   * tambem do servidor. Para outro regime marcado no perfil, o modulo inteiro
   * se cala, inclusive na Projecao. Sem regime marcado (banco anterior ao
   * perfil), vale o comportamento de sempre.
   */
  const regime = getSetting('profile.regime');
  if (regime && regime !== 'clt' && regime !== 'servidor') return { ...vazio, applies: false };

  const catId = salaryCategoryId();
  if (!catId) return vazio;

  const meses = salaryByMonth(catId);
  if (meses.length === 0) return vazio;

  const base = median(meses.map((m) => m.total));
  if (base <= 0) return vazio;

  const ano = today.getFullYear();
  const mesAtual = today.getMonth() + 1;
  const ex = extras(meses, base);

  /*
   * Meses trabalhados no ano, para o 13o proporcional (1/12 por mes, e mes com
   * 15+ dias conta inteiro). Se ja havia salario antes de janeiro, o ano e
   * cheio; senao conta do primeiro mes com salario ate dezembro.
   */
  const primeiro = meses[0]?.month ?? `${ano}-01`;
  const monthsWorked =
    primeiro < `${ano}-01` ? 12 : Math.max(1, 12 - (Number(primeiro.slice(5, 7)) - 1));

  const proporcional = (base * monthsWorked) / 12;

  const gross = Number(getSetting('labor.grossSalary') ?? '') || null;
  const vendeDias = getSetting('labor.sellVacationDays') === '10';
  const hojeIso = `${ano}-${pad(mesAtual)}-${pad(today.getDate())}`;

  /*
   * A 1a parcela do 13o pode sair adiantada junto das ferias (Lei 4.749/1965,
   * art. 2, §2). Quem pediu em abril nao recebe de novo em novembro -- e o app
   * projetava as duas coisas, inflando o ano em um salario e meio.
   */
  const advanced13 = feriasMarcadas.some((v) => v.advance13 && v.start.slice(0, 4) === String(ano));

  /* --------------------------------------------------------------- *
   * Ferias
   * --------------------------------------------------------------- */

  // O mes das ferias: o que voce informou, ou o mes do maior extra fora de
  // novembro e dezembro -- que sao do 13o, nao das ferias.
  const informado = getSetting('labor.vacationMonth');
  let feriasHist: { month: string; amount: number } | null = null;
  for (const [mes, valor] of ex) {
    const m = Number(mes.slice(5, 7));
    if (m === 11 || m === 12) continue;
    if (!feriasHist || valor > feriasHist.amount) feriasHist = { month: mes, amount: valor };
  }

  const vacationMonth = informado ?? (feriasHist ? feriasHist.month : null);
  const vacationMonthSource = informado ? 'informado' : feriasHist ? 'historico' : null;

  /*
   * Remuneracao de ferias = salario + 1/3 constitucional (CF art. 7, XVII).
   * Vendendo 10 dias, entra o abono de 10/30 -- e o 1/3 continua incidindo
   * sobre os 30 dias integrais, que e o detalhe que quase todo mundo erra.
   */
  const terco = base / 3;
  const abono = vendeDias ? (base * 10) / 30 : 0;
  const feriasTotal = base + terco + abono;

  const events: LaborEvent[] = [];

  /* --------------------------------------------------------------- *
   * 13o salario -- Leis 4.090/1962 e 4.749/1965
   * --------------------------------------------------------------- */

  const primeira = proporcional / 2;
  const nov = ex.get(`${ano - 1}-11`);
  const dez = ex.get(`${ano - 1}-12`);

  const feriasComAdiantamento = feriasMarcadas.find(
    (v) => v.advance13 && v.start.slice(0, 4) === String(ano),
  );

  if (mesAtual <= 11 && !advanced13) {
    events.push({
      id: '13-1',
      kind: '13-1',
      label: '13º — 1ª parcela',
      when: prazo(30, 10),
      month: `${ano}-11`,
      amount: primeira,
      note:
        monthsWorked === 12
          ? '50% do salário, sem desconto'
          : `50% de ${monthsWorked}/12 avos, sem desconto`,
      observed: nov ? { amount: nov, month: `${ano - 1}-11` } : null,
    });
  }

  if (mesAtual <= 12) {
    events.push({
      id: '13-2',
      kind: '13-2',
      label: '13º — 2ª parcela',
      when: prazo(20, 11),
      month: `${ano}-12`,
      amount: primeira,
      note: advanced13 && feriasComAdiantamento
        ? `o restante — a 1ª saiu adiantada nas férias de ${MESES[Number(feriasComAdiantamento.start.slice(5, 7)) - 1]}`
        : 'o restante, menos INSS e IRRF do 13º inteiro',
      observed: dez ? { amount: dez, month: `${ano - 1}-12` } : null,
      ceiling: true,
    });
  }

  /* --------------------------------------------------------------- *
   * Ferias
   * --------------------------------------------------------------- */

  /*
   * Ferias que voce marcou tem prioridade sobre qualquer deducao. Cada pedaco
   * vira um evento com o valor dos dias daquele pedaco -- 15 dias pagam meio
   * salario mais o terco sobre ele, nao o mes inteiro.
   *
   * O abono de 10 dias vendidos e uma vez por periodo aquisitivo, entao entra
   * so no primeiro pedaco que ainda vai cair.
   */
  const futuras = feriasMarcadas.filter((v) => v.start >= hojeIso);

  if (futuras.length > 0) {
    futuras.forEach((v, i) => {
      const dias = Math.min(v.days, 30);
      const remuneracao = (base / 30) * dias * (4 / 3);
      const abonoAqui = vendeDias && i === 0 ? abono : 0;
      /*
       * O dinheiro cai ate dois dias antes do gozo (CLT art. 145), nao no mes
       * das ferias. Ferias que comecam em 03/11 sao pagas em outubro ou nos
       * primeiros dias de novembro -- projetar no mes do gozo joga a receita
       * para o lado errado do calendario quando o inicio cai no dia 1o ou 2.
       */
      const pagamento = new Date(`${v.start}T12:00:00Z`);
      pagamento.setUTCDate(pagamento.getUTCDate() - 2);
      const iso = pagamento.toISOString().slice(0, 10);

      events.push({
        id: `ferias-${v.start}`,
        kind: 'ferias',
        label: dias >= 30 ? 'Férias + 1/3' : `Férias ${dias} dias + 1/3`,
        when: `${Number(iso.slice(8, 10))}/${MESES[Number(iso.slice(5, 7)) - 1]}`,
        month: iso.slice(0, 7),
        amount: remuneracao + abonoAqui,
        note: abonoAqui
          ? `gozo em ${Number(v.start.slice(8, 10))}/${MESES[Number(v.start.slice(5, 7)) - 1]} · com 10 dias vendidos`
          : `${dias}/30 do salário + 1/3 · gozo em ${Number(v.start.slice(8, 10))}/${
              MESES[Number(v.start.slice(5, 7)) - 1]
            }`,
        /*
         * Sem conferencia aqui. O historico so sabe o mes em que caiu o maior
         * extra -- e aquele pagamento juntava ferias, terco e o adiantamento
         * do 13o. Comparar R$ 4.000 de quinze dias com R$ 9.000 de um pacote
         * inteiro nao confere nada, so assusta.
         */
        observed: null,
      });
    });
  } else if (vacationMonth) {
    // Nada marcado: o palpite antigo, deduzido do maior extra fora de nov/dez.
    const proxima =
      vacationMonth >= `${ano}-${pad(mesAtual)}`
        ? vacationMonth
        : `${ano + 1}-${vacationMonth.slice(5, 7)}`;

    events.push({
      id: 'ferias',
      kind: 'ferias',
      label: 'Férias + 1/3',
      when: `${MESES[Number(proxima.slice(5, 7)) - 1]}/${proxima.slice(0, 4)}`,
      month: proxima,
      amount: feriasTotal,
      note: vendeDias
        ? 'com 10 dias vendidos — o 1/3 incide sobre os 30'
        : 'salário + 1/3 constitucional · mês deduzido do histórico',
      observed: feriasHist ? { amount: feriasHist.amount, month: feriasHist.month } : null,
    });
  }

  /* --------------------------------------------------------------- *
   * FGTS -- 8% do BRUTO, entao so entra com o bruto informado
   * --------------------------------------------------------------- */

  /*
   * O saldo informado por voce manda. Sem ele, a estimativa: 8% do bruto de
   * HOJE aplicado a todos os meses de casa -- o salario de 2023 era menor,
   * entao o numero sai alto, e a nota diz isso. Corrigir sozinho exigiria o
   * historico de bruto, que o extrato nao tem; o numero certo esta no app do
   * FGTS e cabe num campo.
   */
  const saldoInformado = Number(getSetting('labor.fgtsBalance') ?? '') || null;

  if (gross || saldoInformado) {
    const desde = getSetting('labor.admission');
    const inicio = desde ?? `${primeiro}-01`;
    const mesesDesde = Math.max(
      0,
      (ano - Number(inicio.slice(0, 4))) * 12 + (mesAtual - Number(inicio.slice(5, 7))),
    );
    const saldoFgts = saldoInformado ?? (gross ?? 0) * 0.08 * mesesDesde;
    events.push({
      id: 'fgts',
      kind: 'fgts',
      label: 'FGTS',
      when: 'acumulado',
      month: `${ano}-${pad(mesAtual)}`,
      amount: saldoFgts,
      note: saldoInformado
        ? 'saldo informado por você · não sacável fora das hipóteses da lei'
        : `8% do bruto de hoje × ${mesesDesde} meses · estimativa alta, não sacável`,
      observed: null,
    });

    /*
     * O saque-aniversario, quando voce optou por ele.
     *
     * A janela e o mes do aniversario mais os dois seguintes (art. 12-A, §5).
     * Aniversario em marco: da para sacar de marco a maio.
     *
     * Duas estimativas empilhadas -- a tabela e exata, o saldo nao. Por isso a
     * linha diz que e estimativa e manda conferir no app do FGTS; e por isso
     * este valor NAO entra na soma "cai ate dezembro": nao e renda nova, e o
     * seu proprio dinheiro saindo de uma conta travada para a corrente.
     */
    const aniversario = getSetting('labor.birthday');
    if (aniversario && getSetting('labor.fgtsAnniversary') === '1') {
      const mesAniv = Number(aniversario.slice(5, 7));
      /*
       * A janela abre no dia 1o do mes do aniversario, nao no dia em que voce
       * nasceu -- a Caixa credita a partir do primeiro dia util e o saldo fica
       * disponivel ate o ultimo dia util do terceiro mes (art. 12-A, §5).
       * Dizer so "nov/26" fazia parecer que a data era o aniversario.
       */
      const anoSaque = mesAniv >= mesAtual ? ano : ano + 1;
      const mesFim = ((mesAniv + 1) % 12) + 1;
      const fim = `${MESES[mesFim - 1]}${mesAniv + 2 > 12 ? ' do ano seguinte' : ''}`;

      events.push({
        id: 'fgts-saque',
        kind: 'fgts-saque',
        label: 'Saque-aniversário',
        when: `1/${MESES[mesAniv - 1]}`,
        month: `${anoSaque}-${pad(mesAniv)}`,
        amount: saqueAniversario(saldoFgts),
        note: saldoInformado
          ? `cai dia 1º, saca até ${fim} · tabela sobre o saldo informado`
          : `cai dia 1º, saca até ${fim} · estimativa sobre um saldo estimado`,
        observed: null,
      });
    }
  }

  /*
   * A soma do que ainda cai neste ano. FGTS fica de fora de proposito: ele nao
   * "cai", so acumula -- somar as duas coisas daria um dinheiro que nao existe.
   */
  const untilDecember = events
    .filter((e) => e.kind !== 'fgts' && e.kind !== 'fgts-saque' && e.month <= `${ano}-12`)
    .reduce((s, e) => s + e.amount, 0);

  /*
   * A alavanca: pedir o adiantamento do 13o junto das ferias (Lei 4.749/1965,
   * art. 2, §2). So faz sentido dizer isso se as ferias forem antes de
   * novembro -- depois disso o adiantamento ja teria caido de qualquer jeito.
   */
  const proximaFerias = futuras[0] ?? null;
  const brl = (v: number) =>
    Math.round(v).toLocaleString('pt-BR', {
      style: 'currency', currency: 'BRL', maximumFractionDigits: 0,
    });

  let tip: string | null = null;
  if (advanced13) {
    tip = `A 1ª parcela do 13º já saiu adiantada este ano, então novembro não traz ${brl(
      primeira,
    )} — só dezembro paga o restante.`;
  } else if (proximaFerias && Number(proximaFerias.start.slice(5, 7)) < 11) {
    tip = `Pedindo junto das férias de ${
      MESES[Number(proximaFerias.start.slice(5, 7)) - 1]
    }, a 1ª parcela do 13º sai antes — antecipa ${brl(primeira)} para o mês da viagem.`;
  } else if (saldoFerias.daysLeft > 0) {
    tip = `Sobram ${saldoFerias.daysLeft} dias de férias neste período aquisitivo; os próximos 30 abrem em ${
      MESES[saldoFerias.resetMonth - 1]
    }/${saldoFerias.nextReset.slice(2, 4)}.`;
  }

  return {
    baseSalary: base,
    grossSalary: gross,
    monthsWorked,
    vacations: feriasMarcadas,
    vacationBalance: saldoFerias,
    vacationMonth,
    vacationMonthSource,
    sellsVacationDays: vendeDias,
    advanced13,
    events,
    untilDecember,
    tip,
    applies: true,
  };
}
