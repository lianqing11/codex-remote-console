import { spawn, execFile, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { homedir } from 'node:os';
import { parseAgyUsage, type AgyUsageSnapshot } from '../../app/agyUsage';
import { resolveProject } from '../project';
import { childProcessEnv } from '../codex/stdioSupport';
import type { AgentNormalizedEvent, AgentServerRequestEvent, AgentProviderSnapshot, JsonRpcId, JsonRpcRequest } from '../types';

type Handler = (event: AgentNormalizedEvent | AgentServerRequestEvent) => void;
type Session = { id: string; nativeSessionId: string | null; cwd: string; name: string; archived: boolean; model: string; mode: string; createdAt: number; updatedAt: number; status: string; tokenUsage?: any; turns: any[] };
type Pending = { resolve: (v: any) => void; reject: (e: Error) => void; timer?: NodeJS.Timeout };
const now = () => Math.floor(Date.now() / 1000);
export function agyEnvironment(source: NodeJS.ProcessEnv) {
  const env = childProcessEnv(source);
  if (source.AGY_PROXY_URL) {
    for (const key of ['http_proxy', 'https_proxy', 'HTTP_PROXY', 'HTTPS_PROXY']) env[key] = source.AGY_PROXY_URL;
    delete env.ALL_PROXY; delete env.all_proxy;
  }
  delete env.AGY_PROXY_URL; delete env.AGY_BIN;
  return env;
}
export class AcpConnection {
  private child?: ChildProcessWithoutNullStreams;
  private pending = new Map<number, Pending>();
  private sequence = 0;
  private ready?: Promise<any>;
  constructor(private command: string, private env: NodeJS.ProcessEnv, private receive: (message: any) => void, private lost: (error: Error) => void) {}
  start() {
    if (this.ready) return this.ready;
    this.child = spawn(this.command, ['acp', '--stdio'], { env: this.env, stdio: 'pipe' });
    const child = this.child;
    let buffer = ''; let stderr = '';
    child.stderr.on('data', data => { stderr = (stderr + data).slice(-2000); });
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', data => {
      buffer += data;
      if (buffer.length > 16 * 1024 * 1024) { this.stop(); return; }
      let end: number;
      while ((end = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
        if (!line.trim()) continue;
        let msg: any;
        try { msg = JSON.parse(line); } catch { continue; }
        if (!msg.method && this.pending.has(msg.id)) {
          const pending = this.pending.get(msg.id)!; this.pending.delete(msg.id); clearTimeout(pending.timer);
          if (msg.error) pending.reject(new Error(msg.error.message || 'ACP request failed')); else pending.resolve(msg.result);
        } else this.receive(msg);
      }
    });
    let closed = false;
    const fail = (error: Error) => {
      if (closed) return; closed = true; this.ready = undefined; this.child = undefined;
      for (const item of this.pending.values()) { clearTimeout(item.timer); item.reject(error); }
      this.pending.clear(); this.lost(error);
    };
    child.on('error', fail);
    child.on('exit', code => fail(new Error(`Antigravity ACP exited (${code}). ${stderr.slice(-500)}`)));
    this.ready = this.request('initialize', { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: 'coding-agent-console', version: '1' } });
    return this.ready;
  }
  request(method: string, params: any, timeout = 45_000): Promise<any> {
    if (!this.child) return Promise.reject(new Error('Antigravity is disconnected'));
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      const timer = timeout ? setTimeout(() => { this.pending.delete(id); reject(new Error(`Antigravity ${method} timed out`)); this.stop(); }, timeout) : undefined;
      this.pending.set(id, { resolve, reject, timer });
      this.send({ jsonrpc: '2.0', id, method, params });
    });
  }
  send(message: any) { this.child?.stdin.write(JSON.stringify(message) + '\n'); }
  stop() { const child = this.child; child?.kill('SIGTERM'); if (child) { const timer = setTimeout(() => { if (child.exitCode === null) child.kill('SIGKILL'); }, 3000); timer.unref(); } }
}

