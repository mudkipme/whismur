# Configuration

Whismur is configured with environment variables. The defaults suit most setups; the Docker image already sets `WHISMUR_DATA_DIR` and `WHISMUR_STATIC_DIR`.

| Variable | Default | Description |
| --- | --- | --- |
| `WHISMUR_DATA_DIR` | `/data` | Where transcripts, stored audio, models and AI settings are kept |
| `WHISMUR_PORT` | `8000` | HTTP port |
| `WHISMUR_HOST` | `0.0.0.0` | Address to listen on |
| `WHISMUR_DEFAULT_MODEL` | `large-v3-turbo` | Model used when an API request doesn't name one |
| `WHISMUR_COMPUTE_TYPE` | `int8_float16` | CTranslate2 compute type for Whisper models, such as `float16` or `int8_float16` |
| `WHISMUR_CHUNK_SECONDS` | `20` | Audio chunk length for Qwen, Parakeet and Granite, 5–30 seconds. Smaller uses less VRAM |
| `WHISMUR_IDLE_UNLOAD_SECONDS` | `300` | Unload the model from the GPU after this many idle seconds. `0` keeps it loaded |
| `WHISMUR_VRAM_WAIT_SECONDS` | `600` | How long a transcription waits for enough free VRAM to load its model before failing |
| `WHISMUR_ENGINE_URL` | `http://127.0.0.1:8001` | Where the server reaches the transcription engine; only relevant outside Docker |
| `WHISMUR_STATIC_DIR` | `frontend/dist` | Built web app to serve |

AI providers also read their usual API key variables, such as `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY` or `OPENROUTER_API_KEY`. See [AI features](/guide/ai#connecting-a-provider).

With Compose, set them under `environment`:

```yaml
services:
  whismur:
    image: ghcr.io/mudkipme/whismur:latest
    environment:
      WHISMUR_CHUNK_SECONDS: 10
      OPENROUTER_API_KEY: sk-or-...
```

## Data directory

| Path | Contents |
| --- | --- |
| `whismur.db` | Transcriptions, transcripts, templates, AI credentials |
| `agent.db` | The conversations behind summaries, mind maps and chats |
| `media/` | Stored audio |
| `models/` | Downloaded models |

Back up the whole directory (or Docker volume) to keep everything. Stop the container first so the databases are consistent.

## Smaller image without Transformers

The published image includes PyTorch and Transformers for the Qwen, Parakeet and Granite models. To build a smaller image that only runs Whisper:

```bash
docker build --build-arg INSTALL_TRANSFORMERS=0 -t whismur .
```
