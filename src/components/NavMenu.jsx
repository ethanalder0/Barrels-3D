import { useEffect, useId, useRef, useState } from 'react';
import { IconChevron } from './Icons.jsx';

const HOVER_CLOSE_MS = 160;

/**
 * A tab in the app bar that opens a menu of pages (`items`: { id, label, note }):
 * on hover with a mouse, and on a tap or a key otherwise. Hovering only opens it -- focus stays where it was, so
 * passing over it on the way to search does nothing -- while a click or a key
 * puts focus on the page you are on, so the arrows start from there.
 */
export default function NavMenu({ label, items, page, current, onPick }) {
  const [open, setOpen] = useState(null); // null | 'hover' | 'press'
  const rootRef = useRef(null);
  const buttonRef = useRef(null);
  const listRef = useRef(null);
  const closeTimer = useRef(null);
  const menuId = useId();

  const cancelClose = () => clearTimeout(closeTimer.current);
  useEffect(() => cancelClose, []);

  // Close on a click anywhere else, or on Escape (focus back to the tab).
  useEffect(() => {
    if (!open) return undefined;
    const onPointer = (e) => {
      if (!rootRef.current?.contains(e.target)) setOpen(null);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setOpen(null);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  useEffect(() => {
    if (open !== 'press') return;
    const links = [...(listRef.current?.querySelectorAll('[role="menuitem"]') ?? [])];
    (links.find((el) => el.dataset.current === 'true') ?? links[0])?.focus();
  }, [open]);

  const onEnter = (e) => {
    if (e.pointerType !== 'mouse') return;
    cancelClose();
    setOpen((o) => o ?? 'hover');
  };
  const onLeave = (e) => {
    if (e.pointerType !== 'mouse') return;
    cancelClose();
    closeTimer.current = setTimeout(() => setOpen((o) => (o === 'hover' ? null : o)), HOVER_CLOSE_MS);
  };

  // A click on a menu that hovering opened keeps it open rather than shutting
  // it under the pointer; otherwise a click toggles.
  const onPress = () => setOpen((o) => (o === 'hover' ? 'hover' : o ? null : 'press'));

  const onMenuKey = (e) => {
    const links = [...listRef.current.querySelectorAll('[role="menuitem"]')];
    const i = links.indexOf(document.activeElement);
    const go = (n) => {
      e.preventDefault();
      links[(n + links.length) % links.length]?.focus();
    };
    if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(links.length - 1);
    else if (e.key === 'Tab') setOpen(null);
  };

  return (
    <div className="navmenu" ref={rootRef} onPointerEnter={onEnter} onPointerLeave={onLeave}>
      <button
        ref={buttonRef}
        type="button"
        className="navlink navmenu__button"
        aria-current={current ? 'page' : undefined}
        aria-haspopup="menu"
        aria-expanded={Boolean(open)}
        aria-controls={menuId}
        onClick={onPress}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && !open) {
            e.preventDefault();
            setOpen('press');
          }
        }}
      >
        {label}
        <span className="navmenu__chev" data-open={Boolean(open)} aria-hidden="true">
          <IconChevron dir="down" size={12} />
        </span>
      </button>

      {open && (
        <div className="navmenu__pop" id={menuId} role="menu" aria-label={label} ref={listRef} onKeyDown={onMenuKey}>
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              className="navmenu__item"
              data-current={page === item.id}
              aria-current={page === item.id ? 'page' : undefined}
              onClick={() => {
                setOpen(null);
                onPick(item.id);
              }}
            >
              <span className="navmenu__label">{item.label}</span>
              <span className="navmenu__note">{item.note}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
