import { Body1, Button, Caption1, Spinner, Title1, makeStyles } from '@fluentui/react-components';
import { ErrorCircleRegular } from '@fluentui/react-icons';
import { useEffect, useState, type ReactElement } from 'react';

import { BrandMark } from './BrandMark';

const AUTO_SIGN_OUT_SECONDS = 10;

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
  },
  brand: { display: 'flex', alignItems: 'center', gap: '10px' },
  brandTitle: { color: '#FFFFFF', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '18px', fontWeight: 700 },
  panel: { flex: 1, display: 'grid', placeItems: 'center', padding: '40px 20px' },
  card: {
    boxSizing: 'border-box', width: '100%', maxWidth: '420px', display: 'grid', gap: '14px', justifyItems: 'center',
    padding: '40px 36px', textAlign: 'center', backgroundColor: '#FFFFFF', border: '1px solid #DFE5EE',
    borderRadius: '16px', boxShadow: '0 8px 30px rgba(13, 27, 62, 0.12)',
  },
  errorMark: {
    width: '52px', height: '52px', display: 'grid', placeItems: 'center', color: '#C7372F',
    backgroundColor: '#FDF3F2', border: '1px solid rgba(199, 55, 47, 0.28)', borderRadius: '50%',
  },
  eyebrow: {
    color: '#C7372F', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '10px', fontWeight: 700,
    letterSpacing: '0.7px', textTransform: 'uppercase',
  },
  title: { color: '#0D1B3E', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '22px', fontWeight: 700 },
  body: { color: '#3D4F6F', fontSize: '13px', lineHeight: '20px' },
});

export type AccessState = 'resolving' | 'unavailable' | 'no_market_access';

interface AccessScreenProps {
  state: AccessState;
  onSignOut: () => void;
}

const MESSAGES: Record<Exclude<AccessState, 'resolving'>, { eyebrow: string; body: string }> = {
  unavailable: {
    eyebrow: 'Access check unavailable',
    body: 'We could not confirm your market access right now. Sign in again in a few minutes, or contact your CoS AI access administrator if this persists.',
  },
  no_market_access: {
    eyebrow: 'No market access',
    body: 'Your account has no Cost of Sales market assignment. Ask your CoS AI access administrator to assign a profile before using the workspace.',
  },
};

/** Fail-closed surface shown while, or when, the caller's governed market scope cannot be used. */
export function AccessScreen({ state, onSignOut }: AccessScreenProps): ReactElement {
  const styles = useStyles();
  const [secondsRemaining, setSecondsRemaining] = useState(AUTO_SIGN_OUT_SECONDS);

  useEffect(() => {
    if (state === 'resolving') {
      return;
    }

    setSecondsRemaining(AUTO_SIGN_OUT_SECONDS);
    const interval = window.setInterval(() => {
      setSecondsRemaining((previous) => Math.max(previous - 1, 0));
    }, 1000);
    const timeout = window.setTimeout(() => onSignOut(), AUTO_SIGN_OUT_SECONDS * 1000);

    return () => {
      window.clearInterval(interval);
      window.clearTimeout(timeout);
    };
  }, [state, onSignOut]);

  return (
    <div className={styles.application}>
      <header className={styles.masthead}>
        <div className={styles.brand}><BrandMark size={28} tone="mono" /><Title1 className={styles.brandTitle}>CoS AI</Title1></div>
      </header>
      <main className={styles.panel}>
        {state === 'resolving' ? (
          <div className={styles.card} aria-busy="true">
            <BrandMark size={48} />
            <Spinner label="Confirming your market access…" labelPosition="below" />
          </div>
        ) : (
          <div className={styles.card} role="alert">
            <span className={styles.errorMark} aria-hidden="true"><ErrorCircleRegular fontSize={26} /></span>
            <Caption1 className={styles.eyebrow}>{MESSAGES[state].eyebrow}</Caption1>
            <Title1 as="h1" className={styles.title}>CoS AI</Title1>
            <Body1 as="p" className={styles.body}>{MESSAGES[state].body}</Body1>
            <Caption1>
              You will be signed out and redirected to the sign-in page in {secondsRemaining}{' '}
              second{secondsRemaining === 1 ? '' : 's'}.
            </Caption1>
            <Button appearance="primary" onClick={onSignOut}>Sign out now</Button>
          </div>
        )}
      </main>
    </div>
  );
}
