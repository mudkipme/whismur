<p align="center">
  <img src="docs/public/logo.svg" alt="" width="96" height="96">
</p>

<h1 align="center">Whismur</h1>

<p align="center">
  Self-hosted transcription on your own GPU, with AI summaries, mind maps and chat.
</p>

<p align="center">
  <a href="https://whismur.carmel.works/">Documentation</a> ·
  <a href="https://apps.apple.com/app/whismur-recorder-ai-notes/id6807123741">App Store (iPhone, iPad &amp; Mac)</a> ·
  <a href="https://whismur.carmel.works/guide/getting-started">Self-hosting guide</a> ·
  <a href="https://github.com/mudkipme/whismur/issues">Issues</a>
</p>

<p align="center">
  <a href="https://github.com/mudkipme/whismur/actions/workflows/ci.yml"><img src="https://github.com/mudkipme/whismur/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT License"></a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/public/screenshots/new-transcription-dark.webp">
  <img src="docs/public/screenshots/new-transcription-light.webp" alt="Starting a new transcription in Whismur">
</picture>

Whismur turns recordings, videos and links into timestamped transcripts that you can read along with, search, export as subtitles, and explore with AI. Transcription runs locally on your NVIDIA, AMD or Intel GPU, so your audio never leaves your machine.

Also available as a native app for [iPhone, iPad and Mac on the App Store](https://apps.apple.com/app/whismur-recorder-ai-notes/id6807123741).

## Features

- **Any source**: upload audio or video, paste a link from YouTube or any site [yt-dlp](https://github.com/yt-dlp/yt-dlp) supports, or record from your microphone.
- **Read along**: the transcript follows playback, and clicking a line jumps to it.
- **Speaker labels** that tell who said what.
- **Export** to TXT, SRT or VTT, and download the stored audio.
- **Modern speech models**: Qwen3-ASR, Whisper, Parakeet and Granite, downloaded with one click. Auto-detects the language.
- **AI summaries** from seven built-in templates (Smart notes, Meeting minutes, Lecture notes, Interview, Voice memo, Action items and Brief) or your own, with timestamps that point back to the recording.
- **Mind maps** you can pan, zoom and fold (or read as an outline), exportable as Markdown or SVG.
- **Ask AI**: chat with a transcription and get answers that cite their sources.
- **[MCP server](docs/guide/mcp.md)** at `http://localhost:8000/mcp` lets agents transcribe links, search across recordings and cite timestamped passages.
- **Bring your own AI**: OpenAI, Anthropic, Google, OpenRouter and many more, by API key or subscription sign-in, or a local model through Ollama, LM Studio or any OpenAI-compatible server.
- Light and dark themes, and a layout that works on your phone.

## Quick start

You need an NVIDIA GPU, Docker and the [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html).

```bash
docker run -d --name whismur --gpus all \
  -p 8000:8000 -v whismur-data:/data \
  --restart unless-stopped \
  ghcr.io/mudkipme/whismur:latest
```

For an AMD or Intel GPU, or a much smaller image on NVIDIA, use the Vulkan image instead. On AMD and Intel, pass `--device /dev/dri` in place of `--gpus all`:

```bash
docker run -d --name whismur --device /dev/dri \
  -p 8000:8000 -v whismur-data:/data \
  --restart unless-stopped \
  ghcr.io/mudkipme/whismur:latest-vulkan
```

Open <http://localhost:8000>, download a model from **Models**, and start transcribing from **Tasks**. The [self-hosting guide](https://whismur.carmel.works/guide/getting-started) compares the two images and covers Docker Compose, model choice and updates.

> [!WARNING]
> Whismur has no login. Anyone who can reach it can read your transcriptions and use your connected AI providers, so keep it on a trusted network or behind an authenticating reverse proxy.

## iPhone, iPad & Mac app

Whismur is available on the [App Store](https://apps.apple.com/app/whismur-recorder-ai-notes/id6807123741) for iPhone, iPad and Apple Silicon Mac (**iOS, iPadOS or macOS 26.0 or later**).

Record in the background, share recordings straight from Apple Voice Memos or import audio and video files, transcribe 100% on device with Apple Speech, sync across devices with iCloud, and turn transcripts into cited AI notes, interactive mind maps and Ask AI chats using your own AI provider—with no server or subscription required. Five new recordings each month are free, or unlock unlimited transcriptions across iPhone, iPad and Mac with a one-time **Whismur Plus** purchase (**$9.99 for a limited time**).

<p align="center">
  <img src="docs/public/screenshots/app-iphone-library.webp" alt="Whismur for iPhone Library" width="280">
</p>

### Web app vs. iPhone, iPad & Mac

Both apps share the same core workflow—local transcription, synced playback, seven built-in and custom AI templates with clickable citations, interactive mind maps with outline view and SVG/Markdown export, multi-chat Ask AI, and bring-your-own AI providers (API keys, supported account sign-ins and local OpenAI-compatible servers). They run independently and do not sync with each other. The main differences are:

| | Self-hosted web app | iPhone, iPad & Mac |
| --- | --- | --- |
| **Speech engine** | Open-weight GPU models (Qwen3-ASR, Whisper, Parakeet, Granite) in Docker | Built-in on-device Apple Speech (works offline once language downloads) |
| **Capture extras** | YouTube & yt-dlp URLs | Background/lock-screen recorder, Voice Memos Share Sheet, Finder Open With |
| **Speaker labels** | Voice-based speaker detection (pyannote + 3D-Speaker) | Optional pause-based estimated labels (not voice ID) |
| **Editing & library** | Read-only transcripts, title search (full-text search via MCP) | Inline corrections with revision history, folders, full-text search, Trash |
| **AI & exports** | Local LLM GPU sharing, VTT & stored audio export, REST API & MCP server | Auto-summarize, role context, AI Suggestions, JSON archive export, Keychain credentials |
| **Pricing & sync** | Free & open source (MIT); self-managed Docker data volume | 5 free/month; Whismur Plus one-time purchase ($9.99 limited time); optional iCloud Sync |

See the [iPhone, iPad & Mac guide](https://whismur.carmel.works/guide/ios) for details and support.

## Documentation

- [iPhone, iPad & Mac](https://whismur.carmel.works/guide/ios) and [privacy policy](https://whismur.carmel.works/privacy)
- [Self-hosted web app](https://whismur.carmel.works/guide/getting-started)
- [Recording & transcribing](https://whismur.carmel.works/guide/transcribing) and [reading, organizing & exporting](https://whismur.carmel.works/guide/transcriptions)
- [AI features](https://whismur.carmel.works/guide/ai)
- [Choosing a model](https://whismur.carmel.works/guide/models) and [MCP server](https://whismur.carmel.works/guide/mcp)
- [Troubleshooting](https://whismur.carmel.works/guide/troubleshooting)
- [Configuration](https://whismur.carmel.works/reference/configuration) and the [REST API](https://whismur.carmel.works/reference/api)

## Contributing

Bug reports and pull requests are welcome. See [Development](https://whismur.carmel.works/reference/development) for running Whismur from source.

## License

[MIT](LICENSE)
