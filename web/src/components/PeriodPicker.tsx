import { ChevronLeft, ChevronRight } from 'lucide-react';
import { MONTHS } from '../api.ts';
import { IconButton, Select } from './ui.tsx';

export interface Period {
  year: number;
  /** null = ano inteiro */
  month: number | null;
}

/**
 * Navegação de período com setas.
 *
 * Um dropdown sozinho obriga a mirar num alvo pequeno toda vez que você quer
 * só ver o mês anterior — que é o gesto mais frequente. As setas resolvem
 * isso, e as teclas ← → fazem o mesmo sem tirar a mão do teclado.
 */
export function shiftPeriod(p: Period, delta: number): Period {
  if (p.month === null) return { year: p.year + delta, month: null };
  const total = p.year * 12 + (p.month - 1) + delta;
  return { year: Math.floor(total / 12), month: (total % 12) + 1 };
}

export function periodLabel(p: Period): string {
  return p.month ? `${MONTHS[p.month - 1]} de ${p.year}` : `ano de ${p.year}`;
}

export default function PeriodPicker({
  value,
  onChange,
  years,
}: {
  value: Period;
  onChange: (p: Period) => void;
  years: number[];
}) {
  const now = new Date();
  const isCurrent = value.year === now.getFullYear() && value.month === now.getMonth() + 1;

  return (
    <div className="flex items-center gap-1.5">
      <IconButton
        icon={<ChevronLeft className="size-4" />}
        label="Período anterior (seta esquerda)"
        onClick={() => onChange(shiftPeriod(value, -1))}
      />

      <Select
        value={value.year}
        ariaLabel="Ano"
        onChange={(v) => onChange({ ...value, year: Number(v) })}
        className="w-24"
      >
        {years.map((y) => (
          <option key={y} value={y}>{y}</option>
        ))}
      </Select>

      <Select
        value={value.month ?? 'all'}
        ariaLabel="Mês"
        onChange={(v) => onChange({ ...value, month: v === 'all' ? null : Number(v) })}
        className="w-36"
      >
        <option value="all">Ano inteiro</option>
        {MONTHS.map((m, i) => (
          <option key={m} value={i + 1}>{m}</option>
        ))}
      </Select>

      <IconButton
        icon={<ChevronRight className="size-4" />}
        label="Próximo período (seta direita)"
        onClick={() => onChange(shiftPeriod(value, 1))}
      />

      {!isCurrent && (
        <button
          onClick={() => onChange({ year: now.getFullYear(), month: now.getMonth() + 1 })}
          className="ml-1 rounded px-2 py-1 text-xs font-medium text-ink-2 underline-offset-2 hover:bg-surface-2 hover:text-ink cursor-pointer"
        >
          Ir para hoje
        </button>
      )}
    </div>
  );
}
