import { Body1, Button, Caption1, Spinner, Title1, makeStyles, mergeClasses } from '@fluentui/react-components';
import {
  ArrowRightRegular,
  ChartMultipleRegular,
  ErrorCircleRegular,
  EyeTrackingRegular,
  LockClosedRegular,
  ShieldCheckmarkRegular,
} from '@fluentui/react-icons';
import type { ReactElement } from 'react';

import { BrandMark } from './BrandMark';

const useStyles = makeStyles({
  application: {
    minHeight: '100vh', display: 'flex', flexDirection: 'column', color: '#0D1B3E',
    fontFamily: 'DM Sans, sans-serif', backgroundColor: '#F4F7FB',
  },
  masthead: {
    minHeight: '60px', display: 'flex', alignItems: 'center', gap: '18px', padding: '0 36px',
    color: '#FFFFFF', backgroundColor: '#0D1B6F',
    backgroundImage: 'linear-gradient(135deg, #0D1B6F 0%, #0A1455 50%, #081040 100%)',
    borderBottom: '1px solid rgba(0, 149, 218, 0.22)', boxShadow: '0 4px 20px rgba(13, 27, 111, 0.25)',
    '@media (max-width: 600px)': { padding: '0 20px' },
  },
  brand: { display: 'flex', alignItems: 'center', gap: '10px' },
  brandTitle: { color: '#FFFFFF', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '18px', fontWeight: 700 },
  content: {
    flex: 1, display: 'grid', gridTemplateColumns: 'minmax(0, 1.1fr) minmax(0, 1fr)',
    '@media (max-width: 900px)': { gridTemplateColumns: '1fr' },
  },
  showcase: {
    position: 'relative', display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: '28px',
    padding: '64px 64px', overflow: 'hidden', color: '#FFFFFF', backgroundColor: '#0D1B6F',
    backgroundImage: 'linear-gradient(160deg, #0D1B6F 0%, #0A1455 55%, #081040 100%), radial-gradient(ellipse 60% 60% at 85% 15%, rgba(0, 149, 218, 0.28) 0%, transparent 60%)',
    '@media (max-width: 900px)': { padding: '48px 32px 40px' },
  },
  showcaseEyebrow: {
    color: '#7DD3FC', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '11px', fontWeight: 700,
    letterSpacing: '0.8px', textTransform: 'uppercase',
  },
  showcaseTitle: {
    maxWidth: '460px', marginTop: '10px', color: '#FFFFFF', fontFamily: 'Bricolage Grotesque, sans-serif',
    fontSize: '32px', fontWeight: 700, lineHeight: '40px',
  },
  showcaseBody: {
    maxWidth: '420px', marginTop: '12px', color: 'rgba(255, 255, 255, 0.72)', fontSize: '14px', lineHeight: '22px',
  },
  featureList: { display: 'grid', gap: '16px', marginTop: '18px' },
  featureRow: { display: 'flex', alignItems: 'flex-start', gap: '12px' },
  featureIcon: {
    width: '32px', height: '32px', flexShrink: 0, display: 'grid', placeItems: 'center', color: '#7DD3FC',
    backgroundColor: 'rgba(125, 211, 252, 0.12)', border: '1px solid rgba(125, 211, 252, 0.3)', borderRadius: '9px',
  },
  featureText: { color: 'rgba(255, 255, 255, 0.82)', fontSize: '13px', lineHeight: '19px' },
  featureTitle: { display: 'block', marginBottom: '2px', color: '#FFFFFF', fontWeight: 700 },
  panel: {
    display: 'grid', placeItems: 'center', padding: '40px 20px',
    backgroundImage: 'radial-gradient(ellipse 70% 60% at 80% 90%, rgba(0, 149, 218, 0.05) 0%, transparent 55%)',
  },
  card: {
    boxSizing: 'border-box', width: '100%', maxWidth: '400px', display: 'grid', gap: '16px',
    padding: '40px 36px', backgroundColor: '#FFFFFF', border: '1px solid #DFE5EE',
    borderRadius: '16px', boxShadow: '0 8px 30px rgba(13, 27, 62, 0.12)', textAlign: 'center',
    justifyItems: 'center',
  },
  cardMark: {
    width: '52px', height: '52px', display: 'grid', placeItems: 'center', color: '#FFFFFF',
    backgroundColor: '#0D1B6F', backgroundImage: 'linear-gradient(135deg, #0D1B6F 0%, #0A1455 50%, #081040 100%)',
    border: '1px solid rgba(125, 211, 252, 0.7)', borderRadius: '50%',
    fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '15px', fontWeight: 700,
    boxShadow: '0 4px 16px rgba(13, 27, 111, 0.3)',
  },
  cardHeader: { display: 'flex', alignItems: 'center', gap: '14px' },
  eyebrow: {
    color: '#0095DA', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '10px', fontWeight: 700,
    letterSpacing: '0.7px', textTransform: 'uppercase',
  },
  title: { color: '#0D1B3E', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '24px', fontWeight: 700 },
  body: { color: '#3D4F6F', fontSize: '13px', lineHeight: '20px' },
  redirectNotice: {
    display: 'flex', alignItems: 'center', gap: '8px', width: '100%', boxSizing: 'border-box',
    marginTop: '2px', padding: '10px 14px', color: '#0D1B3E', backgroundColor: '#F4F7FB',
    border: '1px solid #DFE5EE', borderRadius: '10px', fontSize: '12px', lineHeight: '17px', textAlign: 'left',
  },
  redirectIcon: { flexShrink: 0, color: '#0095DA' },
  redirectText: { color: '#3D4F6F' },
  redirectHost: { color: '#0D1B3E', fontWeight: 700 },
  signInButton: {
    minWidth: '100%', minHeight: '46px', marginTop: '4px', gap: '10px', fontFamily: 'DM Sans, sans-serif',
    fontSize: '14px', fontWeight: 700,
  },
  footnote: {
    display: 'flex', alignItems: 'center', gap: '6px', marginTop: '4px', color: '#8B9BB5',
    fontFamily: 'DM Sans, sans-serif', fontSize: '11px',
  },
  errorCard: { border: '1px solid rgba(199, 55, 47, 0.3)' },
  errorMark: {
    backgroundImage: 'none', backgroundColor: '#C7372F', boxShadow: '0 4px 16px rgba(199, 55, 47, 0.3)',
  },
  errorEyebrow: { color: '#C7372F' },
});

