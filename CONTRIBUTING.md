# Contributing to MCP Lens

[Tiếng Việt](docs/CONTRIBUTING.vi.md)

Start from a fresh clone of `main` using a Git client that supports SHA-256. Use the Node version in `.nvmrc`. Create a branch for your change. For isolated manual testing, run `npm start -- --ephemeral --port 4328`.

## Source map

| Area | Files |
| --- | --- |
| Local HTTP service, stdio wrapper and capture buffer | `src/server.js`, `src/cli.js`, `src/store.js` |
| Direct connections, OAuth and profiles | `src/client.js`, `src/servers.js`, `src/vault.js` |
| Model providers and agent loop | `src/providers.js`, `src/llm.js`, `src/playground.js` |
| History, replay and comparisons | `src/history.js`, `src/collections.js`, `public/replay.js` |
| Evaluations, benchmarking and protocol checks | `src/evaluations.js`, `src/benchmarks.js`, `src/protocol.js` |
| Browser UI | `public/`, `ui/components.css` and `ui/lens.css` |
| Fixtures and tests | `examples/` and `test/` |

## Before submitting a pull request

```sh
npm ci
npm run build:ui
npm test
npx playwright install chromium
npm run test:ui
git diff --check
```

Alternatively, set `CHROME_PATH` to an existing Chrome executable and skip the Chromium download. UI tests start a temporary server on port 4319. Keep it free. Tests use local fixtures without real API credentials.

- Commit generated `public/style.css` alongside changes to `ui/`. Include `package-lock.json` for dependency changes.
- Add a regression test for changes in behavior. Check narrow and wide screens for UI changes.
- Use synthetic payloads in fixtures and screenshots. Review `git diff --cached` for sensitive data. Follow the [security policy](SECURITY.md) when reporting security issues.
- Describe the change, how you tested it, and any impact on existing profiles or data. The [CI workflow](.github/workflows/regression.yml) checks generated CSS and runs Node and Playwright tests on macOS.

The performance scripts `node scripts/benchmark.js` and `node scripts/benchmark-history.js 10000 batch` use synthetic data. The regression runner `scripts/regression.js` can invoke real servers. Check the target environment before using it.
