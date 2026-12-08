import { expect, type Page } from '@playwright/test';
import { BASE, START_PATH, T, droneRow, freshnessId } from './contract';

export const uniq = (p: string) => `${p}-${Date.now().toString(36)}${Math.floor(Math.random() * 99)}`;

export const rows = (page: Page) => page.locator('[data-participant-id]');
export const rowByName = (page: Page, name: string) => rows(page).filter({ hasText: name });

async function readShareLink(page: Page): Promise<string> {
  const el = page.getByTestId(T.shareLink);
  await expect(el).toBeVisible();
  const raw = await el.evaluate((n) => (n as HTMLInputElement).value || n.textContent || '');
  const m = raw.match(/https?:\/\/\S+/);
  if (!m) throw new Error(`no URL found in share link element: "${raw.slice(0, 80)}"`);
  // Re-root on the URL the tester uses, so a public/forwarded host in the link cannot break the run.
  const u = new URL(m[0].trim());
  return BASE + u.pathname + u.search + u.hash;
}

export async function startIncident(page: Page, incidentName: string, ownerName: string): Promise<string> {
  await page.goto(BASE + START_PATH);
  await page.getByTestId(T.incidentNameInput).fill(incidentName);
  await page.getByTestId(T.ownerNameInput).fill(ownerName);
  await page.getByTestId(T.startIncidentButton).click();
  await expect(page.getByTestId(T.incidentView)).toBeVisible();
  return readShareLink(page);
}

export async function joinIncident(page: Page, link: string, name: string) {
  await page.goto(link);
  await page.getByTestId(T.joinNameInput).fill(name);
  await page.getByTestId(T.joinButton).click();
  await expect(page.getByTestId(T.incidentView)).toBeVisible();
}

export async function selectDrone(page: Page, id: string) {
  const row = page.getByTestId(droneRow(id)).first();
  await expect(row).toBeVisible();
  await row.click();
}

export async function freshness(page: Page, id: string, item: 'position' | 'telemetry' | 'video'): Promise<string> {
  const el = page.getByTestId(freshnessId(id, item));
  if ((await el.count()) === 0) return 'missing';
  return (await el.first().getAttribute('data-freshness')) ?? 'missing';
}

export type Sample = { t: number; s: string };

// Samples a badge every 250 ms and records each change. Evidence for "never looks live".
export async function observe(
  page: Page,
  id: string,
  item: 'position' | 'telemetry' | 'video',
  stopWhen: (s: string) => boolean,
  maxMs: number,
): Promise<Sample[]> {
  const t0 = Date.now();
  const trace: Sample[] = [];
  while (Date.now() - t0 < maxMs) {
    const s = await freshness(page, id, item);
    if (trace.length === 0 || trace[trace.length - 1].s !== s) trace.push({ t: Date.now() - t0, s });
    if (stopWhen(s)) break;
    await page.waitForTimeout(250);
  }
  return trace;
}

export const fmt = (trace: Sample[]) => trace.map((x) => `${x.s}@${(x.t / 1000).toFixed(1)}s`).join(' -> ');
