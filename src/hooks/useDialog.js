import { useEffect, useRef } from 'react';

/** Whether to jump instead of animate: the app's own setting, or the system's. */
export const prefersReducedMotion = () =>
  document.documentElement.dataset.reduceMotion === 'always' ||
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * What a dialog over the page needs while it is open: focus moves into it and
 * Tab stays there, Escape closes it, and the page behind does not scroll.
 * Closing puts focus back on whatever opened it.
 *
 * @param containerRef  the dialog's own element, focusable (tabIndex -1)
 */
export function useDialog(containerRef, isOpen, onClose) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return undefined;

    const returnFocusTo = document.activeElement;
    containerRef.current?.focus();

    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        closeRef.current();
        return;
      }
      if (e.key !== 'Tab') return;

      // `:not([inert] *)` matters: a player card's hidden face is still in the
      // DOM. The visibility check drops the card a phone has tucked away.
      const focusables = [
        ...(containerRef.current?.querySelectorAll(
          'button:not([inert] *), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
        ) ?? []),
      ].filter((el) => el.offsetParent !== null);
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];

      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    const { overflow } = document.body.style;
    document.body.style.overflow = 'hidden';

    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = overflow;
      returnFocusTo?.focus?.();
    };
  }, [containerRef, isOpen]);
}
