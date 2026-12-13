<p align="center">
  <img src="docs/public/logo.svg" alt="" width="96" height="96">
</p>

<h1 align="center">Whismur</h1>

<p align="center">
  Self-hosted transcription on your own GPU, with AI summaries, mind maps and chat.
</p>

<p align="center">
  <a href="https://whismur.carmel.works/">Documentation</a> ·
  <a href="https://whismur.carmel.works/guide/getting-started">Getting started</a> ·
  <a href="https://testflight.apple.com/join/Sr8vSe5b">iOS TestFlight</a> ·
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

## Features

- **Any source**: upload audio or video, paste a link from YouTube or any site [yt-dlp](https://github.com/yt-dlp/yt-dlp) supports, or record from your microphone.
- **Read along**: the transcript follows playback, and clicking a line jumps to it.
- **Speaker labels** that tell who said what.
- **Export** to TXT, SRT or VTT, and download the stored audio.
- **Modern speech models**: Qwen3-ASR, Whisper, Parakeet and Granite, downloaded with one click. Auto-detects the language.
- **AI summaries** from built-in templates (meeting minutes, lecture notes, action items and more) or your own, with timestamps that point back to the recording.
- **Mind maps** you can pan, zoom and fold, exportable as Markdown or SVG.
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

Open <http://localhost:8000>, download a model from **Models**, and start transcribing from **Tasks**. The [getting started guide](https://whismur.carmel.works/guide/getting-started) compares the two images and covers Docker Compose, model choice and updates.

> [!WARNING]
> Whismur has no login. Anyone who can reach it can read your transcriptions and use your connected AI providers, so keep it on a trusted network or behind an authenticating reverse proxy.

## iPhone & iPad app

Whismur is also available as a standalone app for iPhone and iPad (**iOS / iPadOS 26.0 or later**), currently in beta on [TestFlight](https://testflight.apple.com/join/Sr8vSe5b).

Record in the background, share recordings straight from Apple Voice Memos or Files, transcribe 100% on device with Apple Speech, and turn transcripts into cited AI notes, interactive mind maps, and Ask AI chats using your own AI provider—with no server or subscription required.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/public/screenshots/ios-library-dark.webp">
    <img src="docs/public/screenshots/ios-library-light.webp" alt="Whismur for iOS Library" width="280">
  </picture>
</p>

### Web app vs. iPhone & iPad

The two apps work independently (Whismur for iOS stores everything on device and does not connect to or sync with a self-hosted server):

| | Self-hosted web app | iPhone & iPad app |
| --- | --- | --- |
| **Speech engine** | Open-weight models on your GPU (Qwen3-ASR, Whisper, Parakeet, Granite) | On-device Apple Speech (works offline once language models download) |
| **Sources** | File upload, YouTube / yt-dlp links, browser microphone | Background recorder, Files audio/video import, Share Sheet from Voice Memos |
| **Speaker labels** | Voice-based speaker detection | Optional pause-based estimated labels |
| **Editing & organization** | Read-only transcripts, title search | Inline passage corrections with revision history, folders, full-text transcript search, Trash |
| **AI & providers** | Summaries, mind maps, Ask AI via API keys, subscription sign-ins or local servers | AI notes (optional auto-summarize), mind maps, Ask AI with AI Suggestions via Keychain API keys or local OpenAI-compatible servers |
| **Exports** | TXT, SRT, VTT, stored audio; Markdown/SVG mind maps | TXT, SRT, JSON archive; SVG/outline mind maps |

See the [iPhone & iPad app guide](https://whismur.carmel.works/guide/ios) for the full feature list.

## Documentation

- [iPhone & iPad app](https://whismur.carmel.works/guide/ios)
- [Transcribing](https://whismur.carmel.works/guide/transcribing) and [reading and exporting](https://whismur.carmel.works/guide/transcriptions)
- [Choosing a model](https://whismur.carmel.works/guide/models)
- [AI features](https://whismur.carmel.works/guide/ai)
- [Troubleshooting](https://whismur.carmel.works/guide/troubleshooting)
- [Configuration](https://whismur.carmel.works/reference/configuration) and the [REST API](https://whismur.carmel.works/reference/api)

## Contributing

Bug reports and pull requests are welcome. See [Development](https://whismur.carmel.works/reference/development) for running Whismur from source.

## License

[MIT](LICENSE)
