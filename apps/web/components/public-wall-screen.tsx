'use client';
import { useLocale } from './locale-provider';
import { frontendCapabilities } from '../lib/frontend-capabilities';

import { SignInOptions } from './sign-in-options';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  PublicWallApiError,
  publicWallApi,
  type PublicWall,
} from '../lib/public-wall-api';
import {
  WallClaimApiError,
  wallClaimApi,
  type ReadyAutographChoice,
} from '../lib/wall-claim-api';
import {
  FirstUseActionNotice,
  needsFirstUseConfirmation,
} from './first-use-action-notice';
import { FirstUseGate } from './first-use-gate';
import { ReadyAutographPicker } from './ready-autograph-picker';
import { WallPlacementHistory } from './placement-history';
import { WallSlot } from './wall-slot';
import { TakeoverStart } from './takeover-start';
import { WallInvite } from './wall-invite';
import { WallCountdown } from './wall-countdown';
import { Icon } from './ui-icon';
import { CobaltSignature } from './cobalt-signature';
import { ShareControls } from './share-controls';
import { wallDesignPresentation } from '../lib/wall-design-presentation';
import styles from '../app/walls/[id]/page.module.css';

type AuthState = 'checking' | 'anonymous' | 'authenticated' | 'unavailable';
type ClaimPhase = 'idle' | 'claiming' | 'success' | 'conflict' | 'error';

function potentiallyClaimable(wall: PublicWall, now: number): boolean {
  return (
    wall.status === 'live' &&
    (wall.startAt === null || new Date(wall.startAt).getTime() <= now) &&
    (wall.endAt === null || new Date(wall.endAt).getTime() > now)
  );
}

function wallNotice(wall: PublicWall, now: number) {
  if (wall.status === 'scheduled') return 'Claims have not started yet.';
  if (wall.status === 'paused')
    return 'This Wall is paused. Existing autographs remain visible.';
  if (wall.status === 'ended')
    return 'This Wall has ended. Existing autographs remain visible.';
  if (wall.startAt && new Date(wall.startAt).getTime() > now)
    return 'Claims have not started yet.';
  if (wall.endAt && new Date(wall.endAt).getTime() <= now)
    return 'Claims have ended.';
  return 'Empty slots may be claimed once the server confirms availability.';
}

