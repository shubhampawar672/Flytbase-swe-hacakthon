import { API } from './contract';

async function call(method: string, path: string, body?: unknown) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${text.slice(0, 200)}`);
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

// Control API of the simulator: this is the ground truth the tests compare the screen against.
export const ctl = {
  get: (p: string) => call('GET', p),
  post: (p: string, b?: unknown) => call('POST', p, b ?? {}),
  del: (p: string) => call('DELETE', p),
  fault: (kind: string, extra: Record<string, unknown> = {}) => call('POST', '/control/fault', { kind, ...extra }),
  clearFaults: () => call('DELETE', '/control/fault'),
  async droneIds(): Promise<string[]> {
    const r = await call('GET', '/devices');
    const list: any[] = Array.isArray(r) ? r : (r.devices ?? []);
    return list
      .map((d) => d.id ?? d.deviceId ?? d.device_id)
      .filter((x: unknown): x is string => typeof x === 'string' && x.startsWith('drone'));
  },
};
