/**
 * A lista de alertas do Painel.
 *
 * Um alerta é uma linha, não um cartão: título, uma frase que explica o
 * número, e o clique que leva aos lançamentos que o produziram. Sem o clique
 * ele seria só um aviso — e um aviso que não mostra a origem obriga a
 * refazer à mão a busca que o app acabou de fazer.
 *
 * A cor segue o resto do app: rosa é o que já aconteceu (estouro, fatura muito
 * acima), âmbar é o que vai acontecer se nada mudar, azul é o que só precisa
 * de um olhar. Nada aqui depende só da cor: o nível também está no texto.
 */
import { AlertTriangle, ArrowUpRight, CalendarClock, Info, Repeat, X } from 'lucide-react';
import type { Alert, AlertFeed } from '../api.ts';
import { BRL } from '../api.ts';

const LEVEL_STYLE: Record<Alert['level'], { text: string; soft: string; label: string }> = {
  danger: { text: 'text-expense', soft: 'bg-expense-soft', label: 'já aconteceu' },
  warn: { text: 'text-warn', soft: 'bg-warn-soft', label: 'vai acontecer' },
  info: { text: 'text-savings', soft: 'bg-savings-soft', label: 'só um olhar' },
};

function IconFor({ kind }: { kind: Alert['kind'] }) {
  const cls = 'mt-px size-4 shrink-0';
  if (kind === 'bill-above-average') return <CalendarClock className={cls} aria-hidden />;
  if (kind === 'subscription-new') return <Info className={cls} aria-hidden />;
  if (kind === 'subscription-up') return <Repeat className={cls} aria-hidden />;
  return <AlertTriangle className={cls} aria-hidden />;
}

export default function AlertList({
  feed,
  onOpen,
  onDismiss,
  onRestore,
}: {
  feed: AlertFeed | null;
  onOpen: (a: Alert) => void;
  onDismiss: (a: Alert) => void;
  onRestore: () => void;
}) {
  if (!feed) {
    return <p className="px-4 py-3.5 text-[12.5px] text-ink-3 sm:px-6">Carregando…</p>;
  }

  if (feed.alerts.length === 0) {
    return (
      <div className="px-4 py-3.5 text-[12.5px] leading-relaxed text-ink-3 sm:px-6">
        Nada fora da curva: nenhum orçamento no ritmo de estourar, nenhuma
        assinatura reajustada, nenhuma fatura acima da média.
        {feed.dismissed > 0 && (
          <>
            {' '}
            <button
              onClick={onRestore}
              className="cursor-pointer font-semibold text-ink-2 underline underline-offset-2 hover:text-ink"
            >
              Mostrar os {feed.dismissed} dispensados
            </button>
          </>
        )}
      </div>
    );
  }

  return (
    <>
      <ul>
        {feed.alerts.map((a) => {
          const style = LEVEL_STYLE[a.level];
          return (
            <li key={a.id} className={`flex items-start gap-2.5 border-b border-line px-4 py-3 last:border-b-0 sm:px-6 ${style.soft}`}>
              <span className={style.text}>
                <IconFor kind={a.kind} />
              </span>

              <div className="min-w-0 flex-1">
                <button
                  onClick={() => onOpen(a)}
                  className="group flex w-full cursor-pointer items-start gap-1 text-left"
                >
                  <span className={`text-[12.5px] font-semibold ${style.text}`}>{a.title}</span>
                  <ArrowUpRight
                    className={`mt-0.5 size-3 shrink-0 opacity-0 transition-opacity group-hover:opacity-100 ${style.text}`}
                    aria-hidden
                  />
                </button>
                <p className="mt-0.5 text-[12px] leading-relaxed text-ink-2">{a.detail}</p>
                {/* O nível também em texto: quem não distingue as cores
                    continua sabendo o que é urgente. */}
                <span className="sr-only">Nível: {style.label}.</span>
              </div>

              <span className={`mono shrink-0 text-[12.5px] font-semibold ${style.text}`}>
                {a.amount > 0 ? `+${BRL.format(a.amount)}` : BRL.format(a.amount)}
              </span>

              <button
                onClick={() => onDismiss(a)}
                aria-label={`Dispensar: ${a.title}`}
                title="Dispensar — volta se o número piorar"
                className="mt-px shrink-0 cursor-pointer text-ink-3 opacity-60 hover:opacity-100"
              >
                <X className="size-3.5" aria-hidden />
              </button>
            </li>
          );
        })}
      </ul>

      {feed.dismissed > 0 && (
        <div className="border-t border-line px-4 py-2 text-[11px] text-ink-3 sm:px-6">
          <button
            onClick={onRestore}
            className="cursor-pointer underline underline-offset-2 hover:text-ink"
          >
            Mostrar os {feed.dismissed} dispensados
          </button>
        </div>
      )}
    </>
  );
}
