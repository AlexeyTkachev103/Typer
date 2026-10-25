import { useEffect, useRef, type KeyboardEvent } from 'react';
import type { RephraseMode } from '../shared/contracts';
const modes: { mode: RephraseMode; label: string }[] = [
  { mode: 'rephrase', label: 'Rephrase' },
  { mode: 'shorter', label: 'Shorter' },
  { mode: 'simpler', label: 'Simpler' },
  { mode: 'formal', label: 'More formal' },
  { mode: 'grammar', label: 'Fix grammar' },
];
type Props = {
  onPick: (mode: RephraseMode) => void;
  onClose: () => void;
};
/** Mode menu for rewriting the sentences at the cursor. Digits 1–5 pick a mode directly. */
export function RephraseMenu({ onPick, onClose }: Props) {
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    menu.current?.querySelector('button')?.focus();
    const outside = (event: PointerEvent) => {
      // The parent also holds the toggle button, which closes the menu itself.
      if (!menu.current?.parentElement?.contains(event.target as Node))
        onClose();
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [onClose]);
  const keydown = (event: KeyboardEvent) => {
    const items = Array.from(menu.current?.querySelectorAll('button') ?? []);
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      items[(index + step + items.length) % items.length]?.focus();
    } else if (/^[1-5]$/.test(event.key)) {
      event.preventDefault();
      onPick(modes[Number(event.key) - 1].mode);
    }
  };
  return (
    <div
      ref={menu}
      className="rephrase-menu"
      role="menu"
      aria-label="Rephrase mode"
      onKeyDown={keydown}
    >
      {modes.map((m, i) => (
        <button
          key={m.mode}
          role="menuitem"
          tabIndex={-1}
          onClick={() => onPick(m.mode)}
        >
          <kbd>{i + 1}</kbd>
          {m.label}
        </button>
      ))}
    </div>
  );
}
