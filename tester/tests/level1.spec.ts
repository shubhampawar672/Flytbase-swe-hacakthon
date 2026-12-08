import { test, expect } from '../fixtures';
import { T } from '../contract';
import { startIncident, joinIncident, rows, rowByName, uniq } from '../helpers';

test.describe('Level 1: what one user sees and does', () => {
  test('owner starts an incident and appears as owner (FR-1.1, FR-1.2, FR-1.4)', async ({ user }) => {
    const owner = await user();
    const name = uniq('Fire');
    const link = await startIncident(owner, name, 'Olivia');

    await expect(owner.getByTestId(T.incidentTitle)).toContainText(name);
    await expect(owner.getByTestId(T.incidentStatus)).toContainText(/active|live/i);
    await expect(owner.getByTestId(T.incidentElapsed)).toBeVisible();

    const row = rowByName(owner, 'Olivia');
    await expect(row).toHaveCount(1);
    await expect(row).toHaveAttribute('data-participant-role', 'owner');
    await expect(row).toHaveAttribute('data-participant-status', 'connected');

    // Hard to guess (section 8.4): 128 bits is at least 22 url-safe characters.
    const token = new URL(link).pathname.split('/').filter(Boolean).pop() ?? '';
    expect(token.length, `token "${token}" is too short to be unguessable`).toBeGreaterThanOrEqual(22);
  });

  test('second person joins by link with a name only; both see both (FR-1.3, FR-1.4)', async ({ user }) => {
    const owner = await user();
    const link = await startIncident(owner, uniq('Join'), 'Olivia');
    const guest = await user();
    await joinIncident(guest, link, 'Ravi');

    for (const page of [owner, guest]) {
      await expect(rows(page)).toHaveCount(2);
      await expect(rowByName(page, 'Olivia')).toHaveCount(1);
      await expect(rowByName(page, 'Ravi')).toHaveCount(1);
    }
    await expect(rowByName(owner, 'Ravi')).toHaveAttribute('data-participant-role', 'participant');
  });

  test('fast double-click on Join adds the person exactly once (FR-1.4)', async ({ user }) => {
    const owner = await user();
    const link = await startIncident(owner, uniq('Dbl'), 'Olivia');
    const guest = await user();
    await guest.goto(link);
    await guest.getByTestId(T.joinNameInput).fill('Dupe');
    await guest.getByTestId(T.joinButton).dblclick();
    await expect(guest.getByTestId(T.incidentView)).toBeVisible();
    await guest.waitForTimeout(1500); // let any second join request land before counting

    for (const page of [owner, guest]) {
      await expect(rowByName(page, 'Dupe'), 'same person listed more than once').toHaveCount(1);
      const ids = await rows(page).evaluateAll((els) => els.map((e) => e.getAttribute('data-participant-id')));
      expect(new Set(ids).size, `duplicate participant ids: ${ids.join(', ')}`).toBe(ids.length);
    }
  });

  test('refreshing the page keeps the same person, no duplicate (FR-1.4)', async ({ user }) => {
    const owner = await user();
    const link = await startIncident(owner, uniq('Refresh'), 'Olivia');
    const guest = await user();
    await joinIncident(guest, link, 'Ravi');

    const before = await rowByName(owner, 'Ravi').getAttribute('data-participant-id');
    await guest.reload();
    await expect(guest.getByTestId(T.incidentView)).toBeVisible();
    await guest.waitForTimeout(1500);

    await expect(rows(owner)).toHaveCount(2);
    expect(await rowByName(owner, 'Ravi').getAttribute('data-participant-id')).toBe(before);
  });

  test('a wrong token shows "not found" and reveals nothing (FR-1.6, section 8.4)', async ({ user }) => {
    const owner = await user();
    const name = uniq('Secret');
    const link = await startIncident(owner, name, 'Olivia');
    const last = link.slice(-1);
    const bad = link.slice(0, -1) + (last === 'a' ? 'b' : 'a');

    const stranger = await user();
    await stranger.goto(bad);
    await expect(stranger.getByTestId(T.incidentNotFound)).toBeVisible();
    await expect(stranger.getByTestId(T.incidentTitle)).toHaveCount(0);
    await expect(stranger.getByText(name)).toHaveCount(0);
    await expect(rows(stranger)).toHaveCount(0);
  });

  test('phone width (375px): start and join are usable, nothing overflows sideways (section 8.2)', async ({ user }) => {
    const phone = { viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true } as const;
    const owner = await user(phone);
    const link = await startIncident(owner, uniq('Phone'), 'Olivia');
    const guest = await user(phone);
    await joinIncident(guest, link, 'Ravi');

    for (const page of [owner, guest]) {
      await expect(page.getByTestId(T.participantList)).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `page is ${overflow}px wider than the 375px screen`).toBeLessThanOrEqual(1);
    }
  });
});
