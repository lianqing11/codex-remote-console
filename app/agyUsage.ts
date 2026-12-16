export type AgyQuotaBucket = { id: string; name: string; window: string; remainingPercent: number | null; resetsAt: number | null };
export type AgyUsageSnapshot = { groups: Array<{ name: string; description: string; buckets: AgyQuotaBucket[] }>; fetchedAt: number | null; stale: boolean; error: string | null };
export function parseAgyUsage(value: unknown): AgyUsageSnapshot | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as any;
  const groups = raw.command?.data?.groups ?? raw.groups;
  if (!Array.isArray(groups)) return null;
  const parsed = groups.filter(g => g && typeof g.name === 'string' && Array.isArray(g.buckets)).map(g => ({
    name: g.name, description: typeof g.description === 'string' ? g.description : '',
    buckets: g.buckets.filter((b: any) => b && typeof b.id === 'string').map((b: any) => {
      const fraction = b.remaining_fraction;
      const percent = typeof fraction === 'number' && Number.isFinite(fraction) ? fraction * 100 : b.remainingPercent;
      const reset = typeof b.reset_time === 'string' ? Date.parse(b.reset_time) / 1000 : b.resetsAt;
      return { id: b.id, name: String(b.name || b.window || b.id), window: String(b.window || ''), remainingPercent: typeof percent === 'number' && Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) : null, resetsAt: typeof reset === 'number' && Number.isFinite(reset) && reset > 0 ? reset : null };
    })
  }));
  return { groups: parsed, fetchedAt: typeof raw.fetchedAt === 'number' ? raw.fetchedAt : null, stale: raw.stale === true, error: typeof raw.error === 'string' ? raw.error : null };
}
export function agyQuotaGroup(usage: AgyUsageSnapshot | null, model: string) {
  if (!usage) return null;
  const thirdParty = /^(claude|gpt|o[1-9])[-_]/i.test(model);
  return usage.groups.find(g => thirdParty ? /claude|gpt/i.test(g.name) : /gemini/i.test(g.name)) || null;
}
export function formatAgyPercent(value: number | null) { return value === null ? '—' : `${Number(value.toFixed(1))}%`; }
export function formatAgyUsage(usage: AgyUsageSnapshot | null, model: string) {
  const group = agyQuotaGroup(usage, model);
  return group ? `${group.name}: ${group.buckets.map(b => `${b.window === 'weekly' ? 'Week' : b.window} ${formatAgyPercent(b.remainingPercent)} remaining`).join(' · ')}${usage?.stale ? ' (stale)' : ''}` : 'Usage unavailable';
}
