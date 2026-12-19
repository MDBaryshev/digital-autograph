import { e2eUserId, expect, test } from './fixtures';
test.use({ uiLocale: 'ru' });

test('owner explicitly deletes the account, loses all sessions and withdraws public pages', async ({
  scenario,
}, testInfo) => {
  const context = await scenario.actorContext(scenario.ownerId);
  const second = await scenario.actorContext(scenario.ownerId);
  const unaffected = await scenario.actorContext(e2eUserId);
  const page = await context.newPage();
  const web = process.env.E2E_WEB_URL ?? 'http://127.0.0.1:3000';
  const api = process.env.API_PUBLIC_ORIGIN ?? 'http://127.0.0.1:4000';
  await page.goto(web + '/me/settings');
  const section = page.getByRole('region', { name: 'Удаление аккаунта' });
  await expect(section).toBeVisible();
  const button = section.getByRole('button', { name: 'Удалить мой аккаунт' });
  await expect(button).toBeDisabled();
  for (const width of [390, 1024]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <=
          document.documentElement.clientWidth,
      ),
    ).toBe(true);
  }
  await page.setViewportSize({ width: 390, height: 900 });
  await section.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: testInfo.outputPath('account-deletion-mobile.png'),
  });
  await section.getByRole('checkbox').check();
  await button.click();
  await expect(
    page.getByRole('heading', { name: 'Удаление аккаунта началось' }),
  ).toBeVisible();
  expect((await second.request.get(api + '/me/workspace')).status()).toBe(401);
  expect((await unaffected.request.get(api + '/me/workspace')).status()).toBe(
    200,
  );
  expect(
    (await context.request.get(api + '/creators/e2e-creator')).status(),
  ).toBe(404);
  await expect
    .poll(
      async () =>
        (
          await scenario.database.pool.query(
            'SELECT scrubbed_at IS NOT NULL AS done FROM account_deletions WHERE user_id=$1',
            [scenario.ownerId],
          )
        ).rows[0]?.done,
      { timeout: 15_000 },
    )
    .toBe(true);
  await page.reload();
  await expect(
    page.getByRole('heading', { name: 'Войти, чтобы продолжить' }),
  ).toBeVisible();
});
