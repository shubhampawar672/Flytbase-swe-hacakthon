import { test, expect } from '../fixtures';
import { LIMITS, T } from '../contract';
import { ctl } from '../api';
import { startIncident, joinIncident, selectDrone, freshness, rows, rowByName, uniq } from '../helpers';

test.describe('Level 3: several users, failures and recovery', () => {
  test('closing a tab shows that person as disconnected to others (FR-1.4)', async ({ user }) => {
    const alice = await user();
    const link = await startIncident(alice, uniq('Disc'), 'Alice');
    const bob = await user();
    await joinIncident(bob, link, 'Bob');
    await expect(rowByName(alice, 'Bob')).toHaveAttribute('data-participant-status', /connected|joined/);

    await bob.context().close();
    await expect(rowByName(alice, 'Bob')).toHaveAttribute('data-participant-status', 'disconnected', { timeout: 20_000 });
    await expect(rowByName(alice, 'Bob'), 'closing a tab must not look like leaving').not.toHaveAttribute('data-participant-status', 'left');
  });

  test('pressing Leave shows that person as left, not disconnected (FR-1.4, section 6.7)', async ({ user }) => {
    const alice = await user();
    const link = await startIncident(alice, uniq('Leave'), 'Alice');
    const bob = await user();
    await joinIncident(bob, link, 'Bob');

    await bob.getByTestId(T.leaveIncidentButton).click();
    await expect(rowByName(alice, 'Bob')).toHaveAttribute('data-participant-status', 'left', { timeout: 15_000 });
  });

  test('a person who closes the tab and comes back is the same person, once (FR-1.4, section 8.3)', async ({ user }) => {
    const alice = await user();
    const link = await startIncident(alice, uniq('Back'), 'Alice');
    const bob = await user();
    await joinIncident(bob, link, 'Bob');
    const id = await rowByName(alice, 'Bob').getAttribute('data-participant-id');

    await bob.goto('about:blank');
    await expect(rowByName(alice, 'Bob')).toHaveAttribute('data-participant-status', 'disconnected', { timeout: 20_000 });
    await bob.goto(link);
    await expect(bob.getByTestId(T.incidentView)).toBeVisible();
    await bob.waitForTimeout(1500);

    await expect(rows(alice)).toHaveCount(2);
    expect(await rowByName(alice, 'Bob').getAttribute('data-participant-id')).toBe(id);
    await expect(rowByName(alice, 'Bob')).toHaveAttribute('data-participant-status', /connected|joined/);
  });

  test('every user sees the same participant list at the same time (G2, section 6.1)', async ({ user }) => {
    const owner = await user();
    const link = await startIncident(owner, uniq('Same'), 'Olivia');
    const names = ['Ravi', 'Meera', 'Sam'];
    const pages = [owner];
    for (const n of names) {
      const p = await user();
      await joinIncident(p, link, n);
      pages.push(p);
    }
    const snapshots = [];
    for (const p of pages) {
      await expect(rows(p)).toHaveCount(4);
      const list = await rows(p).evaluateAll((els) =>
        els.map((e) => `${e.getAttribute('data-participant-id')}:${e.getAttribute('data-participant-status')}`).sort(),
      );
      snapshots.push(list.join('|'));
    }
    expect(new Set(snapshots).size, `users disagree about who is here:\n${snapshots.join('\n')}`).toBe(1);
  });

  test('after a socket kick the app recovers by itself with no duplicates (section 8.3)', async ({ user }) => {
    const owner = await user();
    const link = await startIncident(owner, uniq('Kick'), 'Olivia');
    const guest = await user();
    await joinIncident(guest, link, 'Ravi');
    const [id] = await ctl.droneIds();
    await selectDrone(owner, id);
    await expect.poll(() => freshness(owner, id, 'telemetry'), { timeout: 20_000 }).toBe('live');

    await ctl.fault('socket-kick');
    await owner.waitForTimeout(3000);

    await expect.poll(() => freshness(owner, id, 'telemetry'), { timeout: LIMITS.recoverMs }).toBe('live');
    await expect(owner.getByTestId(T.incidentConnection)).toHaveText(/^\s*connected\s*$/i, { timeout: LIMITS.recoverMs });
    for (const page of [owner, guest]) {
      await expect(rows(page)).toHaveCount(2);
      await expect(rowByName(page, 'Ravi')).toHaveCount(1);
    }
  });

  test('simulator offline: nothing stays live, and it comes back when the simulator returns (section 8.1, 8.3)', async ({ user }) => {
    const owner = await user();
    await startIncident(owner, uniq('Sim'), 'Olivia');
    const [id] = await ctl.droneIds();
    await selectDrone(owner, id);
    await expect.poll(() => freshness(owner, id, 'telemetry'), { timeout: 20_000 }).toBe('live');

    await ctl.fault('sim-offline', { seconds: 20 });
    await expect
      .poll(() => freshness(owner, id, 'telemetry'), { timeout: LIMITS.leaveLiveMs, message: 'telemetry still looks live with the simulator offline' })
      .not.toBe('live');
    await expect.poll(() => freshness(owner, id, 'telemetry'), { timeout: 20_000 + LIMITS.recoverMs }).toBe('live');
  });
});
