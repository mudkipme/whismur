# Connect an AI agent with MCP

Whismur's self-hosted server includes a [Model Context Protocol](https://modelcontextprotocol.io/) endpoint. Connect your agent to the same library you use in the web app. No extra process or Whismur AI provider is required.

::: warning Privacy
Whismur has no login. Keep the server on a trusted network or behind an authenticating reverse proxy. A connected agent can read recordings' transcripts and notes and submit links for processing. If your agent uses a cloud model, the text it retrieves may leave your network.
:::

## Connect

Select **Streamable HTTP** in your MCP client and enter `http://localhost:8000/mcp`. Replace `localhost` with the Whismur host if your agent runs elsewhere. Use the address reachable from the agent, including when it runs in a container.

For Codex, add this entry to `~/.codex/config.toml`:

```toml
[mcp_servers.whismur]
url = "http://localhost:8000/mcp"
```

For Claude Code, run:

```sh
claude mcp add --transport http whismur http://localhost:8000/mcp
```

Reconnect the client and ask **“Which speech models are available in Whismur?”** This checks the connection without creating a task. A browser GET to the endpoint returns 405 because Whismur uses stateless POST requests.

## Try it

- “Search all recordings for ‘launch date’. Read the surrounding discussion and cite the recording, speaker and timestamp for each decision.”
- “Compare the last two design reviews. Which open questions from the first did we resolve in the second? Check the transcripts against the saved notes.”
- “Transcribe this video link with speaker labels. When it finishes, give me a chapter list with start times.”

For a local file, upload it through **Tasks** first. The agent can then find it by title. Download a speech model in **Models** before starting your first transcription.

## Tools

| Tool | Purpose |
| --- | --- |
| `list_models` | Discover downloaded models and the default. |
| `transcribe_url` | Queue an HTTP(S) link with optional model, language and speaker labels. Each call creates a task. |
| `get_task` | Check progress, failure details and completion by task ID. |
| `list_tasks` | Browse newest first, filtering by title or status. |
| `search_transcripts` | Find a case-insensitive phrase within a segment across the library or in one task. |
| `read_transcript` | Read consecutive segments with speaker labels and times in seconds. |
| `get_notes` | Retrieve existing summaries and mind maps. |

Listing tasks, searching and reading accept `offset` and `limit` (default 25, maximum 100). Pass the returned `next_offset` to continue until it is null. To read around a search match at index 42, use its `task_id` with `offset: 39` and `limit: 7`.

Only `transcribe_url` changes the library. Disable that tool in your client for a read-only workflow.
