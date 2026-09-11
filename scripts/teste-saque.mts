/** Confere a tabela do saque-aniversario faixa a faixa. */
import { saqueAniversario } from '../server/labor.ts';

const casos: [number, number][] = [
  [400, 200],        // 50%
  [800, 370],        // 40% + 50
  [3000, 1050],      // 30% + 150
  [8000, 2250],      // 20% + 650
  [12000, 2950],     // 15% + 1150
  [18000, 3700],     // 10% + 1900
  [25000, 4150],     // 5% + 2900
];

let ok = 0;
for (const [saldo, esperado] of casos) {
  const v = saqueAniversario(saldo);
  const passou = Math.abs(v - esperado) < 0.01;
  console.log(`${passou ? 'ok  ' : 'ERRO'} saldo ${String(saldo).padStart(6)} -> ${v.toFixed(2)} (esperado ${esperado})`);
  if (passou) ok += 1;
}
console.log(`\n${ok}/${casos.length} passaram`);
