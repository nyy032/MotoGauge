import { useEffect, useRef } from 'react';
import { registerBackOverlay } from '../utils/backButtonStack';

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Work 1 (U-01) & Patch 2: Accessible modal/drawer helper providing:
 * - Escape key handler (delegated to caller so dirty forms can prompt before closing)
 * - Focus trap (Tab / Shift+Tab stays inside dialog)
 * - Automatic focus restoration to the previously focused trigger element on close
 * - Registration on the centralized LIFO Android hardware/gesture back-button stack
 */
export function useAccessibleModal(open: boolean, onRequestClose: () => void) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const closeHandlerRef = useRef(onRequestClose);
  closeHandlerRef.current = onRequestClose;

  useEffect(() => {
    if (!open) return;

    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const timer = window.setTimeout(() => {
      const container = containerRef.current;
      if (!container) return;
      const focusables = container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
      if (focusables.length > 0) {
        focusables[0].focus();
      } else {
        container.focus();
      }
    }, 10);

    const onKeyDown = (e: KeyboardEvent) => {
      // Do not steal Escape if an inner higher-z-index ConfirmModal is currently open
      if (document.querySelector('[data-testid="confirm-modal"]')) {
        return;
      }

      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeHandlerRef.current();
        return;
      }

      if (e.key === 'Tab') {
        const container = containerRef.current;
        if (!container) return;
        const focusables = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey) {
          if (document.activeElement === first || !container.contains(document.activeElement)) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (document.activeElement === last || !container.contains(document.activeElement)) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    const unregisterBack = registerBackOverlay(() => closeHandlerRef.current());

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKeyDown);
      unregisterBack();
      if (previousFocusRef.current && previousFocusRef.current.isConnected) {
        previousFocusRef.current.focus();
      }
    };
  }, [open]);

  return containerRef;
}
