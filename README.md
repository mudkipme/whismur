<p align="center">
  <img src="docs/public/logo.svg" alt="" width="96" height="96">
</p>

<h1 align="center">Whismur</h1>

<p align="center">
  Self-hosted transcription on your own GPU, with AI summaries, mind maps and chat.
</p>

<p align="center">
  <a href="https://mudkip.github.io/whismur/">Documentation</a> ·
  <a href="https://mudkip.github.io/whismur/guide/getting-started">Getting started</a> ·
  <a href="https://github.com/mudkip/whismur/issues">Issues</a>
</p>

<p align="center">
  <a href="https://github.com/mudkip/whismur/actions/workflows/ci.yml"><img src="https://github.com/mudkip/whismur/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT License"></a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/public/screenshots/transcript-dark.webp">
  <img src="docs/public/screenshots/transcript-light.webp" alt="A transcription in Whismur, with the audio player above the timestamped transcript">
</picture>

Whismur turns recordings, videos and links into timestamped transcripts that you can read along with, search, export as subtitles, and explore with AI. Transcription runs locally on your NVIDIA GPU, so your audio never leaves your machine.

## Features

- **Any source**: upload audio or video, paste a link from YouTube or any site [yt-dlp](https://github.com/yt-dlp/yt-dlp) supports, or record from your microphone.
- **Read along**: the transcript follows playback, and clicking a line jumps to it.
- **Speaker labels** that tell who said what.
- **Export** to TXT, SRT or VTT, and download the stored audio.
- **Modern speech models**: Qwen3-ASR, Whisper, Parakeet and Granite, downloaded with one click. Auto-detects the language.
- **AI summaries** from built-in templates (meeting minutes, lecture notes, action items and more) or your own, with timestamps that point back to the recording.
- **Mind maps** you can pan, zoom and fold, exportable as Markdown or SVG.
- **Ask AI**: chat with a transcription and get answers that cite their sources.
- **Bring your own AI**: OpenAI, Anthropic, Google, OpenRouter and many more, by API key or subscription sign-in, or a local model through Ollama, LM Studio or any OpenAI-compatible server.
- Light and dark themes, and a layout that works on your phone.

<table>
  <tr>
    <td><img src="docs/public/screenshots/summary-light.webp" alt="An AI summary with timestamp citations"></td>
    <td><img src="docs/public/screenshots/mindmap-light.webp" alt="A mind map of a recording"></td>
  </tr>
  <tr>
    <td><img src="docs/public/screenshots/ask-ai-light.webp" alt="Asking AI about a recording"></td>
    <td><img src="docs/public/screenshots/new-transcription-light.webp" alt="Starting a new transcription"></td>
  </tr>
</table>

## Quick start

You need an NVIDIA GPU, Docker and the [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html).

```bash
docker run -d --name whismur --gpus all \
  -p 8000:8000 -v whismur-data:/data \
  --restart unless-stopped \
  ghcr.io/mudkip/whismur:latest
```

Open <http://localhost:8000>, download a model from **Models**, and start transcribing from **Tasks**. The [getting started guide](https://mudkip.github.io/whismur/guide/getting-started) covers Docker Compose, model choice and updates.

> [!WARNING]
> Whismur has no login. Anyone who can reach it can read your transcriptions and use your connected AI providers, so keep it on a trusted network or behind an authenticating reverse proxy.

## Documentation

- [Transcribing](https://mudkip.github.io/whismur/guide/transcribing) and [reading and exporting](https://mudkip.github.io/whismur/guide/transcriptions)
- [Choosing a model](https://mudkip.github.io/whismur/guide/models)
- [AI features](https://mudkip.github.io/whismur/guide/ai)
- [Troubleshooting](https://mudkip.github.io/whismur/guide/troubleshooting)
- [Configuration](https://mudkip.github.io/whismur/reference/configuration) and the [REST API](https://mudkip.github.io/whismur/reference/api)

## Contributing

Bug reports and pull requests are welcome. See [Development](https://mudkip.github.io/whismur/reference/development) for running Whismur from source.

## License

[MIT](LICENSE)
