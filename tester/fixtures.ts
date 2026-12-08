import { test as base, expect, type BrowserContext, type BrowserContextOptions, type Page } from '@playwright/test';
import { ctl } from './api';

type Fixtures = {
  user: (opts?: BrowserContextOptions) => Promise<Page>;
  faultGuard: void;
};

const ring = (arr: string[], line: string, max = 400) => {
  arr.push(line);
  if (arr.length > max) arr.shift();
};

export const test = base.extend<Fixtures>({
  // Every test starts and ends with no injected faults, so tests cannot poison each other.
  faultGuard: [
    async ({}, use) => {
      await ctl.clearFaults().catch(() => {});
      await use();
      await ctl.clearFaults().catch(() => {});
    },
    { auto: true },
  ],

  // One call = one simulated person in their own browser context.
  // Collects evidence (console, socket frames, screenshots) and attaches it on failure.
  user: async ({ browser }, use, testInfo) => {
    const contexts: BrowserContext[] = [];
    const pages: Page[] = [];
    const consoleLog: string[] = [];
    const socketLog: string[] = [];

    await use(async (opts) => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, ...opts });
      const page = await ctx.newPage();
      const n = pages.length;
      contexts.push(ctx);
      pages.push(page);
      page.on('console', (m) => ring(consoleLog, `[user${n}] ${m.type()}: ${m.text()}`));
      page.on('pageerror', (e) => ring(consoleLog, `[user${n}] PAGEERROR: ${e.message}`));
      page.on('websocket', (ws) => {
        ws.on('framereceived', (f) => ring(socketLog, `[user${n}] <- ${String(f.payload).slice(0, 220)}`));
        ws.on('framesent', (f) => ring(socketLog, `[user${n}] -> ${String(f.payload).slice(0, 220)}`));
      });
      return page;
    });

    if (testInfo.status !== testInfo.expectedStatus) {
      for (const [i, p] of pages.entries()) {
        try {
          await testInfo.attach(`user${i}-screen.png`, { body: await p.screenshot(), contentType: 'image/png' });
        } catch {}
      }
      await testInfo.attach('console.log', { body: consoleLog.join('\n') || '(empty)', contentType: 'text/plain' });
      await testInfo.attach('socket-frames.log', { body: socketLog.join('\n') || '(empty)', contentType: 'text/plain' });
    }
    for (const c of contexts) await c.close().catch(() => {});
  },
});

export { expect };
