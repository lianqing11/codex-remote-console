import assert from 'node:assert/strict';
import { parseAgyUsage, agyQuotaGroup, formatAgyUsage } from '../app/agyUsage';
import { tokenUsageSummary, formatTokenUsage } from '../app/tokenUsage';
const raw = { command: { data: { groups: [
  {name:'Gemini Models',buckets:[{id:'g',window:'weekly',remaining_fraction:0.825,reset_time:'2026-12-12T00:00:00Z'}]},
  {name:'Claude and GPT models',buckets:[{id:'c',window:'5h',remaining_fraction:1.1,reset_time:'1970-01-01T00:00:00Z'},{id:'missing'},{id:'negative',remaining_fraction:-1}]}, null
] } } };
const parsed = parseAgyUsage(raw)!;
assert.equal(parsed.groups.length,2);
assert.equal(agyQuotaGroup(parsed,'gemini-4-neon')?.buckets[0].remainingPercent,82.5);
assert.equal(agyQuotaGroup(parsed,'claude-sonnet-4')?.buckets[0].remainingPercent,100);
assert.equal(agyQuotaGroup(parsed,'gpt-6')?.buckets[0].resetsAt,null);
assert.equal(parsed.groups[1].buckets[1].remainingPercent,null);
assert.equal(parsed.groups[1].buckets[2].remainingPercent,0);
assert.deepEqual(parseAgyUsage(parsed),parsed,'Normalized snapshots survive round trips');
assert.equal(parseAgyUsage({}),null);
assert.match(formatAgyUsage({...parsed,stale:true},'gemini-4'),/82.5% remaining.*stale/);
const tokens={last:{inputTokens:1000,outputTokens:100,cachedInputTokens:900},contextUsed:1200,modelContextWindow:10000};
assert.equal(tokenUsageSummary(tokens).lifetime,null,'Per-turn total is not cumulative usage');
assert.match(formatTokenUsage(tokens),/Context used 1.2K \(12.0%\)/i);
assert.match(formatTokenUsage(tokens),/Last output 100 tokens/);
console.log('AGY quota parsing, grouping, missing data, stale display, and token semantics passed');
