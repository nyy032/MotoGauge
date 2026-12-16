import React from 'react';
import { AlertTriangle, Award, RefreshCw, ShieldCheck, X } from 'lucide-react';
import type { LanguageCode } from '../types/models';
import { translate } from '../i18n/i18n';
import { useAccessibleModal } from '../hooks/useAccessibleModal';
import { isRewardedMockAllowed } from '../services/adMobService';

export const AdMobBottomBanner: React.FC<{ lang: LanguageCode }> = ({ lang }) => {
  return (
    <div className="admob-banner-slot" data-testid="admob-bottom-banner" role="complementary" aria-label="Advertisement">
      <span className="ad-badge">AD</span>
      <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--md-text-muted)' }}>
        {translate(lang, 'ads.bannerLabel')}
      </span>
    </div>
  );
};

interface InterstitialModalProps {
  open: boolean;
  lang: LanguageCode;
  countToday: number;
  onClose: () => void;
}

export const InterstitialAdModal: React.FC<InterstitialModalProps> = ({
  open,
  lang,
  countToday,
  onClose,
}) => {
  const modalRef = useAccessibleModal(open, onClose);
  if (!open) return null;
  return (
    <div className="modal-overlay" role="dialog" aria-modal="true" data-testid="interstitial-ad-modal">
      <div ref={modalRef} className="modal-card" tabIndex={-1} style={{ textAlign: 'center' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span className="ad-badge">AD</span>
          <button type="button" className="btn btn-ghost" onClick={onClose} aria-label={translate(lang, 'ads.closeAd')}>
            <X size={18} />
          </button>
        </div>
        <div style={{ padding: '16px 8px' }}>
          <ShieldCheck size={42} color="#e68a2e" style={{ marginBottom: 12 }} />
          <h3 style={{ margin: '0 0 8px', fontSize: 17 }}>{translate(lang, 'ads.interstitialTitle')}</h3>
          <p style={{ margin: '0 0 12px', fontSize: 13.5, color: 'var(--md-text-secondary)' }}>
            {translate(lang, 'ads.interstitialDesc')}
          </p>
          <div className="chip-row" style={{ justifyContent: 'center' }}>
            <span className="chip mono">{countToday} / 2</span>
          </div>
        </div>
        <button type="button" className="btn btn-secondary btn-full" onClick={onClose} data-testid="close-interstitial-btn">
          {translate(lang, 'ads.closeAd')}
        </button>
      </div>
    </div>
  );
};

interface RewardedModalProps {
  open: boolean;
  lang: LanguageCode;
  rewardLabel: string;
  durationLabel: string;
  errorText?: string | null;
  busy?: boolean;
  onClaim: () => void;
  onRetry?: () => void;
  onCancel: () => void;
}

export const RewardedAdModal: React.FC<RewardedModalProps> = ({
  open,
  lang,
  rewardLabel,
  durationLabel,
  errorText,
  busy = false,
  onClaim,
  onRetry,
  onCancel,
}) => {
  const modalRef = useAccessibleModal(open, onCancel);
  if (!open) return null;
  const mockAllowed = isRewardedMockAllowed();
  const hasError = Boolean(errorText);

  return (
    <div className="modal-overlay" role="dialog" aria-modal="true" data-testid="rewarded-ad-modal">
      <div ref={modalRef} className="modal-card" tabIndex={-1} style={{ textAlign: 'center' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span className="ad-badge">AD</span>
          <button type="button" className="btn btn-ghost" onClick={onCancel} aria-label={translate(lang, 'common.close')}>
            <X size={18} />
          </button>
        </div>

        <div style={{ padding: '10px 6px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
          {hasError ? (
            <AlertTriangle size={40} color="var(--md-amber)" />
          ) : (
            <Award size={44} color="#e68a2e" />
          )}
          <h3 style={{ margin: 0, fontSize: 17 }}>{translate(lang, 'ads.rewardedTitle')}</h3>
          <p style={{ margin: 0, fontSize: 14, color: 'var(--md-text-primary)', fontWeight: 600 }}>{rewardLabel}</p>
          <span className="chip brand" data-testid="rewarded-duration-badge">
            {durationLabel}
          </span>

          {hasError ? (
            <div
              className="disclaimer-box"
              style={{ width: '100%', textAlign: 'left', marginTop: 4 }}
              data-testid="rewarded-error-box"
            >
              <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{errorText}</span>
            </div>
          ) : (
            <>
              <p style={{ margin: 0, fontSize: 13.5, color: 'var(--md-text-secondary)' }}>
                {translate(lang, 'ads.rewardedDesc')}
              </p>
              {mockAllowed && (
                <p style={{ margin: 0, fontSize: 11.5, color: 'var(--md-text-muted)' }}>
                  {translate(lang, 'ads.rewardedPreviewNotice')}
                </p>
              )}
            </>
          )}
        </div>

        <div style={{ display: 'flex', gap: 10 }}>
          <button type="button" className="btn btn-secondary" style={{ flex: 1 }} onClick={onCancel}>
            {translate(lang, 'common.cancel')}
          </button>
          {hasError ? (
            <button
              type="button"
              className="btn btn-primary"
              style={{ flex: 2 }}
              disabled={busy}
              onClick={onRetry ?? onClaim}
              data-testid="retry-reward-btn"
            >
              <RefreshCw size={15} />
              {translate(lang, 'ads.rewardedRetry')}
            </button>
          ) : (
            mockAllowed && (
              <button
                type="button"
                className="btn btn-primary"
                style={{ flex: 2 }}
                disabled={busy}
                onClick={onClaim}
                data-testid="claim-reward-btn"
              >
                {translate(lang, 'ads.rewardedClaim')}
              </button>
            )
          )}
        </div>
      </div>
    </div>
  );
};
