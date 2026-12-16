# Antigravity instance

Antigravity is the `agy` provider. It uses `agy acp --stdio` and the server user's existing CLI login. The console does not import native AGY conversations; only sessions created here appear in its AGY list.

Run `npm ci`, `npm run generate:codex-protocol`, `npm run typecheck`, and `npm run build:proxy`. Start with `bash scripts/agy-instance.sh start`. Stop the instance's process with SIGTERM; do not stop another console instance.

Configure `.env.local` with a free internal `PORT`, `HOST=127.0.0.1`, `NEXT_PUBLIC_BASE_PATH=/codex_web_cursor`, a unique `CODEX_WEB_SECRET`, and separate `CODING_AGENT_CONSOLE_STATE_DIR` and `CODEX_WEB_FORK_STATE_DIR`. Keep login password/token and proxy addresses private. Set `AGY_PROXY_URL` to the operator's working proxy; it overrides selective proxy routing for AGY alone. `AGY_BIN` optionally selects a CLI binary. Set `CODEX_WEB_FEISHU_NOTIFY=off` for this test instance.

Map the gateway subpath to the internal port with the prefix removed, with WebSocket forwarding and buffering disabled. Build and runtime base paths must match. Browser preferences, drafts, appearance, and navigation use a deployment prefix; authentication cookies use the subpath.

Supported: model selection, default/plan modes, streaming text, tools, explicit permission answers, queueing, cancel, continuation after restart, rename, archive, and existing project/diff views. Native CLI accounts and native histories are shared with the terminal; private console state is separate. Do not run smoke tests against existing user sessions or working projects.

Unsupported UI features are disabled: historical import, fork, images, steering, plugins, MCP management, and separate effort control. Model variants represent reasoning levels. Permissions retain the CLI's defaults; rejecting or dismissing a permission does not grant it.

`npm run test:agy` uses a fake ACP process without network access. `npm run test:agy-live` creates a temporary workspace and a new real native conversation, consumes model quota, and checks continuation and restart. Run it with the same proxy environment as the CLI. The live script never opens old sessions.

Usage: the header shows the selected model group’s remaining 5-hour and weekly quota. Session settings shows both shared quota groups, reset times, last update, and manual refresh. Quotas refresh at most once a minute unless requested explicitly, and after completed turns. A failed refresh retains previous data with a stale indicator; it does not disable chat. Unknown reset times stay unavailable. Session runtime also shows reported last input/output/cache tokens and context usage, persisted with the session. These are separate from account quota; no cumulative total is invented.

Plan: native Plan mode and both ACP plan updates and Antigravity update_steps events are supported. A completed plan offers Execute plan, which sends a new Agent-mode turn. Running, failed, cancelled, or superseded plans cannot execute an older reply. Tool permissions still require explicit answers.

The consolidated service uses the original `/codex_web_cursor/` gateway path. The former `/codex_web_cursor_agy/` path redirects to it; only one application process runs. Runtime data should live outside the checkout so replacing source does not remove conversations or uploads.