export class AgyProvider {
  private sessions = new Map<string, Session>();
  private loaded = new Set<string>();
  private subscribers = new Set<Handler>();
  private runs = new Map<string, { id: string; cancelled: boolean; turn: any; timer?: NodeJS.Timeout }>();
  private questions = new Map<JsonRpcId, { request: JsonRpcRequest; nativeId: JsonRpcId; sessionId: string; options: any[] }>();
  private connections = new Map<string, AcpConnection>();
  private ready: Promise<void>;
  private writes = Promise.resolve();
  private models: any[] = [];
  private modelTime = 0;
  private modelProbe?: Promise<any[]>;
  private usage: AgyUsageSnapshot | null = null;
  private usageProbe?: Promise<AgyUsageSnapshot>;
  private usageCheckedAt = 0;
  private root: string;
  private env: NodeJS.ProcessEnv;
  private command: string;
  constructor(options: { command?: string; env?: NodeJS.ProcessEnv; stateDir?: string } = {}) {
    this.env = agyEnvironment(options.env || process.env); this.command = options.command || (options.env || process.env).AGY_BIN || 'agy';
    this.root = options.stateDir || path.join((options.env || process.env).CODING_AGENT_CONSOLE_STATE_DIR || path.join(homedir(), '.local/share/coding-agent-console'), 'agy');
    this.ready = this.load();
  }
  private connection(s: Session) {
    let connection = this.connections.get(s.id);
    if (!connection) {
      connection = new AcpConnection(this.command, this.env, msg => this.receive(msg, s), error => {
        this.loaded.delete(s.id);
        const run = this.runs.get(s.id);
        if (run) void this.finish(s.id, run.cancelled ? 'cancelled' : 'failed', error.message);
      });
      this.connections.set(s.id, connection);
    }
    return connection;
  }
  subscribe(callback: Handler) { this.subscribers.add(callback); return () => { this.subscribers.delete(callback); }; }
  private emit(event: any) { for (const fn of this.subscribers) fn(event); }
  private event(session: Session, event: any) { this.emit({ type: 'agent:event', provider: 'agy', sessionId: session.id, runId: this.runs.get(session.id)?.id, ...event }); }
  private async load() {
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    const raw = await readFile(path.join(this.root, 'sessions.json'), 'utf8').catch((e) => { if (e.code === 'ENOENT') return ''; throw e; });
    for (const session of raw ? JSON.parse(raw) : []) {
      if (session.status === 'running') { session.status = 'failed-after-restart'; for (const turn of session.turns) if (turn.status === 'inProgress') { turn.status = 'failed'; turn.completedAt = now(); } }
      this.sessions.set(session.id, session);
    }
  }
  private persist() {
    const data = JSON.stringify([...this.sessions.values()]);
    const write = this.writes.then(async () => { const file = path.join(this.root, 'sessions.json'); const temp = `${file}.${randomUUID()}.tmp`; await writeFile(temp, data, { mode: 0o600 }); await rename(temp, file); });
    this.writes = write.catch(() => {}); return write;
  }
  private async catalog() {
    if (this.models.length && Date.now() - this.modelTime < 600_000) return this.models;
    if (!this.modelProbe) this.modelProbe = promisify(execFile)(this.command, ['models'], { env: this.env, timeout: 30_000 }).then(({ stdout }) => {
      this.models = stdout.split('\n').filter(line => line.includes('\t')).map(line => { const [id, name] = line.split('\t'); return { id, name, displayName: name }; });
      if (!this.models.length) throw new Error('Antigravity returned no models');
      this.modelTime = Date.now(); return this.models;
    }).finally(() => { this.modelProbe = undefined; });
    return this.modelProbe;
  }
  private async readUsage(force = false): Promise<AgyUsageSnapshot> {
    if (!force && this.usage && Date.now() - this.usageCheckedAt < 60_000) return this.usage;
    if (this.usageProbe) return this.usageProbe;
    this.usageProbe = (async () => {
      try {
        const { stdout } = await promisify(execFile)(this.command, ['usage', '--json'], { env: this.env, timeout: 20_000, maxBuffer: 1024 * 1024 });
        const raw = JSON.parse(stdout);
        const parsed = parseAgyUsage(raw);
        if (raw.status !== 'SUCCESS' || !parsed?.groups.length) throw new Error('Antigravity quota response unavailable');
        this.usage = { ...parsed, fetchedAt: Date.now(), stale: false, error: null };
      } catch {
        this.usage = { groups: this.usage?.groups || [], fetchedAt: this.usage?.fetchedAt || null, stale: Boolean(this.usage?.groups.length), error: 'Could not refresh Antigravity usage. Check CLI login and proxy, then retry.' };
      }
      this.usageCheckedAt = Date.now();
      return this.usage;
    })().finally(() => { this.usageProbe = undefined; });
    return this.usageProbe;
  }
  async getSnapshot(): Promise<AgentProviderSnapshot> {
    await this.ready;
    let diagnostic: string | null = null;
    const [, usage] = await Promise.all([this.catalog().catch(e => { diagnostic = (e as Error).message; }), this.readUsage()]);
    return { rateLimit: usage, provider: 'agy', available: !diagnostic, status: diagnostic ? 'degraded' : 'ready', diagnostic,
      capabilities: { models: true, planMode: true, askMode: false, approvals: true, steering: false, images: false, fork: false, compact: false, plugins: false, skills: false, mcpStatus: false, memory: false, serviceTier: false, reasoningEffort: false, rename: true, archive: true, diff: true },
      models: this.models, sessions: [...this.sessions.values()].filter(s => !s.archived).map(s => ({ ...s, provider: 'agy', key: `agy:${s.id}`, sessionId: s.id, title: s.name, preview: s.name, mode: s.mode === 'plan' ? 'plan' : 'agent', status: s.status as any, turns: s.turns.length })) };
  }
  private view(s: Session) { return { tokenUsage: s.tokenUsage, thread: { ...s, provider: 'agy', nativeId: s.id, title: s.name, preview: s.name, empty: !s.turns.length, runtime: { model: s.model, mode: s.mode, reasoningEffort: null, serviceTier: null } }, model: s.model, mode: s.mode }; }
  private async ensure(s: Session) {
    await this.connection(s).start();
    if (this.loaded.has(s.id)) return;
    const result = await this.connection(s).request(s.nativeSessionId ? 'session/load' : 'session/new', { cwd: s.cwd, mcpServers: [], ...(s.nativeSessionId ? { sessionId: s.nativeSessionId } : {}) });
    s.nativeSessionId ||= result.sessionId;
    if (!s.nativeSessionId) throw new Error('Antigravity did not return a session ID');
    s.model ||= result.models?.currentModelId || '';
    this.loaded.add(s.id); await this.persist();
  }
  async handle(method: string, params?: unknown): Promise<any> {
    await this.ready; const input = (params || {}) as any;
    if (method === 'account/usage/read') return this.readUsage(input.refresh === true);
    if (method === 'model/list') return { data: await this.catalog() };
    if (method === 'thread/list') return { data: [...this.sessions.values()].filter(s => s.archived === Boolean(input.archived)).map(s => this.view(s).thread) };
    if (method === 'thread/start') {
      const project = await resolveProject(String(input.cwd || process.cwd()));
      const s: Session = { id: randomUUID(), nativeSessionId: null, cwd: project.cwd, name: 'New session', archived: false, model: input.model || '', mode: input.mode === 'plan' ? 'plan' : 'default', createdAt: now(), updatedAt: now(), status: 'idle', turns: [] };
      this.sessions.set(s.id, s); await this.persist(); return this.view(s);
    }
    const s = this.sessions.get(String(input.threadId || input.sessionId));
    if (!s) throw new Error('Unknown Antigravity session');
    if (method === 'thread/read' || method === 'thread/resume') return this.view(s);
    if (method === 'thread/name/set') { s.name = String(input.name || input.title || s.name); await this.persist(); return this.view(s); }
    if (method === 'thread/archive' || method === 'thread/unarchive') { if (this.runs.has(s.id)) throw new Error('Stop the turn before archiving'); s.archived = method === 'thread/archive'; await this.persist(); return this.view(s); }
    if (method === 'turn/interrupt') {
      const run = this.runs.get(s.id);
      if (run) { run.cancelled = true; this.clearQuestions(s.id); this.connection(s).send({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId: s.nativeSessionId } }); run.timer = setTimeout(() => this.connection(s).stop(), 5000); }
      return {};
    }
    if (method !== 'turn/start') throw new Error(`Unsupported Antigravity method: ${method}`);
    if (this.runs.has(s.id)) throw new Error('Antigravity already has an active turn');
    const text = input.prompt || (input.input || []).filter((x: any) => x.type === 'text').map((x: any) => x.text).join('\n');
    if (!text?.trim()) throw new Error('A prompt is required');
    const turn = { id: randomUUID(), mode: input.mode === 'plan' ? 'plan' : input.mode ? 'default' : s.mode, items: [{ id: randomUUID(), type: 'userMessage', content: [{ type: 'text', text }] }], status: 'inProgress', startedAt: now(), completedAt: null };
    const run = { id: turn.id, cancelled: false, turn }; this.runs.set(s.id, run);
    s.turns.push(turn); s.status = 'running'; s.updatedAt = now(); if (s.name === 'New session') s.name = text.slice(0, 80);
    try { await this.persist(); } catch (e) { this.runs.delete(s.id); throw e; }
    setImmediate(() => { void this.execute(s, input, text).catch(e => this.finish(s.id, run.cancelled ? 'cancelled' : 'failed', e.message)); });
    return { turn: { id: turn.id, status: 'inProgress' } };
  }
  private async execute(s: Session, input: any, text: string) {
    const run = this.runs.get(s.id)!; this.event(s, { event: 'status', status: 'running' });
    await this.ensure(s);
    if (run.cancelled) return this.finish(s.id, 'cancelled');
    const model = input.model || s.model;
    if (model) { await this.connection(s).request('session/set_model', { sessionId: s.nativeSessionId, modelId: model }); s.model = model; }
    const requested = input.mode || input.collaborationMode?.mode || s.mode;
    const mode = requested === 'plan' ? 'plan' : 'default';
    await this.connection(s).request('session/set_mode', { sessionId: s.nativeSessionId, modeId: mode }); s.mode = mode;
    await this.persist();
    if (run.cancelled) return this.finish(s.id, 'cancelled');
    const result = await this.connection(s).request('session/prompt', { sessionId: s.nativeSessionId, prompt: [{ type: 'text', text }] }, 0);
    if (result.usage) {
      run.turn.usage = result.usage;
      s.tokenUsage = { ...s.tokenUsage, last: { ...result.usage, cachedInputTokens: result.usage.cachedReadTokens } };
      this.event(s, { event: 'token_usage', result: s.tokenUsage });
    }
    await this.finish(s.id, run.cancelled || result.stopReason === 'cancelled' ? 'cancelled' : 'completed');
  }
  private receive(msg: any, s: Session) {
    if (msg.method === 'session/request_permission' && msg.id != null) {
      if (!s || !this.runs.has(s.id) || this.runs.get(s.id)!.cancelled) return this.connection(s).send({ jsonrpc: '2.0', id: msg.id, result: { outcome: { outcome: 'cancelled' } } });
      const id = `agy:${s.id}:${msg.id}`; const options = msg.params.options || [];
      const request = { id, method: 'item/tool/requestUserInput', params: { threadId: s.id, turnId: this.runs.get(s.id)!.id, itemId: msg.params.toolCall?.toolCallId || id, questions: [{ id: 'permission', header: 'Antigravity permission', question: msg.params.toolCall?.title || 'Allow this tool?', isOther: false, isSecret: false, options: options.map((o: any) => ({ label: `${o.name} [${o.optionId}]`, description: o.kind })) }] } };
      this.questions.set(id, { request, nativeId: msg.id, sessionId: s.id, options });
      return this.emit({ type: 'agent:serverRequest', provider: 'agy', request });
    }
    if (msg.id != null && msg.method) return this.connection(s).send({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Client capability not supported' } });
    if (!s || !this.loaded.has(s.id) || !this.runs.has(s.id) || msg.method !== 'session/update') return;
    const u = msg.params.update; const run = this.runs.get(s.id)!;
    if (u.sessionUpdate === 'usage_update' && Number.isFinite(u.used) && u.used >= 0 && Number.isFinite(u.size) && u.size > 0) {
      s.tokenUsage = { ...s.tokenUsage, contextUsed: u.used, modelContextWindow: u.size };
      this.event(s, { event: 'token_usage', result: s.tokenUsage });
    }
    const planEntries = u.sessionUpdate === 'plan' ? u.entries
      : u.name === 'update_steps' ? (u.rawInput || u.args)?.steps?.map((step: any) => ({ content: step.title, status: step.status })) : null;
    if (Array.isArray(planEntries)) {
      const entries = planEntries.filter((entry: any) => typeof entry.content === 'string').map((entry: any) => ({ step: entry.content, status: entry.status === 'completed' ? 'completed' : entry.status === 'in_progress' ? 'inProgress' : 'pending' }));
      const itemId = `${run.id}-plan`;
      let item = run.turn.items.find((item: any) => item.id === itemId);
      if (!item) { item = { id: itemId, type: 'plan' }; run.turn.items.push(item); }
      Object.assign(item, { planEntries: entries, text: entries.map((entry: any, index: number) => `${index + 1}. ${entry.step}`).join('\n') });
      this.event(s, { event: 'plan', itemId, result: { planEntries: entries, text: item.text } });
    }
    if (u.sessionUpdate === 'agent_message_chunk' && u.content?.type === 'text') {
      let item = run.turn.items.at(-1);
      if (item?.type !== 'agentMessage') { item = { id: randomUUID(), type: 'agentMessage', text: '' }; run.turn.items.push(item); }
      item.text += u.content.text;
      this.event(s, { event: 'assistant_text', itemId: item.id, text: u.content.text, delta: true });
    }
    if (u.sessionUpdate === 'tool_call' || u.sessionUpdate === 'tool_call_update') {
      let item = run.turn.items.find((item: any) => item.id === u.toolCallId);
      if (!item) { item = { id: u.toolCallId, type: 'commandExecution', command: u.title || 'Tool', aggregatedOutput: '', status: 'inProgress' }; run.turn.items.push(item); }
      if (u.title) item.command = u.title;
      if (u.content) item.aggregatedOutput = u.content.map((x: any) => x.content?.text || x.text || '').join('\n');
      item.status = u.status === 'completed' ? 'completed' : u.status === 'failed' ? 'failed' : 'inProgress';
      this.event(s, { event: u.status === 'completed' ? 'tool_completed' : u.status === 'failed' ? 'tool_failed' : 'tool_started', toolCallId: u.toolCallId, toolName: item.command, command: item.command, summary: item.aggregatedOutput });
    }
  }
  private async finish(id: string, status: string, message?: string) {
    const s = this.sessions.get(id)!; const run = this.runs.get(id); if (!run) return;
    clearTimeout(run.timer); this.clearQuestions(id); this.runs.delete(id);
    run.turn.status = status === 'cancelled' ? 'interrupted' : status; run.turn.completedAt = now(); s.status = status; s.updatedAt = now();
    if (message && status === 'failed') run.turn.error = { message };
    await this.persist().catch(e => { message = `Could not save session: ${e.message}`; status = 'failed'; });
    if (message && status === 'failed') this.emit({ type: 'agent:event', provider: 'agy', sessionId: id, runId: run.id, event: 'error', message });
    this.emit({ type: 'agent:event', provider: 'agy', sessionId: id, runId: run.id, event: 'status', status, message });
  }
  private resolveQuestion(id: JsonRpcId, optionId?: string) {
    const q = this.questions.get(id); if (!q) return;
    const s = this.sessions.get(q.sessionId)!;
    this.connection(s).send({ jsonrpc: '2.0', id: q.nativeId, result: { outcome: optionId ? { outcome: 'selected', optionId } : { outcome: 'cancelled' } } });
    this.questions.delete(id); this.emit({ type: 'agent:serverRequestResolved', provider: 'agy', requestId: id });
  }
  private clearQuestions(id: string) { for (const [key, q] of this.questions) if (q.sessionId === id) this.resolveQuestion(key); }
  respond(id: JsonRpcId, result: any) {
    const q = this.questions.get(id); if (!q) throw new Error('This Antigravity permission request has expired');
    const answer = result?.answers?.permission?.answers?.[0];
    const option = q.options.find(o => answer === `${o.name} [${o.optionId}]`);
    this.resolveQuestion(id, option?.optionId);
  }
  pendingRequests() { return [...this.questions.values()].map(q => q.request); }
  stop() { for (const connection of this.connections.values()) connection.stop(); }
}
