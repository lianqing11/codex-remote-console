import { agyQuotaGroup, formatAgyPercent, formatAgyUsage, type AgyUsageSnapshot } from './agyUsage';
export function AgyUsagePill({ usage, model }: { usage: AgyUsageSnapshot | null; model: string }) {
  const group = agyQuotaGroup(usage, model);
  return <div className="claudeUsagePill" role="status" title={formatAgyUsage(usage, model)}><span className="splitUsageCopy">
    {group ? group.buckets.map(b => <strong key={b.id}>{b.window === 'weekly' ? 'Week' : b.window} {formatAgyPercent(b.remainingPercent)} left</strong>) : <strong>AGY usage unavailable</strong>}
    {usage?.stale ? <small>Stale</small> : null}
  </span></div>;
}
export function AgyUsageDetails({ usage, loading, onRefresh }: { usage: AgyUsageSnapshot | null; loading: boolean; onRefresh: () => void }) {
  return <section className="runtimePanel agyUsageDetails" aria-label="Antigravity usage">
    <h3>Antigravity usage</h3>
    <p>Remaining quota · models within each group share these limits.</p>
    <button type="button" disabled={loading} onClick={onRefresh}>{loading ? 'Refreshing…' : 'Refresh usage'}</button>
    {usage?.error ? <p role="status">{usage.stale ? 'Showing previous data. ' : ''}{usage.error}</p> : null}
    {!usage?.groups.length ? <p>Quota data is unavailable.</p> : null}
    {usage?.groups.map(group => <div key={group.name}><h4>{group.name}</h4><dl className="runtimeFacts">{group.buckets.map(bucket => <div key={bucket.id}><dt>{bucket.window === 'weekly' ? 'Weekly' : bucket.window} remaining</dt><dd>{formatAgyPercent(bucket.remainingPercent)} · {bucket.resetsAt ? `Resets ${new Date(bucket.resetsAt * 1000).toLocaleString()}` : 'Reset time unavailable'}</dd></div>)}</dl></div>)}
    {usage?.fetchedAt ? <p>Updated {new Date(usage.fetchedAt).toLocaleString()}{usage.stale ? ' · stale' : ''}</p> : null}
  </section>;
}
