// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { AccountDeletion } from './account-deletion';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it('requires explicit confirmation and sends no account identifier', async () => {
  const fetcher = vi.fn().mockResolvedValue(
    new Response(
      JSON.stringify({
        status: 'deletion_requested',
        requestedAt: '2026-12-18T12:00:00Z',
      }),
      { status: 202 },
    ),
  );
  vi.stubGlobal('fetch', fetcher);
  const done = vi.fn();
  render(
    <AccountDeletion apiOrigin="https://api.example.test" onDeleted={done} />,
  );
  const button = screen.getByRole('button', {
    name: 'Delete my account',
  }) as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  expect(fetcher).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(button);
  await waitFor(() => expect(done).toHaveBeenCalledTimes(1));
  expect(fetcher.mock.calls[0]).toEqual([
    'https://api.example.test/me/deletion',
    expect.objectContaining({
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      body: '{"confirmed":true}',
    }),
  ]);
});
it('does not claim success after a network interruption or an invalid response', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(Error('offline')));
  const done = vi.fn();
  render(
    <AccountDeletion apiOrigin="https://api.example.test" onDeleted={done} />,
  );
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: 'Delete my account' }));
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(done).not.toHaveBeenCalled();
});
