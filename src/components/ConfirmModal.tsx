import React, { useEffect, useRef } from 'react';
import { AlertTriangle, HelpCircle } from 'lucide-react';
import type { LanguageCode } from '../types/models';
import { translate } from '../i18n/i18n';
import { registerBackOverlay } from '../utils/backButtonStack';

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export interface ConfirmDialogOptions {
  title?: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'warning' | 'danger' | 'default';
}

interface ConfirmModalProps {
  open: boolean;
  lang: LanguageCode;
  options: ConfirmDialogOptions | null;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * Material Design 3 in-app confirmation modal replacing native window.confirm()
 * with Escape handling, Tab focus trap, and focus restoration.
 */
export const ConfirmModal: React.FC<ConfirmModalProps> = ({
  open,
  lang,
  options,
  onConfirm,
  onCancel,
}) => {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const timer = window.setTimeout(() => {
      const focusables = cardRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
      if (focusables && focusables.length > 0) {
        focusables[0].focus();
      }
    }, 10);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
        return;
      }
      if (e.key === 'Tab' && cardRef.current) {
        const focusables = Array.from(
          cardRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey) {
          if (document.activeElement === first || !cardRef.current.contains(document.activeElement)) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (document.activeElement === last || !cardRef.current.contains(document.activeElement)) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    const unregisterBack = registerBackOverlay(onCancel);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKeyDown, true);
      unregisterBack();
      if (previousFocusRef.current && previousFocusRef.current.isConnected) {
        previousFocusRef.current.focus();
      }
    };
  }, [open, onCancel]);

  if (!open || !options) return null;

  const tone = options.tone ?? 'warning';
  const isDanger = tone === 'danger';
  const title =
    options.title ??
    (isDanger
      ? translate(lang, 'common.confirmDeleteTitle')
      : translate(lang, 'common.confirmActionTitle'));

  return (
    <div
      className="modal-overlay confirm-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-modal-title"
      data-testid="confirm-modal"
      onClick={onCancel}
    >
      <div ref={cardRef} className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {isDanger ? (
            <AlertTriangle size={20} color="#f87171" style={{ flexShrink: 0 }} />
          ) : (
            <HelpCircle size={20} color="#fbbf24" style={{ flexShrink: 0 }} />
          )}
          <h3 id="confirm-modal-title" style={{ margin: 0, fontSize: 17, color: isDanger ? 'var(--md-red)' : 'var(--md-text-primary)' }}>
            {title}
          </h3>
        </div>

        <p
          style={{
            margin: 0,
            fontSize: 14,
            lineHeight: 1.55,
            color: 'var(--md-text-secondary)',
            whiteSpace: 'pre-line',
            wordBreak: 'keep-all',
          }}
          data-testid="confirm-modal-message"
        >
          {options.message}
        </p>

        <div style={{ display: 'flex', gap: 10, marginTop: 4 }}>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ flex: 1 }}
            data-testid="confirm-modal-cancel"
            onClick={onCancel}
          >
            {options.cancelLabel ?? translate(lang, 'common.cancel')}
          </button>
          <button
            type="button"
            className={`btn ${isDanger ? 'btn-danger' : 'btn-primary'}`}
            style={{ flex: 1 }}
            data-testid="confirm-modal-ok"
            onClick={onConfirm}
          >
            {options.confirmLabel ?? translate(lang, 'common.confirm')}
          </button>
        </div>
      </div>
    </div>
  );
};
