'use client';
import { useEffect, useRef, useState } from 'react';
import { useLocale } from './locale-provider';
import styles from './workspace.module.css';

export function AccountDeletion({
  apiOrigin,
  onDeleted,
}: {
  apiOrigin: string;
  onDeleted: () => void;
}) {
  const { t } = useLocale();
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const busy = useRef(false);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  return (
    <section className={styles.card} aria-labelledby="delete-account-heading">
      <h2 id="delete-account-heading">{t('Delete account')}</h2>
      <p>
        {t(
          'Your sign-in and public pages will be disabled immediately. Personal data and image files will then be erased. Financial and legal records required for lawful retention are kept separately.',
        )}
      </p>
      <form
        className={styles.form}
        onSubmit={async (event) => {
          event.preventDefault();
          if (!confirmed || busy.current) return;
          busy.current = true;
          setPending(true);
          setError(false);
          const c = new AbortController();
          controller.current = c;
          try {
            const response = await fetch(`${apiOrigin}/me/deletion`, {
              method: 'POST',
              credentials: 'include',
              cache: 'no-store',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ confirmed: true }),
              signal: c.signal,
            });
            if (response.status !== 202) throw Error('DELETION_UNCONFIRMED');
            const result = await response.json();
            if (
              result.status !== 'deletion_requested' ||
              typeof result.requestedAt !== 'string'
            )
              throw Error('DELETION_UNCONFIRMED');
            if (!c.signal.aborted) onDeleted();
          } catch {
            if (!c.signal.aborted) setError(true);
          } finally {
            busy.current = false;
            if (!c.signal.aborted) setPending(false);
          }
        }}
      >
        <label className={styles.deletionConfirmation}>
          <input
            type="checkbox"
            checked={confirmed}
            disabled={pending}
            onChange={(e) => setConfirmed(e.target.checked)}
          />
          <span>
            {t('I understand that account deletion cannot be undone.')}
          </span>
        </label>
        {error && (
          <p role="alert">
            {t(
              'Deletion could not be confirmed. It may already have started if the connection was interrupted. Retry or contact support if sign-in is no longer available.',
            )}
          </p>
        )}
        <button type="submit" disabled={!confirmed || pending}>
          {pending ? t('Deleting account…') : t('Delete my account')}
        </button>
      </form>
    </section>
  );
}
