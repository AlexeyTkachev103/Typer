# Quill development

- Keep all Git, source, npm, and test operations inside Ubuntu WSL.
- Keep this a local personal browser editor. Codex's ChatGPT login is the default provider; OpenAI-compatible API providers are explicit opt-in choices in Writing settings.
- Never fall back from the selected provider to another one. The global provider selection lives in `data/config/providers.json` (mode 0600); API keys stay on the server, are never returned to the browser, and are never logged.
- Keep suggestion and saving behavior in `src/core`; inject infrastructure adapters.
- Never persist ghost suggestions as draft text before acceptance.
- Preserve cancellation and request/revision checks on both sides of the WebSocket.
- Never expose credentials, arbitrary Codex RPC, shell execution, or private draft text in logs.
- Add behavior tests for changes. Run `npm run format:check`, `npm run lint`, `npm run build`, `npm test`, and `npm run test:e2e`.
- Browser tests use the test-only provider. Run `npm run smoke` separately when actual Codex inference must be verified; report authentication failures honestly.
- Do not commit `data/`, `.runtime/`, browser artifacts, or credentials.
