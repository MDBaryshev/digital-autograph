// @vitest-environment jsdom
import { it, expect, vi, afterEach } from 'vitest';
import { act, render, screen, fireEvent } from '@testing-library/react';
import { ShareControls } from './share-controls';
import { StrictMode, useLayoutEffect } from 'react';
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'share');
  Reflect.deleteProperty(navigator, 'clipboard');
});

const original = {
  apiOrigin: 'https://api.test',
  wallId: 'wall-a',
  slots: [{ id: 'slot-a', position: 0 }],
};
const create = () =>
  fireEvent.click(screen.getByRole('button', { name: 'Create share card' }));

it('waits for mount effects before accepting a create during Strict Mode replay', async () => {
  const fetcher = vi.fn<typeof fetch>(
    async () => new Response(JSON.stringify({ id: 'mounted-share' })),
  );
  vi.stubGlobal('fetch', fetcher);
  function SubmitBeforeEffects() {
    useLayoutEffect(() => {
      screen
        .getByRole('button', { name: 'Create share card' })
        .closest('form')!
        .dispatchEvent(
          new window.Event('submit', { bubbles: true, cancelable: true }),
        );
    }, []);
    return <ShareControls {...original} />;
  }
  render(
    <StrictMode>
      <SubmitBeforeEffects />
    </StrictMode>,
  );
  expect(fetcher).not.toHaveBeenCalled();
  expect(
    (
      screen.getByRole('button', {
        name: 'Create share card',
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(false);
  await act(async () => {
    create();
  });
  expect(fetcher).toHaveBeenCalledOnce();
  expect(screen.getByRole('link', { name: 'Open share card' })).toBeTruthy();
});

it.each(['complete', 'timeout'])(
  'lets detached share telemetry %s after a fast clipboard operation',
  async (outcome) => {
    vi.useFakeTimers();
    let telemetrySignal!: AbortSignal;
    let finish!: (response: Response) => void;
    const fetcher = vi.fn<typeof fetch>(async (_url, options) => {
      if (!String(_url).endsWith('/interactions'))
        return new Response(JSON.stringify({ id: 'share' }));
      telemetrySignal = options!.signal!;
      return new Promise<Response>((resolve) => {
        finish = resolve;
      });
    });
    vi.stubGlobal('fetch', fetcher);
    const copy = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: copy },
      configurable: true,
    });
    const view = render(<ShareControls {...original} />);
    await act(async () => {
      create();
    });
    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: 'Share or copy link' }),
      );
    });
    expect(copy).toHaveBeenCalledOnce();
    expect(screen.getByText('Link copied.')).toBeTruthy();
    expect(telemetrySignal.aborted).toBe(false);
    view.unmount();
    expect(telemetrySignal.aborted).toBe(false);
    if (outcome === 'complete') {
      await act(() => vi.advanceTimersByTimeAsync(1_000));
      await act(async () => {
        finish(new Response(null, { status: 204 }));
      });
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      expect(telemetrySignal.aborted).toBe(false);
    } else {
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      expect(telemetrySignal.aborted).toBe(true);
      await act(async () => {
        finish(new Response(null, { status: 204 }));
      });
    }
    expect(fetcher).toHaveBeenCalledTimes(2);
  },
);

it('resets an old link and selected slot when the Wall changes without issuing a write', async () => {
  const fetcher = vi.fn(
    async () => new Response(JSON.stringify({ id: 'old-share' })),
  );
  vi.stubGlobal('fetch', fetcher);
  const view = render(<ShareControls {...original} />);
  fireEvent.change(screen.getByLabelText('Your slot'), {
    target: { value: 'slot-a' },
  });
  await act(async () => {
    create();
  });
  expect(screen.getByText('Open share card')).toBeTruthy();
  view.rerender(
    <ShareControls
      {...original}
      wallId="wall-b"
      slots={[{ id: 'slot-b', position: 1 }]}
    />,
  );
  expect(screen.queryByText('Open share card')).toBeNull();
  expect((screen.getByLabelText('Your slot') as HTMLSelectElement).value).toBe(
    '',
  );
  expect(fetcher).toHaveBeenCalledOnce();
});

