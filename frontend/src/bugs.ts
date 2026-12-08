let active: string[] = [];
let loaded = false;

export async function loadBugs(apiUrl: string): Promise<void> {
  try {
    const res = await fetch(`${apiUrl}/api/_flags`);
    if (!res.ok) {
      active = [];
      loaded = true;
      return;
    }
    const json = (await res.json()) as { flags?: unknown };
    active = Array.isArray(json.flags) ? json.flags.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    active = [];
  } finally {
    loaded = true;
  }
}

export function isBugOn(name: string): boolean {
  if (!loaded) return false;
  return active.includes(name);
}