const identityProviderHost = 'sso.pfizer.com';

export type SignInStatus = 'initializing' | 'signingIn' | 'signedOut' | 'reauthenticationRequired' | 'authUnavailable';

interface SignInScreenProps {
  status: SignInStatus;
  onSignIn: () => void;
}

export function SignInScreen({ status, onSignIn }: SignInScreenProps): ReactElement {
  const styles = useStyles();
  const isInitializing = status === 'initializing';
  const isBusy = isInitializing || status === 'signingIn';
  const isReauth = status === 'reauthenticationRequired';
  const isUnavailable = status === 'authUnavailable';

  return (
    <div className={styles.application}>
      <header className={styles.masthead}>
        <div className={styles.brand}>
          <BrandMark size={28} tone="mono" />
          <Title1 className={styles.brandTitle}>CoS AI</Title1>
        </div>
      </header>

      <main className={styles.content}>
        <section className={styles.showcase} aria-hidden="true">
          <Caption1 className={styles.showcaseEyebrow}>Cost of sales · Close analysis</Caption1>
          <Title1 as="p" className={styles.showcaseTitle}>
            Ask, investigate, and explain close variances in one workspace.
          </Title1>
          <Body1 as="p" className={styles.showcaseBody}>
            Conversational answers, anomaly detection, and market-scoped reporting for your Cost of Sales close analysis.
          </Body1>
          <div className={styles.featureList}>
            <div className={styles.featureRow}>
              <span className={styles.featureIcon}><ShieldCheckmarkRegular fontSize={17} /></span>
              <span className={styles.featureText}>
                <span className={styles.featureTitle}>Enterprise identity, verified</span>
                Access is federated through Pfizer's identity provider — no separate credentials to manage.
              </span>
            </div>
            <div className={styles.featureRow}>
              <span className={styles.featureIcon}><ChartMultipleRegular fontSize={17} /></span>
              <span className={styles.featureText}>
                <span className={styles.featureTitle}>Market-scoped insights</span>
                Every answer and report respects the markets assigned to your account.
              </span>
            </div>
            <div className={styles.featureRow}>
              <span className={styles.featureIcon}><EyeTrackingRegular fontSize={17} /></span>
              <span className={styles.featureText}>
                <span className={styles.featureTitle}>Full traceability</span>
                Trace every answer back to its source query and underlying data.
              </span>
            </div>
          </div>
        </section>

        <section className={styles.panel}>
          <div
            className={isUnavailable ? mergeClasses(styles.card, styles.errorCard) : styles.card}
            aria-busy={isBusy}
            role={isUnavailable ? 'alert' : undefined}
          >
            {isUnavailable ? (
              <>
                <div className={mergeClasses(styles.cardMark, styles.errorMark)} aria-hidden="true">
                  <ErrorCircleRegular fontSize={26} />
                </div>
                <Caption1 className={mergeClasses(styles.eyebrow, styles.errorEyebrow)}>Sign-in unavailable</Caption1>
                <Title1 as="h1" className={styles.title}>CoS AI</Title1>
              </>
            ) : (
              <div className={styles.cardHeader}>
                <BrandMark size={48} />
                <Title1 as="h1" className={styles.title}>CoS AI</Title1>
              </div>
            )}

            {isUnavailable ? (
              <Body1 as="p" className={styles.body}>
                Unable to reach Pfizer's identity provider right now. Please try again later.
              </Body1>
            ) : (
              <Body1 as="p" className={styles.body}>
                {isReauth
                  ? 'Your session has expired. Sign in again to continue where you left off.'
                  : 'Sign in with your Pfizer account.'}
              </Body1>
            )}

            {isBusy ? (
              <Spinner label={isInitializing ? 'Establishing sign-in session…' : 'Redirecting to sign-in…'} labelPosition="below" />
            ) : (
              <>
                {!isUnavailable ? (
                  <div className={styles.redirectNotice}>
                    <ArrowRightRegular className={styles.redirectIcon} fontSize={16} aria-hidden="true" />
                    <span className={styles.redirectText}>
                      You'll be redirected to <span className={styles.redirectHost}>{identityProviderHost}</span>{' '}
                      to sign in securely, then returned here automatically.
                    </span>
                  </div>
                ) : null}
                <Button
                  appearance="primary"
                  className={styles.signInButton}
                  icon={<ArrowRightRegular />}
                  iconPosition="after"
                  onClick={() => onSignIn()}
                >
                  {isReauth ? 'Sign in again' : 'Continue to sign in'}
                </Button>
              </>
            )}

            {!isUnavailable ? (
              <span className={styles.footnote}>
                <LockClosedRegular fontSize={14} aria-hidden="true" />
                Access is scoped to your assigned role.
              </span>
            ) : null}
          </div>
        </section>
      </main>
    </div>
  );
}
