# Whismur for iPhone, iPad and Mac

Record a meeting, import a lecture or revisit a voice memo. Whismur turns speech into a searchable transcript privately on your device with Apple Speech. Tap a timestamp to hear the original audio, and connect your own AI provider for cited notes, interactive mind maps and Ask AI chats.

Requires **iOS, iPadOS or macOS 26.0 or later** (on-device Apple Speech transcription on Mac requires Apple Silicon). No Whismur account or self-hosted server is needed.

[Download on the App Store](https://apps.apple.com/app/whismur-recorder-ai-notes/id6807123741) · [App support](#support) · [Privacy policy](/privacy)

<div class="ios-screenshots">
  <div>
    <img src="/screenshots/app-iphone-transcript.webp" alt="A recording transcript in Whismur on iPhone">
  </div>
  <div>
    <img src="/screenshots/app-iphone-notes.webp" alt="Cited AI notes in Whismur on iPhone">
  </div>
  <div>
    <img src="/screenshots/app-iphone-mindmap.webp" alt="An interactive mind map in Whismur on iPhone">
  </div>
</div>

## Free transcription and Whismur Plus

Transcribe **five new recordings per calendar month** for free, with no duration limit. Only successful transcriptions count. You can transcribe the same recording again for free. Deleting a recording does not restore a slot. Recording, playback, editing, AI tools and export remain available even after you reach the monthly limit.

**Whismur Plus** is a one-time purchase—**$9.99 for a limited time**—that removes the monthly limit across iPhone, iPad and Mac. There is no subscription. Open **Settings → Whismur Plus** to check the local App Store price or restore a purchase with the same Apple Account. AI providers may charge separately.

## Sync between devices

Enable **iCloud Sync** to keep recordings, transcripts, revisions, folders, AI notes, mind maps, chats, custom prompts and monthly usage in sync across your iPhone, iPad and Mac using your private iCloud account. You can download audio on demand, and configure your AI provider separately on each device.

## Designed for Apple devices

Most core features—local transcription, synced playback, AI notes with verified citations, interactive mind maps and Ask AI—are shared with the self-hosted web app and documented in the [Recording & transcribing](./transcribing), [Reading, organizing & exporting](./transcriptions) and [AI features](./ai) guides. On iPhone, iPad and Mac, Whismur also adds native platform capabilities:

- **Background capture & Voice Memos**: Record with live microphone level monitoring, pause and resume anytime, keep recording when your screen locks on iOS or from the live menu bar indicator on macOS, and share recordings straight from Apple Voice Memos via the iOS Share Sheet (editable `.qta` files are converted automatically).
- **Native Mac & iPad workflow**: Browse in a native three-column split view on Mac with keyboard shortcuts (`⌘N` new recording, `⌘I` import, `⌘E` export, `⌥⌘I` Ask AI, `⌘1`–`⌘3` navigation, `⌘,` Settings), drag-and-drop import and Finder **Open With**.
- **Inline editing & library organization**: Fix recognition errors inline without breaking timestamps, revisit earlier versions in **Versions and corrections**, organize into folders, search across full transcripts and restore deleted recordings from **Trash**.
- **Activity queue & Live Activities**: Track transcription and AI tasks in **Activity** and on your iOS Lock Screen, pausing or resuming unfinished work anytime without losing progress.
- **Auto-summarize & AI Suggestions**: Optionally generate AI notes automatically after transcription, add role/goal context in Ask AI, and run **AI Suggestions** to surface overlooked issues and concrete next steps.

<div class="ipad-screenshots">
  <div>
    <img src="/screenshots/app-ipad-library.webp" alt="Library organized by folders in Whismur on iPad">
  </div>
  <div>
    <img src="/screenshots/app-ipad-ask.webp" alt="Ask AI chat with source citations in Whismur on iPad">
  </div>
</div>

## Comparing with the self-hosted web app

Whismur is also available as an [open-source self-hosted web app](./getting-started). Both apps share the same privacy-first workflow—local transcription, synced playback, seven built-in and custom AI templates with clickable citations, interactive mind maps with outline view and SVG/Markdown export, multi-chat Ask AI, and bring-your-own AI providers (API keys, supported account sign-ins and local OpenAI-compatible servers).

They run independently (Whismur for Apple devices does not connect to or sync with a self-hosted server). The main differences are:

| | iPhone, iPad & Mac | Self-hosted web app |
| --- | --- | --- |
| **Speech engine** | Built-in on-device Apple Speech (works offline once language downloads) | Open-weight GPU models (Qwen3-ASR, Whisper, Parakeet, Granite) in Docker |
| **Capture extras** | Background/lock-screen recorder, Voice Memos Share Sheet, Finder Open With | YouTube & yt-dlp URLs |
| **Speaker labels** | Optional pause-based estimated labels (not voice ID) | Voice-based speaker detection (pyannote + 3D-Speaker) |
| **Editing & library** | Inline corrections with revision history, folders, full-text search, Trash | Read-only transcripts, title search (full-text search via MCP) |
| **AI & exports** | Auto-summarize, role context, AI Suggestions, JSON archive export, Keychain credentials | Local LLM GPU sharing, VTT & stored audio export, REST API & MCP server |
| **Pricing & sync** | 5 free/month; Whismur Plus one-time purchase ($9.99 limited time); optional iCloud Sync | Free & open source (MIT); self-managed Docker data volume |

## Languages and good to know

- **Interface languages**: English, Simplified Chinese, Traditional Chinese and Japanese (follows your device language or can be changed via **Settings → App language**).
- **Spoken languages**: Supports the on-device Apple Speech languages available for your device. First-use language models download from Apple and run locally afterward. Select the spoken language explicitly for best accuracy.
- **Single-recording AI scope**: Ask AI and AI Suggestions analyze one recording at a time and do not search other recordings or the web.
- **Background tasks**: On macOS, Whismur continues processing in the background while active and prevents App Nap until jobs finish. On iOS, background transcription and AI generation depend on iOS scheduling; if iOS pauses a task, resume it anytime from **Activity**.
- **Imports**: Audio and video are imported through Files, drag-and-drop, Finder and the iOS Share Sheet; Whismur does not pair over Bluetooth with proprietary hardware voice recorders.

## Support

Email [support@carmel.works](mailto:support@carmel.works) for help with Whismur for iPhone, iPad or Mac. Include your device model, OS version, app version and the steps that led to the issue. Please leave out private recordings, transcripts, sign-in codes and API keys.

- **No transcript yet?** Check the spoken language in Settings and connect to the internet for the initial Apple Speech language download. Check **Activity** for paused tasks.
- **Missing a purchase?** Check your Apple Account in the App Store and choose **Restore Purchases** in **Settings → Whismur Plus**.
- **AI connection failed?** Check your provider, model and account access, then choose **Test Connection**. Save your settings after a successful test.
- **Accidentally deleted a recording?** Open **Trash** and restore the recording to your library.
