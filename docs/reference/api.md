# REST API

Everything the web app does goes through a JSON API on the same port, so you can script Whismur or connect it to other tools. Like the web app, the API has no authentication.

Errors return an HTTP error status with a JSON body: `{"detail": "..."}`.

## Quick examples

```bash
# Transcribe a file: the file is the request body, options go in the query string
curl --data-binary @talk.mp4 \
  'http://localhost:8000/api/tasks/upload?filename=talk.mp4&model=large-v3-turbo'

# Transcribe a link
curl -H 'content-type: application/json' \
  -d '{"url": "https://www.youtube.com/watch?v=...", "model": "large-v3-turbo"}' \
  http://localhost:8000/api/tasks

# Check on it
curl http://localhost:8000/api/tasks/<id>

# Download subtitles when it's done
curl -OJ http://localhost:8000/api/tasks/<id>/export/srt
```

### Task options

| Option | Default | Description |
| --- | --- | --- |
| `model` | `WHISMUR_DEFAULT_MODEL` | A downloaded transcription model |
| `language` | auto-detect | Language code such as `en` or `zh`, for models that accept a hint |
| `speaker_labels` | `false` | Label speakers; needs the speaker detection models |
| `filename` | `audio` | Upload only: the original file name, used for the title |

For uploads, pass them in the query string. For links, pass them in the JSON body next to `url`.

A task's `status` moves through `preparing`, `queued` and `running` to `completed`, `failed` or `cancelled`. `progress` goes from 0 to 1 while it runs.

## Endpoints

### System and models

| Method | Path | Description |
| --- | --- | --- |
| GET | `/api/system/health` | Health check |
| GET | `/api/system/gpu` | GPU availability and device count |
| GET | `/api/models` | Models and their download status |
| POST | `/api/models/{name}/download` | Start downloading a model |
| DELETE | `/api/models/{name}` | Delete a downloaded model |

### Tasks and transcripts

| Method | Path | Description |
| --- | --- | --- |
| POST | `/api/tasks` | Create a task from a link (JSON) |
| POST | `/api/tasks/upload` | Create a task from a file (raw request body) |
| GET | `/api/tasks` | List all tasks, newest first |
| GET | `/api/tasks/{id}` | One task, with status and progress |
| PATCH | `/api/tasks/{id}` | Rename: `{"title": "..."}` |
| POST | `/api/tasks/{id}/cancel` | Stop a task in progress |
| DELETE | `/api/tasks/{id}` | Delete a task with its transcript, audio and AI content |
| GET | `/api/tasks/{id}/transcript` | Segments: `[{start, end, text, speaker}]` |
| GET | `/api/tasks/{id}/export/{format}` | Download as `txt`, `srt` or `vtt` |
| GET | `/api/tasks/{id}/audio` | Stream the audio (supports Range); add `?download` to save it |

### AI

| Method | Path | Description |
| --- | --- | --- |
| GET | `/api/ai/providers` | Providers and whether they are connected |
| POST | `/api/ai/providers` | Add an OpenAI-compatible endpoint: `{"name", "base_url", "api_key", "local"}` |
| PATCH | `/api/ai/providers/{id}` | Mark an added endpoint as a local LLM sharing the GPU: `{"local"}` |
| GET | `/api/ai/models` | Models from connected providers, with the reasoning efforts each accepts (`thinking_levels`) |
| GET | `/api/ai/recent-models` | The latest models used, newest first: `[{"provider", "model", "thinking_level"}]` |
| GET | `/api/ai/templates` | Built-in and custom templates; `POST`, `PUT` and `DELETE` manage custom ones |
| GET | `/api/tasks/{id}/summaries` | A transcription's summaries |
| POST | `/api/tasks/{id}/summaries` | Start one: `{"template_id", "provider", "model"}` |
| POST | `/api/summaries/{id}/cancel` | Stop a running summary |
| DELETE | `/api/summaries/{id}` | Delete a summary |
| GET | `/api/tasks/{id}/mindmaps` | A transcription's mind maps |
| POST | `/api/tasks/{id}/mindmaps` | Start one: `{"provider", "model"}` |
| POST | `/api/mindmaps/{id}/cancel` | Stop a running mind map |
| DELETE | `/api/mindmaps/{id}` | Delete a mind map |
| GET | `/api/tasks/{id}/chats` | A transcription's chats |
| POST | `/api/tasks/{id}/chats` | Start a chat with a question: `{"text", "provider", "model"}` |
| GET | `/api/chats/{id}/messages` | A chat's questions and answers |
| POST | `/api/chats/{id}/messages` | Ask a follow-up: `{"text", "provider", "model"}` |
| POST | `/api/chats/{id}/stop` | Stop the answer in progress |
| DELETE | `/api/chats/{id}` | Delete a chat |

`provider` and `model` are the `provider` and `id` fields from `/api/ai/models`. Each of these requests also takes an optional `thinking_level` (`off`, `minimal`, `low`, `medium`, `high`, `xhigh` or `max`); a level the model does not support runs at the nearest one it does.

### Live updates

`GET /api/events` is a [Server-Sent Events](https://developer.mozilla.org/docs/Web/API/Server-sent_events) stream of changes to tasks, models, summaries, mind maps and chats. The web app uses it to stay up to date without polling.

```bash
curl -N http://localhost:8000/api/events
```
