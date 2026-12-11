# iPhone & iPad app

Whismur is also available as a standalone app for iPhone and iPad. Record meetings, lectures, interviews and voice memos or import existing audio and video, transcribe privately on device with Apple Speech, and turn recordings into cited AI notes, interactive mind maps and Q&A chats—with no server or subscription required.

[Join the TestFlight beta](https://testflight.apple.com/join/Sr8vSe5b)

Requires an iPhone or iPad running **iOS / iPadOS 26.0 or later**.

<div class="ios-screenshots">
  <div>
    <img class="screenshot light-only" src="/screenshots/ios-transcript-light.webp" alt="A recording transcript in Whismur for iOS">
    <img class="screenshot dark-only" src="/screenshots/ios-transcript-dark.webp" alt="A recording transcript in Whismur for iOS">
  </div>
  <div>
    <img class="screenshot light-only" src="/screenshots/ios-notes-light.webp" alt="Cited AI notes in Whismur for iOS">
    <img class="screenshot dark-only" src="/screenshots/ios-notes-dark.webp" alt="Cited AI notes in Whismur for iOS">
  </div>
  <div>
    <img class="screenshot light-only" src="/screenshots/ios-mindmap-light.webp" alt="An interactive mind map in Whismur for iOS">
    <img class="screenshot dark-only" src="/screenshots/ios-mindmap-dark.webp" alt="An interactive mind map in Whismur for iOS">
  </div>
</div>

## Web app vs. iPhone & iPad

Both apps share the same privacy-first workflow—local transcription plus bring-your-own AI for notes, mind maps and chat—but they are independent and suited to different setups. Whismur for iOS works completely standalone on your device and does not connect to or sync with a self-hosted web instance.

| | Self-hosted web app | iPhone & iPad app |
| --- | --- | --- |
| **Where it runs** | Docker container on a machine with an NVIDIA, AMD or Intel GPU (accessible from any browser) | Standalone on iPhone and iPad (iOS / iPadOS 26.0+) |
| **Speech engine** | Downloadable open-weight models (Qwen3-ASR, Whisper, Parakeet, Granite) | Built-in on-device Apple Speech (downloaded per language from Apple) |
| **Sources** | File upload, YouTube and yt-dlp URLs, browser microphone | Built-in background recorder, Files audio/video import, Share Sheet from Voice Memos and other apps |
| **Speaker labels** | Voice-based speaker detection (pyannote + 3D-Speaker) | Optional pause-based estimated labels (not voice identification) |
| **Transcript editing** | Read-only | Inline passage corrections with revision history; flags older notes and mind maps |
| **Organization & search** | Title search | Folders, folder and date filters, full-text transcript search, Trash with restore |
| **AI features** | Summaries, mind maps, Ask AI | AI notes (with optional auto-summarize), mind maps, Ask AI (multiple chats, role context, AI Suggestions) |
| **AI providers** | API keys, subscription sign-ins, environment variables, local OpenAI-compatible servers | API keys (in device Keychain), custom endpoints and local OpenAI-compatible servers |
| **Exports** | TXT, SRT, VTT, stored audio; Markdown or SVG mind maps; Markdown summaries | TXT, SRT, JSON archive; SVG or text outline mind maps |
| **Offline use** | Local to your network | Works offline once speech language models are downloaded |

## Capture and import

- **Built-in recorder**: Record directly in Whismur with live microphone level monitoring, pause and resume at any time, and keep recording when your screen locks. Unfinished drafts are saved locally across app restarts until you save or discard them.
- **Share from Voice Memos**: Share recordings from Apple Voice Memos or other apps straight to Whismur using the iOS Share Sheet. Editable `.qta` recordings are converted automatically and imported the next time you open Whismur.
- **Import audio and video**: Bring in one or multiple audio or video files from Files or other apps. Audio tracks are extracted from videos automatically before transcribing.

## On-device transcription and editing

- **Private Apple Speech recognition**: Powered by iOS 26's built-in Apple Speech engine, Whismur transcribes entire recordings locally in one pass with punctuation and timestamps. Audio never leaves your device.
- **No AI account needed**: Recording, transcription, playback, search, editing and export all work offline once your chosen speech language model has downloaded from Apple.
- **Synced playback**: Tap any passage to jump straight to that moment, with 15-second skip controls for quick review.
- **Inline corrections and history**: Edit passage text to fix recognition errors without breaking timestamps. Previous versions are kept under **Versions and corrections**, and older AI notes or mind maps are flagged when the transcript changes.
- **Optional speaker hints**: Turn on estimated speaker labels in **Settings** to visually separate turns based on pauses. Labels are marked as estimates, not voice identification.

## AI notes, mind maps and Ask AI

### AI notes

Turn transcripts into structured Markdown notes with six built-in templates—**Smart notes**, **Meeting minutes**, **Lecture & study**, **Interview & research**, **Voice memo** and **Concise brief**—or add your own named prompts in **Settings → Prompt Manager**.

- Tap any citation timestamp to inspect the original quote and play the matching audio.
- Long recordings are read end to end before finalizing notes, and prior versions are preserved when you regenerate with another template or model.
- Notes are generated on demand by default, or you can enable **Auto-Summarize After Transcription** in Settings.

### Interactive mind maps

Generate a visual mind map of central topics, themes and supporting points in your recording's language.

- Pinch to zoom, pan, fit to screen and collapse or expand branches, or switch to the **Outline** view (selected automatically for VoiceOver and accessibility text sizes).
- Tap any topic node to view its supporting transcript passages and play the audio.
- Share mind maps as an **SVG** image or a structured text outline.

### Ask AI and AI Suggestions

- **Multiple chats per recording**: Keep separate named chats for each recording, with their own conversation history, reply targets and optional role or goal context.
- **AI Suggestions**: Surface overlooked issues, concrete next steps and follow-up questions tailored to your role, clearly separating agreed decisions from proposed advice.
- **Live progress**: Expand the inline **Work** section while Whismur runs to see streaming responses, transcript lookups and provider reasoning.

<div class="ios-screenshots ios-screenshots-two">
  <div>
    <img class="screenshot light-only" src="/screenshots/ios-library-light.webp" alt="Library organized by folders in Whismur for iOS">
    <img class="screenshot dark-only" src="/screenshots/ios-library-dark.webp" alt="Library organized by folders in Whismur for iOS">
  </div>
  <div>
    <img class="screenshot light-only" src="/screenshots/ios-ask-ai-light.webp" alt="Ask AI chat with source citations in Whismur for iOS">
    <img class="screenshot dark-only" src="/screenshots/ios-ask-ai-dark.webp" alt="Ask AI chat with source citations in Whismur for iOS">
  </div>
</div>

## Organize, track and export

- **Folders and full-text search**: Group recordings into folders, filter by folder or date, and search across both titles and transcript text. Tapping a matching snippet opens the recording at that timestamp.
- **Activity queue and Live Activities**: Track transcription and AI tasks in the **Activity** tab and on your Lock Screen via iOS Live Activities. Pause, cancel, retry or resume unfinished work without losing progress.
- **Trash**: Deleting a recording moves it to **Trash** with its audio, transcripts, notes and history intact so you can restore it later.
- **Exports with live preview**:
  - **TXT** — Selected notes, source passages and transcript.
  - **SRT** — Timed subtitles from the current transcript.
  - **JSON** — Full archive including transcripts, note versions, mind maps, AI chats and source snapshots.

## Bring your own AI and privacy

Whismur connects directly to your chosen AI provider with no account or middleman server.

- Pick from the built-in provider catalog and connect with an API key, or point to a **custom endpoint** or **local OpenAI-compatible server** (including keyless servers on your LAN).
- Choose models from refreshed catalogs, adjust reasoning/thinking levels where supported, configure custom model IDs and token limits under **Advanced**, and verify your setup with **Test Connection**.
- API keys are stored in device-only Keychain storage. Audio is never sent to AI providers—only transcript text (plus your question or role in Ask AI) is sent when you trigger an AI feature.

## Languages and good to know

- **Interface languages**: English, Simplified Chinese, Traditional Chinese and Japanese (follows your device language or can be changed via **Settings → App language**).
- **Spoken languages**: Supports the on-device Apple Speech languages available on your device. First-use language models download from Apple and run locally afterward. Select the spoken language explicitly for best accuracy.
- **Single-recording AI scope**: Ask AI and AI Suggestions analyze one recording at a time and do not search other recordings or the web.
- **Background tasks**: Background transcription and AI generation depend on iOS scheduling. If iOS pauses a task, resume it anytime from the **Activity** tab.
- **Imports**: Audio and video are imported through Files and the iOS Share Sheet; Whismur does not pair over Bluetooth with proprietary hardware voice recorders.
