# AgentMemory

**Local shared preferences for MCP clients · v0.1.0-beta.3** | [简体中文](README.zh-CN.md) | [AI 接入指南](AI接入.md)

Keep reusable preferences in a local SQLite database. One client can propose “lead with the conclusion, except for retrospectives”; after review, another client using the same installation can retrieve it. Project notes stay separate. The optional semantic engine and panel are Chinese-first.

## Upgrading from beta.1 or beta.2

Stop all clients, workers and the panel, then back up the entire old installation. Set up the new version in a fresh folder. Copy the complete old `data/` directory into it without overwriting another database. To reuse verified weights, copy `models/` and run the optional setup again. Check the panel before repointing and restarting your clients. Never run both versions against the same database. Roll back with the original backup.

Automatic suggestions now require review, including quick rules and optional local extraction. Existing records are unchanged. The panel shows diffs, possible conflicts, per-version hits and a 90-day inactivity reminder. See [optional hook examples](HOOKS.md) for Codex and Antigravity.

## Try without models

Start with a fresh folder on Windows x64 and Node.js 24.2+ with npm. Run `setup.cmd` in a terminal, or:

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm test
npm run preview
```

Visit `http://127.0.0.1:17864` for fictional in-memory examples. Stop with Ctrl+C. `npm run panel` uses the real shared database at port 17863. Neither command configures an agent. Other operating systems have not been verified.

## Use from an agent

Ask your agent to read [AI接入.md](AI接入.md) in the installation directory and verify the connection inside your client. The 24 profiles include version variants and generic templates, not 24 independently verified apps.

```sh
node adapters/link.mjs list
node adapters/link.mjs doctor
node adapters/link.mjs show cursor
node adapters/link.mjs plan cursor
```

These commands do not edit client settings. `doctor` opens or initializes the installation's database. After reviewing the target, use `node adapters/link.mjs install cursor --apply` only with permission. Use `--file` for non-default paths. Default `review` offers `recall`, `memory_status` and `suggest_memory`; `--mode read` omits suggestions. Only `--mode full` enables direct writes and deletion through the compact tool. Do not add `shared-memory` alongside legacy `agent-memory`. Existing permissions and hook settings do not change automatically. The restricted modes cannot be combined with project binding or the Codex hook.

For CLI-only agents, pipe a JSON action to `node adapters/link.mjs call`. For trusted local backends only, `node adapters/http.mjs read` supports authenticated loopback Streamable HTTP, SSE and [REST](adapters/openapi.json). Supply `AGENT_MEMORY_HTTP_TOKEN` securely as 32 random bytes encoded as hex; never expose this service publicly. No listener or hook is installed by default. Run `npm run test:adapters` for isolated protocol tests.

The legacy `node scripts/config.mjs` prints a **full-access** local stdio configuration. Use the same installation directory in every client. Never publish this machine-specific output.

The compact server exposes `memory`. Example arguments:

```json
{"action":"recall","query":"汇报格式","limit":3}
```

| Action | Meaning |
| --- | --- |
| `recall` | Query by topic. Up to 3 results by default, `limit` 1–20, `next` becomes `offset`; `detail:true` includes metadata. |
| `suggest_memory` | Submit `name`, `value` and, for edits, `previous` for human approval. |
| `remember` | Direct shared write only when authorized. Updating an existing entry requires its previous value. |
| `forget` | Delete an active entry using `name` and exact `previous`. Manage expired entries in the panel. |
| `memory_status` | Inspect optional background extraction jobs, optionally by `id`. |

Remove `--compact` for five separate tools and distinct read/write permissions. Do not automatically approve the combined tool. Passing a project directory as the last argument exposes that project's `MEMORY.md` as an additional read-only `project_memory` tool. Do this only in a project-specific configuration, never globally. A connection alone does not guarantee automatic recall or saving.

Single-line values accept up to 10,000 Unicode code points after trimming. Values longer than 1,000 are split in order, preferring sentence boundaries. A match returns the complete preference as one result. `detail:true` also includes ordered `parts` for long values. For edits and deletion pass the full `value` as `previous`. Long reminders use more context; privacy and scope checks still apply.

## Optional local models

| Install after base | Function | Verify |
| --- | --- | --- |
| `npm run setup:semantic` | Chinese BGE retrieval on CPU, about 95 MB of weights | `npm run test:semantic` |
| `npm run setup:full` | BGE plus optional Qwen classification, about 2.6 GB total weights, Windows x64, Vulkan-capable GPU | `npm run test:full` |

These commands replace the engine dependencies. Choose one, stop active services first, and restart afterwards. npm dependencies require additional space. The downloader checks SHA-256 before installing. See [third-party notices](THIRD_PARTY.md) for model origins and offline filenames. The main model proposes complex preferences by default; local extraction is opt-in. GPU scheduling requires `nvidia-smi`. The first large semantic search may be slow. The optional Chinese `UserPromptSubmit` adapter is described in [the Chinese guide](README.zh-CN.md#自动化与边界); no hook is installed automatically.

## Data boundaries

- `data/preferences.sqlite` is plaintext. Tool restrictions do not sandbox clients with local shell or file access. The local panel has no login. Do not expose it on a network.
- Store only non-sensitive, reusable preferences. Filters are not a guarantee. A client can send recalled data to its model provider. Deletion does not erase chat history. Never store credentials, transcripts or project-specific content.
- Run tests serially. They use synthetic records in `demo/`, `audit-run/` or memory. Do not repurpose test directories for personal data. Do not commit databases, models, generated config or personal notes.

**Release status:** public beta. No license for the original project code has been selected yet. Third-party rights remain with their respective owners.
