import { useEffect, useRef } from 'react';

export interface Shortcut {
  /** Tecla em minúsculo, como vem de KeyboardEvent.key. */
  key: string;
  description: string;
  run: () => void;
  /** Permite disparar mesmo com o foco num campo de texto (ex: Escape). */
  allowInInput?: boolean;
}

/** Digitar num campo não deve acionar atalho de tecla única. */
function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

/**
 * Atalhos de tecla única, no estilo de ferramentas de produtividade.
 *
 * Ficam num ref para que a lista possa mudar a cada render sem reinstalar o
 * listener — e sem capturar um closure velho das ações.
 */
export function useShortcuts(shortcuts: Shortcut[], enabled = true): void {
  const ref = useRef(shortcuts);
  ref.current = shortcuts;

  useEffect(() => {
    if (!enabled) return;

    function onKeyDown(e: KeyboardEvent) {
      // Combinações com modificador pertencem ao browser e ao sistema.
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      const typing = isTyping(e.target);
      const key = e.key.toLowerCase();

      for (const s of ref.current) {
        if (s.key.toLowerCase() !== key) continue;
        if (typing && !s.allowInInput) continue;
        e.preventDefault();
        s.run();
        return;
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled]);
}
