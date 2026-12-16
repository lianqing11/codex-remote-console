import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { AgyProvider } from '../server/providers/agy';
async function main() {
const root = await mkdtemp(path.join(tmpdir(), 'agy-console-live-'));
let provider = new AgyProvider({ stateDir: path.join(root, 'state') });
let events: any[] = [];
function listen() { provider.subscribe(e => { events.push(e); if (e.type === 'agent:event' && e.event !== 'assistant_text') console.log(JSON.stringify(e)); if (e.type === 'agent:serverRequest') provider.respond(e.request.id, { answers: { permission: { answers: [] } } }); }); }
listen();
async function turn(id: string, text: string, mode = 'default') {
  const result = await provider.handle('turn/start', { threadId: id, input: [{ type: 'text', text }], mode });
  const until = Date.now() + 150_000;
  while (Date.now() < until) {
    const done = events.find(e => e.runId === result.turn.id && e.event === 'status' && ['completed', 'failed', 'cancelled'].includes(e.status));
    if (done) { assert.equal(done.status, 'completed', done.message); return (await provider.handle('thread/read', { threadId: id })).thread; }
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error('Live turn timeout');
}
try {
  const snapshot = await provider.getSnapshot(); assert.equal(snapshot.available, true, snapshot.diagnostic || 'unavailable');
  const { thread } = await provider.handle('thread/start', { cwd: root });
  let result = await turn(thread.id, 'Remember the code ORCHID_742. Reply exactly AGY_LIVE_OK. Do not use tools.');
  assert.match(JSON.stringify(result.turns), /AGY_LIVE_OK/);
  result = await turn(thread.id, 'What code did I ask you to remember? Reply only with that code. Do not use tools.');
  assert.match(JSON.stringify(result.turns.at(-1)), /ORCHID_742/);
  provider.stop(); await new Promise(r => setTimeout(r, 1000));
  provider = new AgyProvider({ stateDir: path.join(root, 'state') }); events = []; listen();
  result = await turn(thread.id, 'Reply only with the code I asked you to remember. Do not use tools.', 'plan');
  assert.match(JSON.stringify(result.turns.at(-1)), /ORCHID_742/); assert.equal(result.mode, 'plan');
  result = await turn(thread.id, 'Use a terminal tool to run pwd in this workspace. Do not modify files.', 'default');
  assert.ok(events.some(e => e.type === 'agent:event' && e.event === 'tool_started'), 'Expected a real tool event');
  assert.ok(events.some(e => e.type === 'agent:serverRequest'), 'Expected a permission request');
  assert.ok(events.some(e => e.event === 'tool_failed'), 'Expected the denied tool to fail');
  console.log(JSON.stringify({ success: true, root, session: thread.id, native: result.nativeSessionId, turns: result.turns.length, checks: ['live', 'continuation', 'restart-resume', 'plan', 'tool-events', 'permission-denial'] }));
} finally { provider.stop(); }

}
main().catch(e => { console.error(e); process.exitCode = 1; });