export function PublicWallScreen({
  initialWall,
  apiOrigin,
}: {
  initialWall: PublicWall;
  apiOrigin: string;
}) {
  const { t, locale } = useLocale();

  const [wall, setWall] = useState(initialWall);
  const serverClock = useRef({
    time: initialWall.serverNow
      ? Date.parse(initialWall.serverNow)
      : Date.now(),
    receivedAt: 0,
  });
  const [now, setNow] = useState(serverClock.current.time);
  const applyWall = useCallback((updated: PublicWall) => {
    setWall((current) => {
      if (
        current.serverNow &&
        updated.serverNow &&
        Date.parse(updated.serverNow) < Date.parse(current.serverNow)
      )
        return current;
      return updated;
    });
    if (updated.serverNow) {
      const time = Date.parse(updated.serverNow);
      if (time >= serverClock.current.time) {
        serverClock.current = { time, receivedAt: performance.now() };
        setNow(time);
      }
    }
  }, []);
  const [auth, setAuth] = useState<AuthState>('checking');
  const [authRetry, setAuthRetry] = useState(0);
  const [readyRetry, setReadyRetry] = useState(0);
  const [ready, setReady] = useState<ReadyAutographChoice[] | null>(null);
  const [readyError, setReadyError] = useState(false);
  const [selectedId, setSelectedId] = useState('');
  const [targetSlotId, setTargetSlotId] = useState<string | null>(null);
  const [claimUsed, setClaimUsed] = useState(false);
  const [confirmedPlacementId, setConfirmedPlacementId] = useState<string>();
  const [claimsUnavailable, setClaimsUnavailable] = useState(false);
  const [phase, setPhase] = useState<ClaimPhase>('idle');
  const [message, setMessage] = useState('');
  const [legalRequired, setLegalRequired] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState(false);
  const [historyVersion, setHistoryVersion] = useState(0);
  const inFlight = useRef(false);
  const requestController = useRef<AbortController | null>(null);

  const loadReady = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const items = await wallClaimApi(apiOrigin).readyAutographs(signal);
        if (signal?.aborted) return;
        setReady(items);
        setReadyError(false);
        setSelectedId((current) =>
          items.some((item) => item.id === current)
            ? current
            : (items[0]?.id ?? ''),
        );
      } catch (error) {
        if (!signal?.aborted) {
          setReady(null);
          setSelectedId('');
          if (error instanceof WallClaimApiError && error.status === 401) {
            setAuth('anonymous');
          } else setReadyError(true);
        }
      }
    },
    [apiOrigin],
  );

  useEffect(() => {
    const controller = new AbortController();
    wallClaimApi(apiOrigin)
      .session(controller.signal)
      .then(async (state) => {
        if (controller.signal.aborted) return;
        setAuth(state);
        if (state === 'authenticated') await loadReady(controller.signal);
      })
      .catch(() => {
        if (!controller.signal.aborted) setAuth('unavailable');
      });
    return () => controller.abort();
  }, [apiOrigin, loadReady, authRetry, readyRetry]);

  useEffect(() => () => requestController.current?.abort(), []);
  useEffect(() => {
    serverClock.current.receivedAt = performance.now();
    const timer = setInterval(
      () =>
        setNow(
          serverClock.current.time +
            performance.now() -
            serverClock.current.receivedAt,
        ),
      1000,
    );
    return () => clearInterval(timer);
  }, []);
  const confirmationRef = useRef<HTMLHeadingElement>(null);
  const focusConfirmation = useCallback(
    () => confirmationRef.current?.focus(),
    [],
  );
  useEffect(() => {
    confirmationRef.current?.focus();
  }, [targetSlotId]);

  const refreshWall = useCallback(async () => {
    setRefreshing(true);
    setRefreshError(false);
    setHistoryVersion((version) => version + 1);
    try {
      const updated = await publicWallApi(apiOrigin).get(wall.id);
      applyWall(updated);
      return true;
    } catch (error) {
      setRefreshError(true);
      if (error instanceof PublicWallApiError && error.status === 404)
        setClaimsUnavailable(true);
      return false;
    } finally {
      setRefreshing(false);
    }
  }, [apiOrigin, wall.id, applyWall]);

  useEffect(() => {
    const controller = new AbortController();
    let loading = false;
    const poll = async () => {
      if (loading || document.visibilityState === 'hidden') return;
      loading = true;
      try {
        const updated = await publicWallApi(apiOrigin).get(
          wall.id,
          controller.signal,
        );
        if (!controller.signal.aborted) applyWall(updated);
      } catch {
        // Keep the last server hold until a successful refresh confirms release.
      } finally {
        loading = false;
      }
    };
    const timer = setInterval(() => void poll(), 5000);
    document.addEventListener('visibilitychange', poll);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', poll);
    };
  }, [apiOrigin, wall.id, applyWall]);

  const claim = async () => {
    if (inFlight.current || !targetSlotId || !selectedId || claimUsed) return;
    inFlight.current = true;
    const controller = new AbortController();
    requestController.current = controller;
    setLegalRequired(false);
    setPhase('claiming');
    setMessage('Claiming this slot…');
    try {
      const result = await wallClaimApi(apiOrigin).claim(
        wall.id,
        targetSlotId,
        selectedId,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setClaimUsed(true);
      setTargetSlotId(null);
      setPhase('success');
      setConfirmedPlacementId(result.placement?.id);
      setMessage('Your autograph is on the Wall.');
      await refreshWall();
    } catch (error) {
      if (controller.signal.aborted) return;
      setPhase('conflict');
      if (error instanceof WallClaimApiError) {
        if (needsFirstUseConfirmation(error)) {
          setLegalRequired(true);
          setMessage('');
        } else if (error.code === 'SLOT_OCCUPIED') {
          setMessage(
            'Someone claimed this slot first. The Wall has been refreshed.',
          );
          setTargetSlotId(null);
          await refreshWall();
        } else if (error.code === 'FREE_CLAIM_ALREADY_USED') {
          setClaimUsed(true);
          setTargetSlotId(null);
          setMessage('Your one free claim on this Wall has already been used.');
        } else if (error.code === 'WALL_NOT_CLAIMABLE') {
          setClaimsUnavailable(true);
          setTargetSlotId(null);
          setMessage('This Wall is no longer available for free claims.');
          await refreshWall();
        } else if (
          error.code === 'AUTOGRAPH_NOT_FOUND' ||
          error.code === 'AUTOGRAPH_NOT_READY' ||
          error.code === 'AUTOGRAPH_EVIDENCE_INCONSISTENT'
        ) {
          setTargetSlotId(null);
          setMessage(
            'That autograph is no longer ready. Choose another ready autograph.',
          );
          await loadReady(controller.signal);
        } else if (
          ['WALL_NOT_FOUND', 'SLOT_NOT_FOUND', 'SLOT_NOT_IN_WALL'].includes(
            error.code,
          )
        ) {
          setTargetSlotId(null);
          setMessage(
            'This Wall or slot is no longer available. Refresh the Wall to choose an available slot.',
          );
          await refreshWall();
        } else if (error.status === 401) {
          setAuth('anonymous');
          setMessage('Your session expired. Sign in to continue.');
        } else {
          setPhase('error');
          setMessage(
            'Could not confirm the claim. Retry the same request safely.',
          );
        }
      } else {
        setPhase('error');
        setMessage(
          'Could not confirm the claim. Retry the same request safely.',
        );
      }
    } finally {
      inFlight.current = false;
      if (requestController.current === controller)
        requestController.current = null;
    }
  };

  const canClaim =
    potentiallyClaimable(wall, now) && !claimsUnavailable && !claimUsed;
  const selected = ready?.find((item) => item.id === selectedId);
  const target = wall.slots.find((slot) => slot.id === targetSlotId);
  const wallPath = `/walls/${wall.id}`;
  const studioPath = `/autograph/create?wall=${wall.id}`;
  const occupiedCount = wall.slots.filter((slot) => slot.occupied).length;
  const confirmedPlacementVisible = wall.slots.some(
    (slot) =>
      confirmedPlacementId !== undefined &&
      slot.currentPlacement?.id === confirmedPlacementId,
  );
  const showChoosePlace =
    canClaim &&
    occupiedCount < wall.slotCount &&
    (auth === 'anonymous' || Boolean(ready?.length));
  const dismissSlot = (id: string) => {
    setTargetSlotId(null);
    document.getElementById(`slot-action-${id}`)?.focus();
  };

  const wallStyle = wall.appearance?.style;
  const designAction = showChoosePlace
    ? '#slots-heading'
    : canClaim &&
        occupiedCount < wall.slotCount &&
        auth === 'authenticated' &&
        ready?.length === 0
      ? studioPath
      : null;
  return (
    <main className={styles.page} {...wallDesignPresentation(wallStyle)}>
      {!wallStyle && wall.appearance?.coverDataUrl && (
        <img
          className={styles.cover}
          src={wall.appearance.coverDataUrl}
          alt={t('Wall cover')}
        />
      )}
      <header
        className={styles.header}
        data-custom-cover={
          !wallStyle && wall.appearance?.coverDataUrl ? '' : undefined
        }
      >
        {wallStyle && wall.appearance?.coverDataUrl && (
          <img
            className={styles.designCover}
            src={wall.appearance.coverDataUrl}
            alt=""
          />
        )}
        {!wallStyle && !wall.appearance?.coverDataUrl && <CobaltSignature />}
        <div className={styles.wallIdentity}>
          {wall.appearance?.avatarDataUrl && (
            <img
              className={styles.ownerAvatar}
              src={wall.appearance.avatarDataUrl}
              alt={t('Wall owner avatar')}
            />
          )}
          {wallStyle?.event && (
            <p className={styles.designEvent}>{wallStyle.event}</p>
          )}
          <h1>
            {wall.appearance?.title ||
              t("{name}'s Wall", { name: wall.creator.displayName })}
          </h1>
          {wall.appearance?.description && <p>{wall.appearance.description}</p>}
          {wallStyle && designAction && (
            <a className={styles.designAction} href={designAction}>
              {wallStyle.actionLabel || t('Find a place')}
            </a>
          )}
          <p className={styles.state}>
            {t('Wall status: ')}
            <strong>{t(wall.status)}</strong>
          </p>
          {!canClaim && <p>{t(wallNotice(wall, now))}</p>}
          <WallCountdown
            startAt={wall.startAt}
            endAt={wall.endAt}
            status={wall.status}
          />
          {wall.startAt && (
            <p>
              {t('Starts: ')}
              {new Date(wall.startAt).toLocaleString(
                locale === 'ru' ? 'ru-RU' : 'en-US',
                { timeZone: 'UTC' },
              ) + ' UTC'}
            </p>
          )}
          {wall.endAt && (
            <p>
              {t('Ends: ')}
              {new Date(wall.endAt).toLocaleString(
                locale === 'ru' ? 'ru-RU' : 'en-US',
                { timeZone: 'UTC' },
              ) + ' UTC'}
            </p>
          )}
          <div className={styles.wallTools}>
            <a href={`/creators/${encodeURIComponent(wall.creator.slug)}`}>
              {t('View creator')}
            </a>
            {auth === 'authenticated' && (
              <a href="/me/placements">{t('View your placement history')}</a>
            )}
            <button
              type="button"
              onClick={() => void refreshWall()}
              disabled={refreshing}
            >
              <Icon name="history" size={16} />
              {refreshing ? t('Refreshing…') : t('Refresh Wall')}
            </button>
          </div>
          {refreshError && (
            <p role="alert">
              {t('The Wall could not be refreshed. Try again.')}
            </p>
          )}
        </div>
      </header>

      {canClaim && auth === 'checking' && (
        <p role="status">{t('Checking sign-in…')}</p>
      )}
      {canClaim && auth === 'unavailable' && (
        <section>
          <p role="alert">{t('Sign-in is temporarily unavailable.')}</p>
          <button
            type="button"
            onClick={() => {
              setAuth('checking');
              setAuthRetry((value) => value + 1);
            }}
          >
            {t('Retry sign-in check')}
          </button>
        </section>
      )}
      {canClaim &&
        auth === 'authenticated' &&
        ready === null &&
        !readyError && (
          <p role="status">{t('Loading your ready autographs…')}</p>
        )}
      {canClaim && auth === 'authenticated' && readyError && (
        <section>
          <p role="alert">
            {t(
              'Your ready autographs could not be loaded. Check your connection and retry.',
            )}
          </p>
          <button
            type="button"
            onClick={() => {
              setReadyError(false);
              setReady(null);
              setReadyRetry((value) => value + 1);
            }}
          >
            {t('Retry ready autographs')}
          </button>
        </section>
      )}
      {canClaim && auth === 'authenticated' && ready?.length === 0 && (
        <section className={styles.panel}>
          <h2>{t('Create an autograph first')}</h2>
          <p>
            {t(
              'You need a moderated, ready digital autograph to claim a Slot.',
            )}
          </p>
          <div className={styles.actions}>
            <a className="primaryLink" href={studioPath}>
              {t('Create your digital autograph')}
            </a>
            <a href={`/me/autographs?wall=${wall.id}`}>
              {t('Check moderation status')}
            </a>
          </div>
        </section>
      )}
      {canClaim && auth === 'authenticated' && ready && ready.length > 0 && (
        <ReadyAutographPicker
          choices={ready}
          selectedId={selectedId}
          onSelect={setSelectedId}
          apiOrigin={apiOrigin}
        />
      )}

      {canClaim && target && !target.occupied && auth === 'anonymous' && (
        <section className={styles.panel} aria-labelledby="sign-in-heading">
          <h2 id="sign-in-heading" ref={confirmationRef} tabIndex={-1}>
            {t('Sign in to claim Slot ')}
            {target.position + 1}
          </h2>
          <SignInOptions apiOrigin={apiOrigin} returnTo={wallPath} />
          <button
            className={styles.dismiss}
            type="button"
            onClick={() => dismissSlot(target.id)}
          >
            {t('Back to places')}
          </button>
        </section>
      )}

      {canClaim &&
        target &&
        !target.occupied &&
        auth === 'authenticated' &&
        selected && (
          <FirstUseGate apiOrigin={apiOrigin} onReady={focusConfirmation}>
            <section className={styles.panel} aria-labelledby="confirm-heading">
              <h2 id="confirm-heading" ref={confirmationRef} tabIndex={-1}>
                {t('Confirm your free claim')}
              </h2>
              <p>
                {t('Wall: ')}
                {wall.creator.displayName}
              </p>
              <p>
                {t('Slot: ')}
                {target.position + 1}
              </p>
              <p>
                {t('Autograph: ')}
                {selected.source === 'canvas' ? t('Drawn') : t('Photo')}{' '}
                {t('autograph')}
              </p>
              <p>
                {t(
                  'You can use the free claim once on this Wall. If your autograph is later displaced, the free claim is not restored.',
                )}
              </p>
              <div className={styles.actions}>
                <button
                  type="button"
                  onClick={() => void claim()}
                  disabled={phase === 'claiming' || refreshing}
                >
                  {phase === 'claiming'
                    ? t('Claiming…')
                    : phase === 'error'
                      ? t('Retry same claim')
                      : t('Confirm free claim')}
                </button>
                <button
                  type="button"
                  onClick={() => dismissSlot(target.id)}
                  disabled={phase === 'claiming' || refreshing}
                >
                  {t('Cancel')}
                </button>
              </div>
            </section>
          </FirstUseGate>
        )}

      {legalRequired && (
        <div role="alert">
          <FirstUseActionNotice returnTo={`/walls/${wall.id}`} />
        </div>
      )}
      {message && (
        <p
          role={phase === 'conflict' || phase === 'error' ? 'alert' : 'status'}
          aria-live="polite"
          className={styles.message}
        >
          {t(message)}
        </p>
      )}
      <div className={styles.wallLayout}>
        <aside className={styles.wallSummary} aria-label={t('Wall overview')}>
          <p>{t('Places occupied')}</p>
          <strong>
            {occupiedCount}{' '}
            <span>{t('of {total}', { total: String(wall.slotCount) })}</span>
          </strong>
          <meter
            className={styles.occupancy}
            aria-label={t('Places occupied')}
            value={occupiedCount}
            min={0}
            max={wall.slotCount}
          />
          <div className={styles.segments} aria-hidden="true">
            {wall.slots.map((slot, index) => (
              <span
                key={slot.id}
                data-filled={index < occupiedCount ? '' : undefined}
                data-arrived={
                  confirmedPlacementVisible && index === occupiedCount - 1
                    ? ''
                    : undefined
                }
              />
            ))}
          </div>
          {showChoosePlace && !wallStyle && (
            <a className={styles.choose} href="#slots-heading">
              {t('Find a place')} <Icon name="down" size={18} />
            </a>
          )}
        </aside>
        <section aria-labelledby="slots-heading">
          <h2 id="slots-heading" className={styles.placesHeading} tabIndex={-1}>
            {t('Slots')}
          </h2>
          {canClaim &&
            auth === 'anonymous' &&
            occupiedCount < wall.slotCount && (
              <p className={styles.slotIntro}>
                {t(
                  'Choose an empty place to sign in. You’ll need an approved autograph to place it for free.',
                )}
              </p>
            )}
          {occupiedCount > 0 && !frontendCapabilities.paidTakeover && (
            <p className={styles.slotIntro}>
              {t('Paid takeover is not available yet.')}
            </p>
          )}
          <ol className={styles.grid}>
            {wall.slots.map((slot) => {
              const actionLabel =
                !canClaim || slot.occupied
                  ? undefined
                  : auth === 'anonymous'
                    ? 'Sign in to claim'
                    : auth === 'authenticated' && ready?.length
                      ? 'Claim this slot'
                      : undefined;
              return (
                <WallSlot
                  key={slot.id}
                  slot={slot}
                  apiOrigin={apiOrigin}
                  design={wallStyle}
                  now={now}
                  paidAction={
                    slot.occupied &&
                    frontendCapabilities.paidTakeover &&
                    auth === 'authenticated' &&
                    selected &&
                    potentiallyClaimable(wall, now) ? (
                      <TakeoverStart
                        key={`${apiOrigin}:${wall.id}:${slot.id}`}
                        apiOrigin={apiOrigin}
                        wallId={wall.id}
                        slotId={slot.id}
                        autographId={selected.id}
                        reserved={Boolean(slot.reservationExpiresAt)}
                        protectedUntil={Boolean(
                          slot.takeoverAvailableAt &&
                          Date.parse(slot.takeoverAvailableAt) > now,
                        )}
                        now={now}
                        onReserved={() => void refreshWall()}
                      />
                    ) : undefined
                  }
                  actionLabel={actionLabel}
                  selected={Boolean(target?.id === slot.id && !slot.occupied)}
                  arrived={
                    confirmedPlacementId !== undefined &&
                    slot.currentPlacement?.id === confirmedPlacementId
                  }
                  actionDisabled={phase === 'claiming' || refreshing}
                  onAction={() => {
                    setTargetSlotId(slot.id);
                    setPhase('idle');
                    setMessage('');
                  }}
                />
              );
            })}
          </ol>
        </section>
      </div>

      <WallInvite
        wallId={wall.id}
        title={
          wall.appearance?.title ||
          t("{name}'s Wall", { name: wall.creator.displayName })
        }
        apiOrigin={apiOrigin}
      />
      <WallPlacementHistory
        wallId={wall.id}
        apiOrigin={apiOrigin}
        refreshVersion={historyVersion}
      />
      <ShareControls
        apiOrigin={apiOrigin}
        wallId={wall.id}
        slots={wall.slots}
      />
    </main>
  );
}
