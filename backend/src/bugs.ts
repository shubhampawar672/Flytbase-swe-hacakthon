export function isBugOn(name: string): boolean {
  const raw = process.env.BUGS ?? '';
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .includes(name);
}
