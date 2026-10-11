# Quill

A quiet, local browser editor with inline Codex continuations. Write plain text or Markdown, pause for a suggestion, then accept it with Tab or try another with Shift+Tab.

Quill runs in Ubuntu WSL and opens in your Windows browser. It uses **Codex signed in with ChatGPT**. It does not accept API keys or fall back to API billing.

## Start

Requirements: Node.js 22.12+ (tested with 22.22.1), npm, and Codex CLI in WSL (tested with 0.147.0).

In Ubuntu:

```bash
cd /home/mr/production/Quill
npm ci
npm run build
npm start
```

Open **http://localhost:3000** in your Windows browser. Keep the terminal running; Ctrl+C stops it. On the existing installation, dependencies and the build are already present, so `npm start` is sufficient.

From PowerShell:

```powershell
wsl -d Ubuntu -- bash -lc "cd /home/mr/production/Quill && npm start"
```

If port 3000 is already in use, stop your existing Quill process before starting a second copy. To intentionally use another port: `QUILL_PORT=3002 npm start`.

## Connect ChatGPT

Sign in to Codex inside WSL:

```powershell
wsl -d Ubuntu -- /home/mr/.local/bin/codex login
```

Complete the browser login, then choose **Writing settings → Check connection** in Quill. Your Windows Codex app login is separate from the WSL CLI login. A cached `codex login status` can say “Logged in” even when the server rejects an expired or invalid credential.

If your Codex executable is elsewhere, set `QUILL_CODEX_BIN` to its absolute path. Quill first checks that override, then `~/.local/bin/codex`, then PATH.

Suggestions consume your account's Codex allowance. A model appearing in the catalog does not guarantee access to it; a successful generation verifies inference access. Latency depends on model, context, and account availability. There is no automatic paid fallback.

## Write

Use the sun/moon button beside Writing settings to switch between light and dark themes. Quill starts with your system theme and remembers a manual choice in this browser across reloads and drafts.

| Action                             | Shortcut         |
| ---------------------------------- | ---------------- |
| Accept the completed continuation  | Tab              |
| Request a different continuation   | Shift+Tab        |
| Dismiss or cancel                  | Escape           |
| Request a continuation manually    | Ctrl+Space       |
| Leave the editor with the keyboard | Escape, then Tab |
| Undo an accepted continuation      | Ctrl+Z / Cmd+Z   |

- Automatic suggestions start after 900 ms without typing and propose 2–3 sentences, up to roughly 120 words.
- Suggestions stream as faint text. They are saved only after you accept them. Tab waits while generation is incomplete.
- Moving the cursor, typing, opening panels, changing settings, or changing documents clears the old suggestion.
- Use Library to create, rename (through the document title), reopen, import, or delete drafts. The main Export button downloads Markdown; Library also offers plain-text export.
- Writing settings include a role prompt, brief, pasted source notes, language, style, model, and automatic suggestions.
- Paste your custom writing instructions into **Writing settings → Role prompt**. Specify the role, tone, terminology, and formatting rules in any language. The prompt is optional, saved separately for each draft, and included in every continuation and alternative. Its specific writing rules take precedence over generic style defaults; suggestions still use the short inline format and preserve factual integrity. Changing the role cancels the current suggestion.
- For an empty document, enter a brief and press Ctrl+Space, or start writing.
- Quill can draft from your notes but does not verify scientific claims or search for sources. Missing evidence is requested through placeholders rather than invented references.

## Saving and recovery

Drafts and settings are saved under `data/` as versioned JSON files. Save operations replace files atomically. UUID filenames prevent title-based path traversal. Each update checks the saved revision; an outdated tab cannot overwrite a newer save.

Unsaved edits are also kept in that browser tab's session storage to survive reloads. If a save fails, keep the tab open and use **Save a copy**, **Export edits**, or **Retry save**. **Reload saved version** explicitly discards that tab's pending edits.

Back up the `data/` directory or export your documents. Set `QUILL_DATA_DIR` to use another location. Import and editing limits are 160,000 characters per draft, 60,000 for notes, 30,000 for the role prompt, and 12,000 for the brief. All supplied draft text, writing instructions, and notes become context for the AI request.

## Development and verification

```bash
npm run dev
# Open http://localhost:5173 (frontend); backend remains on 3000.
```

Stop an existing production server on port 3000 before running the development backend.

```bash
npm run format:check
npm run lint
npm run typecheck
npm test
npm run build
npx playwright install chromium
npm run test:e2e
npm audit
npm run smoke
```

The automated suite uses a test-only writing provider and temporary draft directories. It does not consume account usage or touch personal drafts. Browser tests exercise real HTTP, WebSocket, storage, and editor behavior. The test server waits for an explicit readiness message to avoid WSL's slow connection probe for unused ports.

`npm run smoke` is separate: it sends a short synthetic writing request through your actual Codex login, prints time to first text and completion, and saves the outcome in `.runtime/smoke-result.json`. It exits unsuccessfully if authentication or inference fails.

## Architecture

- `src/client`: React interface, CodeMirror decorations, keyboard controls, HTTP and WebSocket adapters.
- `src/core`: suggestion lifecycle and revision-aware autosave/recovery, independent of React.
- `src/shared`: typed contracts and input validation.
- `src/server`: Fastify API, atomic document storage, Codex JSONL transport, and writing prompts.
- `tests`: unit, transport, API, WebSocket, and Playwright browser tests.

REST: `GET /api/health`, `GET /api/status`, and document list/create/get/update/delete under `/api/documents`. Updates/deletes require `expectedRevision`; conflicts return 409.

WebSocket: `/api/suggestions` accepts `suggest` and `cancel` messages. Responses are `delta`, `done`, `error`, or `cancelled`, identified by request ID and editor revision. The server serializes generation, interrupts cancelled turns, and rejects obsolete output.

The backend keeps one Codex app-server child alive over stdio, creates fresh ephemeral contexts, and unloads them afterward. Tools, connectors, plugins, hooks, web access, and subagents are disabled through child-specific configuration, with a read-only sandbox and no approval execution. Global Codex configuration and authentication files are not edited by Quill. Credentials remain managed by Codex and never enter the browser. Child stderr and document text are not logged.

The service binds to loopback and validates Host and Origin headers. It provides no arbitrary command or Codex RPC endpoint. This version is intended for personal, local use, without public hosting, multi-user authentication, PDF ingestion, web research, or collaboration.

Codex App Server is versioned and includes experimental surfaces. Re-run the integration and live smoke tests after upgrading Codex. See [OpenAI's App Server documentation](https://learn.chatgpt.com/docs/app-server).
