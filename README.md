# Quill

A quiet, local browser editor with inline AI continuations. Write plain text or Markdown, pause for a suggestion, then accept it with Tab or try another with Shift+Tab.

Quill runs in Ubuntu WSL and opens in your Windows browser. By default it uses **Codex signed in with ChatGPT**. You can instead choose an API provider such as OpenAI, OpenRouter, Ollama Cloud, or a local Ollama model (see [Model providers](#model-providers)). Quill only ever calls the provider you selected; it never falls back to another one.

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

## Model providers

Open **Writing settings → Model provider** and pick a provider:

| Provider                   | Default base URL                                          | API key  |
| -------------------------- | --------------------------------------------------------- | -------- |
| ChatGPT (Codex login)      | — (uses `codex login`)                                    | —        |
| OpenAI API                 | `https://api.openai.com/v1`                               | Required |
| OpenRouter                 | `https://openrouter.ai/api/v1`                            | Required |
| Anthropic (Claude)         | `https://api.anthropic.com/v1`                            | Required |
| Google Gemini              | `https://generativelanguage.googleapis.com/v1beta/openai` | Required |
| Groq                       | `https://api.groq.com/openai/v1`                          | Required |
| DeepSeek                   | `https://api.deepseek.com`                                | Required |
| Ollama (local)             | `http://127.0.0.1:11434/v1`                               | No       |
| Ollama Cloud               | `https://ollama.com/v1`                                   | Required |
| LM Studio (local)          | `http://127.0.0.1:1234/v1`                                | No       |
| Custom (OpenAI-compatible) | Any URL that serves `/chat/completions`                   | Optional |

For an API provider, adjust the base URL if needed, paste your key, and choose **Save and connect**. Then pick a model from the list or type any model ID. Anthropic and Gemini are reached through their OpenAI-compatibility endpoints.

- **Your choice is remembered.** The selected provider and each provider's last model apply to all drafts and survive reloads and restarts. They are stored in `data/config/providers.json`.
- **Keys stay on this computer.** The key is saved in that file with owner-only permissions (0600). It is never sent back to the browser — the field shows only “Saved …abcd” — and is never logged. Leave the field blank to keep a saved key; use **Remove saved key** to delete it. Keys are only sent over `https`, except to `localhost`/`127.0.0.1`.
- **API usage is billed by that provider.** Suggestions use your API account's credits or rate limits.
- **Ollama Cloud:** create a key at <https://ollama.com/settings/keys>, paste it, and choose **Save and connect**. The model list shows the hosted cloud models (for example `glm-5.2`); nothing is downloaded and no local Ollama is needed. Because that list is public, a wrong key is reported when the first suggestion runs. Cloud usage counts against your Ollama plan.
- **Ollama in WSL:** install and run it in Ubuntu (`ollama serve`, then `ollama pull llama3.2`). If Ollama or LM Studio runs on Windows instead, WSL can reach it at `127.0.0.1` only with mirrored networking (`networkingMode=mirrored` in `.wslconfig`); otherwise use the Windows host IP as the base URL and start Ollama with `OLLAMA_HOST=0.0.0.0`.
- Reasoning models that stream a leading `<think>…</think>` block have it hidden from the suggestion.

## Write

Use the sun/moon button beside Writing settings to switch between light and dark themes. Quill starts with your system theme and remembers a manual choice in this browser across reloads and drafts.

| Action                             | Shortcut         |
| ---------------------------------- | ---------------- |
| Accept the completed continuation  | Tab              |
| Request a different continuation   | Shift+Tab        |
| Dismiss or cancel                  | Escape           |
| Request a continuation manually    | Ctrl+Space       |
| Rephrase the sentence(s) at cursor | Alt+R, then 1–5  |
| Leave the editor with the keyboard | Escape, then Tab |
| Undo an accepted continuation      | Ctrl+Z / Cmd+Z   |

- Automatic suggestions start after 900 ms without typing and propose 2–3 sentences, up to roughly 120 words.
- **Rephrase:** put the cursor in a sentence, or select text across several sentences, then press **Alt+R** or click **Rephrase** under the text. Choose a mode: **1** Rephrase, **2** Shorter, **3** Simpler, **4** More formal, **5** Fix grammar. Quill always rewrites whole sentences; a selection grows to the full sentences it touches. The original is shown struck through with the rewrite after it: **Tab** replaces it, **Shift+Tab** asks for another version in the same mode, **Esc** keeps the original, and **Ctrl+Z** undoes a replacement. Rewrites follow your role prompt, style, and language, keep facts and citations, and work with any model provider. Up to about 6,000 characters can be rewritten at once.
- Suggestions stream as faint text. They are saved only after you accept them. Tab waits while generation is incomplete.
- Moving the cursor, typing, opening panels, changing settings, or changing documents clears the old suggestion.
- Use Library to create, rename (through the document title), reopen, import, or delete drafts. The main Export button downloads Markdown; Library also offers plain-text export.
- Writing settings include a role prompt, brief, pasted source notes, language, style, and automatic suggestions, saved per draft, plus the model provider and model, which apply to all drafts.
- Paste your custom writing instructions into **Writing settings → Role prompt**. Specify the role, tone, terminology, and formatting rules in any language. The prompt is optional, saved separately for each draft, and included in every continuation and alternative. Its specific writing rules take precedence over generic style defaults; suggestions still use the short inline format and preserve factual integrity. Changing the role cancels the current suggestion.
- For an empty document, enter a brief and press Ctrl+Space, or start writing.
- Quill can draft from your notes but does not verify scientific claims or search for sources. Missing evidence is requested through placeholders rather than invented references.

## Saving and recovery

Drafts and settings are saved under `data/` as versioned JSON files. Save operations replace files atomically. UUID filenames prevent title-based path traversal. Each update checks the saved revision; an outdated tab cannot overwrite a newer save.

Unsaved edits are also kept in that browser tab's session storage to survive reloads. If a save fails, keep the tab open and use **Save a copy**, **Export edits**, or **Retry save**. **Reload saved version** explicitly discards that tab's pending edits.

Back up the `data/` directory or export your documents. `data/config/providers.json` contains any saved API keys, so keep backups private or exclude that file. Set `QUILL_DATA_DIR` to use another location. Import and editing limits are 160,000 characters per draft, 60,000 for notes, 30,000 for the role prompt, and 12,000 for the brief. All supplied draft text, writing instructions, and notes become context for the AI request.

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

The automated suite uses a test-only writing provider, a local fake OpenAI-compatible endpoint, and temporary draft directories. It does not consume account usage, contact real providers, or touch personal drafts. Browser tests exercise real HTTP, WebSocket, storage, and editor behavior. The test server waits for an explicit readiness message to avoid WSL's slow connection probe for unused ports.

`npm run smoke` is separate: it sends a short synthetic writing request through the provider currently selected in Writing settings (your Codex login by default), prints time to first text and completion, and saves the outcome in `.runtime/smoke-result.json`. It exits unsuccessfully if authentication or inference fails.

## Architecture

- `src/client`: React interface, CodeMirror decorations, keyboard controls, HTTP and WebSocket adapters.
- `src/core`: suggestion lifecycle and revision-aware autosave/recovery, independent of React.
- `src/shared`: typed contracts and input validation.
- `src/server`: Fastify API, atomic document storage, Codex JSONL transport, provider settings and routing, the OpenAI-compatible streaming adapter, and writing prompts.
- `tests`: unit, transport, API, WebSocket, and Playwright browser tests.

REST: `GET /api/health`, `GET /api/status` (for the selected provider), `GET /api/providers` (keys redacted), `PUT /api/providers/:id` (`baseUrl`, `apiKey`, `clearKey`, `model`, `activate`), and document list/create/get/update/delete under `/api/documents`. Updates/deletes require `expectedRevision`; conflicts return 409.

WebSocket: `/api/suggestions` accepts `suggest` and `cancel` messages. Responses are `delta`, `done`, `error`, or `cancelled`, identified by request ID and editor revision. The server serializes generation, interrupts cancelled turns, and rejects obsolete output.

The backend keeps one Codex app-server child alive over stdio, creates fresh ephemeral contexts, and unloads them afterward. Tools, connectors, plugins, hooks, web access, and subagents are disabled through child-specific configuration, with a read-only sandbox and no approval execution. Global Codex configuration and authentication files are not edited by Quill. Credentials remain managed by Codex and never enter the browser. Child stderr and document text are not logged. The Codex child is stopped while another provider is selected.

API providers are called from the server with streaming `POST {baseUrl}/chat/completions` (no tools), using the same writing instructions, 60-second timeout, and length limit as Codex. Cancelling a suggestion aborts the HTTP request. Provider errors are shown as short messages with any key redacted.

The service binds to loopback and validates Host and Origin headers. It provides no arbitrary command or Codex RPC endpoint. This version is intended for personal, local use, without public hosting, multi-user authentication, PDF ingestion, web research, or collaboration.

Codex App Server is versioned and includes experimental surfaces. Re-run the integration and live smoke tests after upgrading Codex. See [OpenAI's App Server documentation](https://learn.chatgpt.com/docs/app-server).
