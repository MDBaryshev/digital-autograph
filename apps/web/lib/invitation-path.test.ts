import { describe, expect, it } from 'vitest';
import { invitationPath } from './invitation-path';

const id = '550e8400-e29b-41d4-a716-446655440000';
const path = `/walls/${id}`;
const origin = 'https://subcube.ru';

describe('invitation navigation', () => {
  it('opens canonical, www, relative and current staging invitations as local paths', () => {
    for (const link of [
      path,
      `${origin}${path}`,
      `https://www.subcube.ru${path}/?ignored=1#fragment`,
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
      `https://subcube.ru.attacker.test${path}`,
      `https://attacker@subcube.ru${path}`,
      `http://subcube.ru${path}`,
      `https://destka.ru${path}`,
      'javascript:alert(1)',
      '/walls/not-a-uuid',
      `${path}/settings`,
    ])
      expect(invitationPath(link, origin)).toBeNull();
  });
});
