/**
 * The shell: the first run opens the welcome page, a passcode puts Login in
 * front of the app, light or dark follows the theme setting, live, and the
 * tree stays in step with the server through a restart.
 */

import { expect, mode, openApp, test } from './fixtures.ts';

test('first run opens "Welcome to Daedalus"', async ({ page, api }) => {
  const { notebooks, sections, pages } = await api.bootstrap();
  const welcome = pages.find((p) => p.title === 'Welcome to Daedalus')!;

  await openApp(page, '/');
  await expect(page.getByRole('heading', { level: 1, name: 'Welcome to Daedalus' })).toBeVisible();
  // The address names the page it opened, in its section and notebook
  await expect(page).toHaveURL(`/n/${notebooks[0].id}/s/${sections[0].id}/p/${welcome.id}`);
  await expect(page).toHaveTitle('Welcome to Daedalus · Daedalus');

  const top = page.getByRole('banner');
  await expect(top.getByText('Daedalus', { exact: true })).toBeVisible();
  await expect(top.getByRole('button', { name: 'Search notes' })).toBeVisible();
  await expect(top.getByRole('status')).toHaveText('Saved');
  await expect(top.getByRole('button', { name: 'Settings' })).toBeVisible();

  // An address that names nothing that exists opens the same page and corrects itself
  await page.goto('/n/nope/s/nope/p/nope');
  await expect(page.getByRole('heading', { level: 1, name: 'Welcome to Daedalus' })).toBeVisible();
  await expect(page).toHaveURL(`/n/${notebooks[0].id}/s/${sections[0].id}/p/${welcome.id}`);
});

test('passcode sign-in', async ({ page, freshServer }) => {
  const server = await freshServer({ passcode: 'correct horse' });
  await page.goto(server.url);

  const login = page.getByRole('main');
  await expect(login.getByRole('heading', { name: 'Daedalus' })).toBeVisible();
  const field = login.getByLabel('Passcode');
  await expect(field).toBeFocused();
  const signIn = login.getByRole('button', { name: 'Sign in' });
  await expect(signIn).toBeDisabled();

  await field.fill('wrong horse');
  await field.press('Enter');
  await expect(login.getByText('That passcode isn’t right')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Welcome to Daedalus' })).toHaveCount(0);

  await field.fill('correct horse');
  await signIn.click();
  await expect(page.getByRole('heading', { level: 1, name: 'Welcome to Daedalus' })).toBeVisible();

  // The session cookie keeps this browser signed in across a reload
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Welcome to Daedalus' })).toBeVisible();

  // The session menu signs out, back to Login
  await page.getByRole('button', { name: 'Session' }).click();
  await page.getByRole('menuitem', { name: 'Sign out', exact: true }).click();
  await expect(page.getByRole('main').getByLabel('Passcode')).toBeVisible();
  await expect(page.getByText('You signed out.')).toBeVisible();
});

test('light/dark follows the setting', async ({ page, api }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await api.patchSettings({ theme: { mode: 'dark' } });
  await openApp(page);
  await expect.poll(() => mode(page)).toBe('dark');
  const frame = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const darkFrame = await frame();

  // Changed elsewhere (another tab, a script): the page follows at once
  await api.patchSettings({ theme: { mode: 'light' } });
  await expect.poll(() => mode(page)).toBe('light');
  // Communication's light frame: brand 160
  await expect.poll(frame).toBe('rgb(235, 243, 252)');
  expect(darkFrame).not.toBe('rgb(235, 243, 252)');

  // Auto follows the system
  await api.patchSettings({ theme: { mode: 'auto' } });
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect.poll(() => mode(page)).toBe('dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect.poll(() => mode(page)).toBe('light');

  // The setting holds on the next load
  await api.patchSettings({ theme: { mode: 'dark' } });
  await page.reload();
  await expect.poll(() => mode(page)).toBe('dark');
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
});

test('a first load that fails says why, in words, with the code on a line of its own; Retry loads it', async ({ page }) => {
  // The server answers with an error
  await page.route('**/api/bootstrap', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"internal_error"}' }));
  await page.goto('/');
  const alert = page.getByRole('alert');
  await expect(alert).toBeVisible();
  await expect(alert.locator('p')).toHaveText(['Couldn’t load Daedalus', 'The server answered with an error.', 'Error 500 · internal_error']);

  // Not reached at all
  await page.unroute('**/api/bootstrap');
  await page.route('**/api/bootstrap', (route) => route.abort('connectionrefused'));
  await alert.getByRole('button', { name: 'Retry' }).click();
  await expect(alert.locator('p')).toHaveText(['Couldn’t load Daedalus', 'Can’t reach the server.']);

  await page.unroute('**/api/bootstrap');
  await alert.getByRole('button', { name: 'Retry' }).click();
  await expect(page.locator('.shell[data-live]')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
});

test('the network back after a long drop: Offline goes at once, not after the pause the retries had grown to', async ({ page, context, server }) => {
  await openApp(page);
  const status = page.getByRole('banner').getByRole('status');
  await expect(status).toHaveText('Saved');
  // The server unreachable, then the browser's network gone as well
  await server.stopServer();
  await expect(status).toHaveText('Offline');
  // Long enough for the pause between tries to have grown past 4 s (1, 1.5, 2.25, 3.4, 5 s)
  await page.waitForTimeout(9000);
  await context.setOffline(true);
  await server.startServer();
  // The network back (the browser's `online`): a try at once
  await context.setOffline(false);
  await expect(status).toHaveText('Saved', { timeout: 2000 });
});

test('the tree stays in step: a change right after opening, and changes while the server was away', async ({ page, api, server }) => {
  const welcome = (await api.bootstrap()).pages.find((p) => p.title === 'Welcome to Daedalus')!;
  await openApp(page);
  const top = page.getByRole('banner');
  const title = page.getByRole('heading', { level: 1 });

  // Straight after opening: the stream is already subscribed
  const renamed = await api.patch<{ version: number }>(`/api/pages/${welcome.id}`, { version: welcome.version, title: 'Start here' });
  await expect(title).toHaveText('Start here');
  await expect(page).toHaveTitle('Start here · Daedalus');

  // The server goes away: Offline
  await server.stopServer();
  await expect(top.getByRole('status')).toHaveText('Offline');

  // Back, with a change this page never heard as an event (made before it reconnected)
  await server.startServer();
  await api.patch(`/api/pages/${welcome.id}`, { version: renamed.version, title: 'Changed while away' });
  await expect(title).toHaveText('Changed while away', { timeout: 15_000 });
  await expect(top.getByRole('status')).toHaveText('Saved');
});
