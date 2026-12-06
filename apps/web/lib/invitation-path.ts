import { wallIdParams } from '@digital-autograph/contracts';

export function invitationPath(value: string, origin: string): string | null {
  try {
    const url = new URL(value.trim(), origin);
    if (
      url.username ||
      url.password ||
      ![
        origin,
        'https://supcube.ru',
        'https://www.supcube.ru',
        // Keep existing Destka and prepared Subcube invitations working.
        'https://destka.ru',
        'https://www.destka.ru',
        'https://subcube.ru',
        'https://www.subcube.ru',
      ].includes(url.origin)
    )
      return null;
    const match = /^\/walls\/([^/]+)\/?$/.exec(url.pathname);
    const result = wallIdParams.safeParse({ id: match?.[1] });
    return result.success ? `/walls/${result.data.id}` : null;
  } catch {
    return null;
  }
}
