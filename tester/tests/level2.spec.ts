import { test, expect } from '../fixtures';
import { LIMITS, DRONE_ROW_SELECTOR, T } from '../contract';
import { ctl } from '../api';
import { startIncident, selectDrone, freshness, observe, fmt, uniq } from '../helpers';

async function openIncident(user: any) {
  const page = await user();
  await startIncident(page, uniq('Drones'), 'Olivia');
  return page;
}

test.describe('Level 2: does the screen match the live data behind it', () => {
  test('the drones on screen are the drones the simulator reports (FR-2.3, FR-3.1)', async ({ user }) => {
    const page = await openIncident(user);
    const ids = await ctl.droneIds();
    expect(ids.length, 'simulator reports no drones').toBeGreaterThan(0);
    await expect(page.locator(DRONE_ROW_SELECTOR)).toHaveCount(ids.length);
  });

  test('a drone added in the simulator appears without reload (FR-3.1)', async ({ user }) => {
    const page = await openIncident(user);
    const before = await ctl.droneIds();
    await expect(page.locator(DRONE_ROW_SELECTOR)).toHaveCount(before.length);
    await ctl.post('/control/drones', { name: 'Scout' });
    try {
      await expect(page.locator(DRONE_ROW_SELECTOR)).toHaveCount(before.length + 1, { timeout: 15_000 });
    } finally {
      const after = await ctl.droneIds();
      for (const id of after.filter((x) => !before.includes(x))) await ctl.del(`/control/drones/${id}`).catch(() => {});
    }
  });

  test('all drones start live with a visible freshness badge (FR-3.2, section 8.1)', async ({ user }) => {
    const page = await openIncident(user);
    const [id] = await ctl.droneIds();
    await selectDrone(page, id);
    await expect.poll(() => freshness(page, id, 'telemetry'), { timeout: 20_000 }).toBe('live');
    await expect.poll(() => freshness(page, id, 'position'), { timeout: 20_000 }).toBe('live');
  });

  test('dropped telemetry never looks live: it leaves live, reaches stale, never flips back (section 8.1, 6.6)', async ({ user }) => {
    const page = await openIncident(user);
    const [id] = await ctl.droneIds();
    await selectDrone(page, id);
    await expect.poll(() => freshness(page, id, 'telemetry'), { timeout: 20_000 }).toBe('live');

    await ctl.fault('socket-drop', { value: 100 });
    const trace = await observe(page, id, 'telemetry', (s) => s === 'stale', LIMITS.staleWithinMs);
    const evidence = fmt(trace);
    test.info().annotations.push({ type: 'freshness-trace', description: evidence });

    const leftAt = trace.find((x) => x.s !== 'live')?.t;
    expect(leftAt, `badge never left live. trace: ${evidence}`).toBeDefined();
    expect(leftAt!, `still live ${leftAt}ms after data stopped. trace: ${evidence}`).toBeLessThanOrEqual(LIMITS.leaveLiveMs);
    const afterLeaving = trace.slice(trace.findIndex((x) => x.s !== 'live'));
    expect(afterLeaving.some((x) => x.s === 'live'), `went back to live while data was still dropped. trace: ${evidence}`).toBe(false);
    expect(trace[trace.length - 1].s, `never reached stale. trace: ${evidence}`).toBe('stale');
  });

  test('telemetry recovers to live after the fault clears (section 8.3)', async ({ user }) => {
    const page = await openIncident(user);
    const [id] = await ctl.droneIds();
    await selectDrone(page, id);
    await expect.poll(() => freshness(page, id, 'telemetry'), { timeout: 20_000 }).toBe('live');
    await ctl.fault('socket-drop', { value: 100 });
    await expect.poll(() => freshness(page, id, 'telemetry'), { timeout: LIMITS.staleWithinMs }).not.toBe('live');
    await ctl.clearFaults();
    await expect.poll(() => freshness(page, id, 'telemetry'), { timeout: LIMITS.recoverMs }).toBe('live');
  });

  test('one drone going quiet does not change another drone (FR-3.2, data belongs to the right drone)', async ({ user }) => {
    const ids = await ctl.droneIds();
    test.skip(ids.length < 2, 'needs two drones');
    const [quiet, other] = ids;
    const page = await openIncident(user);
    await selectDrone(page, other);
    await selectDrone(page, quiet);
    await expect.poll(() => freshness(page, quiet, 'telemetry'), { timeout: 20_000 }).toBe('live');

    await ctl.fault('socket-drop', { value: 100, deviceId: quiet });
    const active = JSON.stringify(await ctl.get('/control/fault'));
    test.skip(!active.includes(quiet), 'backend did not scope socket-drop to one drone, so this check does not apply');

    await expect.poll(() => freshness(page, quiet, 'telemetry'), { timeout: LIMITS.staleWithinMs }).not.toBe('live');
    for (let i = 0; i < 8; i++) {
      expect(await freshness(page, other, 'telemetry'), `${other} changed state when only ${quiet} went quiet`).toBe('live');
      await page.waitForTimeout(500);
    }
  });

  test('frozen video stops saying live (section 8.1, 6.6)', async ({ user }) => {
    const page = await openIncident(user);
    const [id] = await ctl.droneIds();
    await selectDrone(page, id);
    const initial = await freshness(page, id, 'video');
    test.skip(initial !== 'live', `video is not live in this environment (state: ${initial}), so freezing it proves nothing`);

    await ctl.fault('video-freeze', { deviceId: id, seconds: 25 });
    const trace = await observe(page, id, 'video', (s) => s !== 'live', LIMITS.leaveLiveMs);
    test.info().annotations.push({ type: 'video-trace', description: fmt(trace) });
    expect(trace[trace.length - 1].s, `video kept saying live after the stream froze. trace: ${fmt(trace)}`).not.toBe('live');
  });

  test('video that never plays is never labelled live (section 8.1)', async ({ user }) => {
    const page = await openIncident(user);
    const [id] = await ctl.droneIds();
    await selectDrone(page, id);
    await ctl.post('/control/video', { action: 'stop', deviceId: id });
    const trace = await observe(page, id, 'video', (s) => s !== 'live', LIMITS.leaveLiveMs);
    await ctl.post('/control/video', { action: 'start', deviceId: id }).catch(() => {});
    expect(trace[trace.length - 1].s, `video badge still live after the stream was stopped. trace: ${fmt(trace)}`).not.toBe('live');
  });
});
