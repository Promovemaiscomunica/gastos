/** A regra de datas de parcela, contra os casos reais dos tres emissores. */
import { resolveDates } from '../server/ingest.ts';

const MP = { kind: 'credit', closing_day: 1, due_day: 7 };      // Mercado Pago
const NU = { kind: 'credit', closing_day: 1, due_day: 10 };     // Nubank
const IT = { kind: 'credit', closing_day: 1, due_day: 10 };     // Itau
const CC = { kind: 'bank', closing_day: null, due_day: null };  // conta corrente

type Caso = [string, Parameters<typeof resolveDates>[0], Parameters<typeof resolveDates>[1],
             Parameters<typeof resolveDates>[2], string, string, string | null];

const CASOS: Caso[] = [
  // --- Mercado Pago: manda o plano inteiro com a data da compra -------------
  ['MP SUPERLOJA 1/21',
   { date: '2026-08-03', purchaseDate: '2026-08-03', billMonth: '2026-09' } as never,
   { current: 1, total: 21 }, MP, '2026-08-03', '2026-09-07', '2026-08-03'],
  ['MP SUPERLOJA 2/21',
   { date: '2026-08-03', purchaseDate: '2026-08-03', billMonth: '2026-10' } as never,
   { current: 2, total: 21 }, MP, '2026-09-03', '2026-10-07', '2026-08-03'],
  ['MP SUPE 12/21',
   { date: '2026-08-03', purchaseDate: '2026-08-03', billMonth: '2027-08' } as never,
   { current: 12, total: 21 }, MP, '2027-07-03', '2027-08-07', '2026-08-03'],
  ['MP SUPE 21/21',
   { date: '2026-08-03', purchaseDate: '2026-08-03', billMonth: '2028-05' } as never,
   { current: 21, total: 21 }, MP, '2028-04-03', '2028-05-07', '2026-08-03'],

  // --- Nubank: uma transacao por fatura, data ja correta --------------------
  ['NU ACADEMIA 8/10',
   { date: '2026-06-28', purchaseDate: '2025-11-28', billMonth: '2026-07' } as never,
   { current: 8, total: 10 }, NU, '2026-06-28', '2026-07-10', '2025-11-28'],
  ['NU LGELECTRONICS 11/12',
   { date: '2026-06-25', purchaseDate: '2025-08-23', billMonth: '2026-07' } as never,
   { current: 11, total: 12 }, NU, '2026-06-25', '2026-07-10', '2025-08-23'],
  ['NU AMAZON 10/10',
   { date: '2026-06-18', purchaseDate: '2025-09-17', billMonth: '2026-07' } as never,
   { current: 10, total: 10 }, NU, '2026-06-18', '2026-07-10', '2025-09-17'],

  // --- Itau/Samsung: plano inteiro, 24 parcelas ----------------------------
  ['IT SAMSUNG 1/24',
   { date: '2026-04-13', purchaseDate: '2026-04-13', billMonth: '2026-05' } as never,
   { current: 1, total: 24 }, IT, '2026-04-13', '2026-05-10', '2026-04-13'],
  ['IT SAMSUNG 24/24',
   { date: '2026-04-13', purchaseDate: '2026-04-13', billMonth: '2028-04' } as never,
   { current: 24, total: 24 }, IT, '2028-03-13', '2028-04-10', '2026-04-13'],

  // --- Sem parcela ---------------------------------------------------------
  ['compra avulsa no cartao',
   { date: '2026-08-04' } as never, null, IT, '2026-08-04', '2026-09-10', null],
  ['compra avulsa na conta',
   { date: '2026-08-05' } as never, null, CC, '2026-08-05', '2026-08-05', null],

  // --- OFX: parcela sem billForecastDate (data ja e a da parcela) ----------
  ['OFX 6/10 sem fatura declarada',
   { date: '2026-06-22' } as never, { current: 6, total: 10 }, NU,
   '2026-06-22', '2026-07-10', '2026-01-22'],

  // --- Virada de ano e dia 31 ---------------------------------------------
  ['MP 5/5 atravessando o ano',
   { date: '2026-10-31', purchaseDate: '2026-10-31', billMonth: '2027-03' } as never,
   { current: 5, total: 5 }, MP, '2027-02-28', '2027-03-07', '2026-10-31'],
];

let falhas = 0;
for (const [nome, row, inst, acc, dEsp, eEsp, pEsp] of CASOS) {
  const r = resolveDates(row, inst, acc, acc.kind === 'credit');
  const ok = r.date === dEsp && r.effective_date === eEsp && r.purchase_date === pEsp;
  if (!ok) falhas += 1;
  console.log(
    `${ok ? 'ok  ' : 'FALHA'} ${nome.padEnd(30)} data=${r.date} fatura=${r.effective_date} compra=${r.purchase_date}` +
      (ok ? '' : `\n      esperado: data=${dEsp} fatura=${eEsp} compra=${pEsp}`),
  );
}
console.log(`\n${CASOS.length - falhas}/${CASOS.length} passaram`);
process.exit(falhas ? 1 : 0);
