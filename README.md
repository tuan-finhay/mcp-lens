<p align="center">
  <img src="docs/mcp-lens.png" alt="MCP Lens" width="112" height="112">
</p>

# MCP Lens

**English** · [Tiếng Việt](README.vi.md)

**Think Wireshark or Charles for MCP.** Capture Model Context Protocol (MCP) traffic over stdio or HTTP, inspect JSON requests and responses, then replay a call to see what changed.

MCP Lens runs locally in your browser. Connect directly to a server, put Lens between an existing client and server, or follow an agent from its first prompt to its final tool result.

![Live traffic showing a local demo call and its JSON response](docs/live-traffic.png)

## Try it locally

Use Git with SHA-256 support and Node.js with npm. The tested version is recorded in [`.nvmrc`](.nvmrc). Copy the clone URL from **Code** on GitHub and replace `<clone-url>` below. If you downloaded the source ZIP, extract it and start in that directory.

```sh
git clone "<clone-url>" mcp-lens
cd mcp-lens
# If you use nvm, run nvm install here.
npm ci
npm start
```

Open [Live traffic](http://127.0.0.1:4318). In a second terminal, run `npm run demo` from the same directory. The demo sends eight tool calls to a local fixture. Select `search_documents` to inspect the response, then search for `Atlantis` to find the intentional error. No account, API key or client configuration is needed.

To keep this session in memory only, start with `npm start -- --ephemeral`. For another port, use `npm start -- --port 4328` and `npm run demo -- --port 4328` together. Stop Lens with Ctrl+C.

## Choose a workflow

| Goal | Where to start |
| --- | --- |
| Call a tool manually | **Direct client → Add server** supports local stdio processes and Streamable HTTP. Inspect the schema, edit the JSON arguments and run a tool. |
| Observe an existing client | **Connection guide** shows the stdio wrapper and HTTP proxy. A direct connection only captures Lens’s own calls. |
| Debug agent behavior | Configure an OpenAI-compatible provider in **Settings**, set tool permissions per server, then inspect LLM requests, tool calls and responses in **Agent Playground**. |
| Reproduce an issue | Search **History** by session, tool, server or time. Edit arguments in **Replay & compare** to compare JSON responses. |
| Improve a server | Inspect tool descriptions, schemas and payload costs in **Tool explorer**. Use **Analytics** and **Protocol validator** to investigate latency and protocol issues. |
| Compare models and tools | **Evaluations** uses mock tool results. **Benchmarks** runs against live servers. Both can use real models and incur charges. |

### Connect the sample server directly

From the project root, print the command and JSON argument list with this command.

```sh
node -e "console.log(process.execPath); console.log(JSON.stringify([require('node:path').resolve('examples/server.js')]))"
```

In **Direct client → Add server**, select **Local process · stdio**, paste those two lines into their respective fields and choose **Save & connect**. Run `get_weather` with `{"city":"Ho Chi Minh City"}`. The sample returns synthetic weather data.

### Capture an existing client

For stdio, set the client’s command to `node`. Use the absolute path to `src/cli.js` as the first argument, followed by `--name`, a label, `--`, then the original executable and arguments. Preserve the original environment. For example, to wrap the sample server, use this command from the repo root.

```sh
node src/cli.js --name demo -- node examples/server.js
```

The wrapper waits for MCP messages on stdin. Normally the client starts it. Use `--hub http://127.0.0.1:4328` before `--` if you changed the port.

For HTTP, replace the URL below with your upstream and start Lens with the following command.

```sh
npm start -- --upstream https://server.example/mcp
```

Point the client to `http://127.0.0.1:4318/mcp` and reconnect. Each Lens process proxies one upstream. The proxy forwards client authentication but does not implement OAuth discovery on behalf of the upstream. **Direct client** supports its own OAuth login.

## Privacy and platform support

- Lens listens on loopback. Use it on a trusted workstation. Keep the web interface and proxy off public networks.
- macOS is the tested platform. Saved credentials and profiles use macOS Keychain. Use `--ephemeral` to try Lens on other platforms or skip persistence.
- History stores original payloads in an unencrypted SQLite file under `~/.mcp-lens/`, scoped by port. Review retention in **Settings**. Inspect exports for sensitive data before sharing.
- A configured LLM can receive prompts, tool definitions and results. Check provider settings and tool permissions before running an agent. Replay and benchmarks can repeat actions on real servers.

## Project resources

[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Vietnamese setup guide](docs/SETUP.md) · [Vietnamese feature guide](docs/GUIDE.md)

MCP Lens is licensed under [Apache-2.0](LICENSE). See [NOTICE](NOTICE) for third-party components.
