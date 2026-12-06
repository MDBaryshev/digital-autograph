import { describe, expect, it } from 'vitest';
import { invitationPath } from './invitation-path';

const id = '550e8400-e29b-41d4-a716-446655440000';
const path = `/walls/${id}`;
const origin = 'https://supcube.ru';

describe('invitation navigation', () => {
  it('opens canonical, www, compatibility, relative and current staging invitations as local paths', () => {
    for (const link of [
      path,
      `${origin}${path}`,
      `https://www.supcube.ru${path}/?ignored=1#fragment`,
      `https://subcube.ru${path}`,
      `https://www.subcube.ru${path}`,
      `https://destka.ru${path}`,
      `https://www.destka.ru${path}`,
    ])
      expect(invitationPath(link, origin)).toBe(path);
    expect(
      invitationPath(
        `https://preview.example.test${path}`,
        'https://preview.example.test',
      ),
    ).toBe(path);
  });

  it('rejects credentials, foreign hosts, HTTP, lookalikes and non-wall routes', () => {
    for (const link of [
      `https://attacker.test${path}`,
      `https://supcube.ru.attacker.test${path}`,
      `https://attacker@supcube.ru${path}`,
      `http://supcube.ru${path}`,
      `https://destka.ru.attacker.test${path}`,
      'javascript:alert(1)',
      '/walls/not-a-uuid',
      `${path}/settings`,
    ])
      expect(invitationPath(link, origin)).toBeNull();
  });
});
