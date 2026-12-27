<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/logo-dark.svg">
    <img alt="yamabiko, a mountain with two ears and an open mouth" src="docs/assets/logo-light.svg" width="420">
  </picture>
</p>

<h3 align="center">Connect to any MCP server. Call it. See every word.</h3>

<p align="center">An open source debugger for the Model Context Protocol.<br>A desktop app and a command, for people who write MCP servers and clients.<br><a href="README.pt-BR.md">Português</a></p>

<p align="center">
  <a href="https://github.com/Joaopedroaquino/yamabiko/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/Joaopedroaquino/yamabiko/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <a href="https://github.com/Joaopedroaquino/yamabiko/releases/latest"><img alt="Release" src="https://img.shields.io/github/v/release/Joaopedroaquino/yamabiko?color=E8452C"></a>
  <a href="https://pkg.go.dev/github.com/Joaopedroaquino/yamabiko"><img alt="Go reference" src="https://pkg.go.dev/badge/github.com/Joaopedroaquino/yamabiko.svg"></a>
  <a href="LICENSE"><img alt="Apache 2.0" src="https://img.shields.io/badge/license-Apache_2.0-15171B"></a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: dark)" srcset="docs/assets/tape-dark.png">
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/tape-light.png">
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/film-dark.gif">
    <img alt="The app, for sixteen seconds: it gives an address for the client, shows each message while the client and the server talk, opens one that failed, and asks the same questions again. One answer changed" src="docs/assets/film-light.gif" width="860">
  </picture>
</p>

Claude calls your MCP server, and something goes wrong. Was it the model, the client or the server? You see none of them talk, so you guess.

Yamabiko stands in the middle and writes down what they say. Put it before the command of the server, in the configuration of any client:

```json
{
  "mcpServers": {
    "mine": { "command": "yamabiko", "args": ["listen", "--", "npx", "-y", "my-server"] }
  }
}
```

A server with an address works too. This gives you another address, for the client:

```bash
yamabiko listen -- https://example.com/mcp
```

The messages go through as they came, and the app shows them while they talk. What is left is a **tape**: a text file, one message per line. The rest follows from it.

- **See it.** Every message, both ways, with the time that it took. Also what a library would hide.
- **Compare it.** Ask the same questions tomorrow, and see which answers changed. That is a test, and nobody had to write it.
- **Say it again.** A tape can be a server. Your client works without the real one.

## Try it

With Go and Node, this opens the app with a teahouse, a small server that has one of each thing:

```bash
git clone https://github.com/Joaopedroaquino/yamabiko && cd yamabiko && make demo
```

## Install

The app is in the [releases](https://github.com/Joaopedroaquino/yamabiko/releases/latest), for macOS, Windows and Linux. It is not signed with a paid certificate, so the first time macOS and Windows ask if you trust it. On macOS, the answer is in System Settings, Privacy & Security.

The command alone, with Go:

```bash
go install github.com/Joaopedroaquino/yamabiko/cmd/yamabiko@latest
```

## The app

It is also a client, for when you want to do the talking.

- **A project is a file with `mcpServers`.** Claude Code, Claude Desktop and Cursor already use it, so there is nothing to import. Keep it in your repository, and the team has the same servers.
- **Each tool becomes a form**, or JSON if you prefer. It says what does not fit the schema, and still lets you send it. A server has to be tested with wrong values too.
- **Listen to another client** gives you what to paste in it, and opens the tape.
- **Ignore and check** leaves a changing field out of the comparison. **Restore and check** puts it back. Both ask the server again. The choice lasts until you close the tape.
- **When a server asks something in the middle of a call**, you get the question.
- **Secrets stay out of the file.** Write `${API_KEY}`, and the value is kept encrypted on your computer.
- **It speaks MCP 2026-07-28 and the versions before it**, over standard input and output or HTTP, and logs in with OAuth.

`⌘K` goes anywhere. `⌘↵` sends. On Windows and Linux, it is `Ctrl`.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/call-dark.png">
  <img alt="The app: servers on the left, the tools of one of them, a form made from the schema of a tool, its answer, and every message below" src="docs/assets/call-light.png" width="860">
</picture>

## The command

Everything that the app does with a tape, without a window. The server goes after the two dashes. It is a command or an address.

```bash
yamabiko listen -- npx -y my-server                                # stand in the middle
yamabiko look -- npx -y my-server                                  # what it has
yamabiko call forecast '{"city":"Kyoto"}' --tape kyoto.jsonl -- npx -y my-server
yamabiko check kyoto.jsonl -- npx -y my-server                     # did an answer change?
yamabiko echo kyoto.jsonl                                          # be that server
```

`check` exits with 1 when something is different, so it works in CI. An answer that has the time in it changes always: use `--ignore 'content[*].text'`, or `--shape` to compare only the fields and their types.

A server that does not exist yet is a tape that you write by hand. [This one](examples/weather.jsonl) has seven lines.

## What it does not do

- **`listen` for an address is only for this computer.** A client that runs somewhere else, like claude.ai, cannot reach it.
- **A tape has what was said.** If a tool answers with a password, it is in the tape. Read it before you share it. [SECURITY.md](SECURITY.md) says what is left out.
- **`check` asks again for real.** A tool that sends an e-mail sends it again.
- **`echo` only knows what it heard.** To another question, it says so.
- **It does not speak the old SSE transport.** Only stdio and Streamable HTTP.
- **A login lasts as long as the connection.** Nothing about it is written to the disk.
- **There is no model in it.** It shows what your server does, and not how well a model uses it. [MCPJam](https://github.com/MCPJam/inspector) does that.

The [MCP Inspector](https://github.com/modelcontextprotocol/inspector) is the official tool, and `npx` is enough to run it. Use it for a quick look. Yamabiko is for when you want to keep what you saw.

## Help

Yamabiko is new. The best help is a server that it does not understand: [open an issue](https://github.com/Joaopedroaquino/yamabiko/issues/new/choose) with the tape. [CONTRIBUTING.md](CONTRIBUTING.md) has where to start, and [AGENTS.md](AGENTS.md) says the same to whoever writes code with an agent.

## The name

_Yamabiko_ is the echo of a mountain in Japanese, and also the small creature that people thought was answering. It says back what it hears, and adds nothing.

[Apache 2.0](LICENSE)