it.each(['origin', 'wall', 'unmount'])(
  'cancels a pending create after %s change and ignores its late success',
  async (change) => {
    let release!: (value: Response) => void;
    const fetcher = vi.fn<typeof fetch>(
      () =>
        new Promise<Response>((resolve) => {
          release = resolve;
        }),
    );
    vi.stubGlobal('fetch', fetcher);
    const view = render(<ShareControls {...original} />);
    await act(async () => {
      create();
    });
    if (change === 'unmount') view.unmount();
    else
      view.rerender(
        <ShareControls
          {...original}
          apiOrigin={
            change === 'origin' ? 'https://other.test' : original.apiOrigin
          }
          wallId={change === 'wall' ? 'wall-b' : original.wallId}
        />,
      );
    try {
      expect(fetcher.mock.calls[0]![1]!.signal!.aborted).toBe(true);
    } finally {
      await act(async () =>
        release(new Response(JSON.stringify({ id: 'old-share' }))),
      );
    }
    expect(screen.queryByText('Open share card')).toBeNull();
    expect(fetcher).toHaveBeenCalledOnce();
  },
);

it('serializes two submissions in one React batch without a duplicate POST', async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const fetcher = vi.fn(async () => {
    await gate;
    return new Response(JSON.stringify({ id: 'share' }));
  });
  vi.stubGlobal('fetch', fetcher);
  render(<ShareControls {...original} />);
  await act(async () => {
    const form = screen
      .getByRole('button', { name: 'Create share card' })
      .closest('form')!;
    fireEvent.submit(form);
    fireEvent.submit(form);
  });
  try {
    expect(fetcher).toHaveBeenCalledOnce();
  } finally {
    await act(async () => release());
  }
});

it('does not start a clipboard fallback after leaving the original sharing context', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ id: 'old-share' }))),
  );
  let rejectShare!: (reason: Error) => void;
  const nativeShare = vi.fn(
    () =>
      new Promise<void>((_, reject) => {
        rejectShare = reject;
      }),
  );
  const copy = vi.fn(async () => {});
  Object.defineProperty(navigator, 'share', {
    value: nativeShare,
    configurable: true,
  });
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: copy },
    configurable: true,
  });
  const view = render(<ShareControls {...original} />);
  await act(async () => {
    create();
  });
  await act(async () =>
    fireEvent.click(screen.getByRole('button', { name: 'Share or copy link' })),
  );
  expect(nativeShare).toHaveBeenCalledOnce();
  view.rerender(<ShareControls {...original} wallId="wall-b" />);
  await act(async () => rejectShare(new Error('Sharing unavailable')));
  expect(copy).not.toHaveBeenCalled();
  expect(screen.queryByText('Link copied.')).toBeNull();
});
import { cleanup } from '@testing-library/react';
it('creates a fixed-text card without arbitrary publication fields and provides a copy fallback', async () => {
  const request = vi.fn(
    async () => new Response(JSON.stringify({ id: 'public-share' })),
  );
  vi.stubGlobal('fetch', request);
  const copy = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: copy },
    configurable: true,
  });
  Object.defineProperty(navigator, 'share', {
    value: undefined,
    configurable: true,
  });
  render(
    <ShareControls
      apiOrigin="https://api.test"
      wallId="wall"
      slots={[{ id: 'slot', position: 0 }]}
    />,
  );
  fireEvent.change(screen.getByLabelText('Your slot'), {
    target: { value: 'slot' },
  });
  expect(screen.queryByLabelText('Public username (optional)')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Create share card' }));
  await screen.findByText('Open share card');
  expect(
    JSON.parse(
      (request.mock.calls[0] as unknown as [string, RequestInit])[1]
        .body as string,
    ),
  ).toEqual({ wallId: 'wall', slotId: 'slot' });
  fireEvent.click(screen.getByRole('button', { name: 'Share or copy link' }));
  await screen.findByText('Link copied.');
  expect(copy).toHaveBeenCalledWith(expect.stringContaining('/s/public-share'));
  expect(request.mock.calls.length).toBe(2);
});
