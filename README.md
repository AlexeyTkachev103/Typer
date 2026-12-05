# Typer

**A local AI writing editor that keeps the writer in control.**

Typer is a browser editor for plain text and Markdown. Instead of switching between a draft and a chat window, you can preview the next few sentences right at the cursor. Nothing enters the draft until you accept it.

![Typer showing an inline continuation in indigo, with Accept, Try again, and Dismiss controls below the sample draft](docs/images/typer-editor.png)

## What you can do

- **Keep writing.** Pause for a streamed continuation, or request one with `Ctrl+Space`. Press `Tab` to accept, `Shift+Tab` to try another, or `Esc` to dismiss.
- **Revise in place.** Preview a rewrite of the current sentence or a selection. Rephrase, shorten, simplify, make it more formal, or fix grammar. Use `Alt+R` to open the menu.
- **Manage drafts locally.** Keep multiple drafts, import `.md` or `.txt`, and export either format. Each draft can have its own writing brief, source notes, and tone instructions.
- **Choose the model.** Use ChatGPT through Codex by default, or select an OpenAI-compatible provider such as OpenAI, OpenRouter, Ollama, or LM Studio. Typer never switches providers behind your back.

## Engineering highlights

| Design decision                        | How it works                                                                                                                                                                                   |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Keep previews separate from draft text | [CodeMirror decorations](src/client/Editor.tsx) show suggestions without editing the document. Acceptance is a single undoable edit.                                                           |
| Ignore stale suggestions               | [Suggestion state](src/core/suggestions.ts) tracks request IDs and draft revisions. Typing, moving the cursor, or switching drafts cancels the previous preview.                               |
| Protect saved work                     | [Autosave](src/core/session.ts) keeps a recovery copy in the current browser tab. [Atomic writes and revision checks](src/server/store.ts) prevent an older tab from overwriting a newer save. |
| Separate model access from editing     | [Provider adapters](src/server/providerRouter.ts) keep credentials and provider calls on the local server. The editor uses the same suggestion workflow for each provider.                     |

**Built with** TypeScript, React, CodeMirror, Vite, Fastify, and WebSockets. Tests use Vitest and Playwright with test providers and temporary drafts.

## Run locally

Use **Ubuntu in WSL**, Node.js **22.12+**, and npm. Install the [Codex CLI](https://developers.openai.com/codex/cli/) in WSL if you want to use ChatGPT.

```bash
git clone https://github.com/AlexeyTkachev103/Typer.git
cd Typer
npm ci
npm run build
npm start
```

Open <http://localhost:3000>. For ChatGPT, run `codex login` in WSL and choose **Writing settings → Check connection**. To use another provider, choose it under **Writing settings → Model provider**, enter its connection details, and select **Save and connect**.

Typer is for personal use on `localhost`, not public hosting. Drafts are stored in `data/` by default. When you request a suggestion, relevant draft text and writing instructions are sent to the provider you selected. Use a local model if you want inference to stay on your machine, and keep `data/config/providers.json` private because it can contain saved API keys.

Existing `QUILL_*` overrides still work: `QUILL_PORT` changes the port, `QUILL_DATA_DIR` changes the storage directory, and `QUILL_CODEX_BIN` overrides the Codex executable.

## Development

Run `npm run dev` in WSL and open <http://localhost:5173>. Stop any production server using port 3000 before starting development.

```bash
npm run format:check
npm run lint
npm run build
npm test
npx playwright install chromium
npm run test:e2e
```

## License

Typer is licensed under the [MIT License](LICENSE).
