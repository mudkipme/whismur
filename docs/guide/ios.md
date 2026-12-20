# Whismur for iPhone, iPad and Mac

Record a meeting, import a lecture or revisit a voice memo. Whismur turns speech into a searchable transcript on your device. Tap a timestamp to hear the original audio. You can also connect an AI provider for notes, mind maps and questions about the recording.

Requires **iOS, iPadOS or macOS 26 or later**. No Whismur account or self-hosted server is needed.

[App support](#support) · [Privacy policy](/privacy) · [Join the TestFlight beta](https://testflight.apple.com/join/Sr8vSe5b)

## Free transcription and Whismur Plus

Transcribe **five new recordings per calendar month** for free, with no duration limit. Only successful transcriptions count. You can transcribe the same recording again for free. Deleting a recording does not restore a slot.

**Whismur Plus** is a one-time purchase that removes the monthly limit on iPhone, iPad and Mac. There is no subscription. Open **Settings → Whismur Plus** to see the local price or restore a purchase with the same Apple Account. AI providers may charge separately.

## Sync between devices

Enable iCloud Sync to keep recordings, transcripts, revisions, folders, AI results, chats, custom prompts and monthly usage in your private iCloud account. You can download audio as needed. Configure your AI provider separately on each device.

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

## Web app and Apple devices

Both apps share the same privacy-first workflow—local transcription plus bring-your-own AI for notes, mind maps and chat—but they are independent and suited to different setups. Whismur for Apple devices runs independently on your device and does not connect to or sync with a self-hosted web instance.

| | Self-hosted web app | iPhone, iPad and Mac |
| --- | --- | --- |
| **Where it runs** | Docker container on a machine with an NVIDIA, AMD or Intel GPU (accessible from any browser) | On device using Apple Speech |
| **Speech engine** | Downloadable open-weight models (Qwen3-ASR, Whisper, Parakeet, Granite) | Built-in on-device Apple Speech (downloaded per language from Apple) |
| **Sources** | File upload, YouTube and yt-dlp URLs, browser microphone | Built-in background recorder, Files audio/video import, Share Sheet from Voice Memos and other apps |
| **Speaker labels** | Voice-based speaker detection (pyannote + 3D-Speaker) | Optional pause-based estimated labels (not voice identification) |
| **Transcript editing** | Read-only | Inline passage corrections with revision history; flags older notes and mind maps |
| **Organization & search** | Title search | Folders, folder and date filters, full-text transcript search, Trash with restore |
| **AI features** | Summaries, mind maps, Ask AI | AI notes (with optional auto-summarize), mind maps, Ask AI (multiple chats, role context, AI Suggestions) |
| **AI providers** | API keys, subscription sign-ins, environment variables, local OpenAI-compatible servers | API keys and supported provider sign-ins, custom endpoints and local OpenAI-compatible servers |
| **Exports** | TXT, SRT, VTT, stored audio; Markdown or SVG mind maps; Markdown summaries | TXT, Markdown, SRT, JSON archive, SVG or text outline mind maps |
| **Offline use** | Local to your network | Works offline once speech language models are downloaded |

## Capture and import

On Mac, use **⌘N** to start a recording, drag files into the window or press **⌘I** to import. Press **⌘E** to export and **⌥⌘I** to ask a question about a recording.

- **Built-in recorder**: Record directly in Whismur with live microphone level monitoring, pause and resume at any time, and keep recording when your screen locks. Unfinished drafts are saved locally across app restarts until you save or discard them.
- **Share from Voice Memos**: Share recordings from Apple Voice Memos or other apps straight to Whismur using the iOS Share Sheet. Editable `.qta` recordings are converted automatically and imported the next time you open Whismur.
- **Import audio and video**: Bring in one or multiple audio or video files from Files or other apps. Audio tracks are extracted from videos automatically before transcribing.

## On-device transcription and editing

- **Private Apple Speech recognition**: Apple Speech transcribes recordings locally with punctuation and timestamps. Transcription does not upload audio to an AI provider.
- **No AI account needed**: Recording, transcription, playback, search, editing and export all work offline once your chosen speech language model has downloaded from Apple.
- **Synced playback**: Tap any passage to jump straight to that moment, with 15-second skip controls for quick review.
- **Inline corrections and history**: Edit passage text to fix recognition errors without breaking timestamps. Previous versions are kept under **Versions and corrections**, and older AI notes or mind maps are flagged when the transcript changes.
- **Optional speaker hints**: Turn on estimated speaker labels in **Settings** to visually separate turns based on pauses. Labels are marked as estimates, not voice identification.

## AI notes, mind maps and Ask AI

### AI notes

Turn transcripts into structured Markdown notes with seven built-in templates—**Smart notes**, **Meeting minutes**, **Lecture notes**, **Interview**, **Voice memo**, **Action items** and **Brief**—or add your own named prompts in **Settings → Prompt Manager**.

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

Whismur connects directly to the provider you choose. You do not need a Whismur account.

- Pick from the built-in provider catalog and use an API key or a supported account sign-in under **Settings → AI → Authentication**. You can also use a **custom endpoint** or **local OpenAI-compatible server** (including keyless servers on your LAN).
- Choose models from refreshed catalogs, adjust reasoning/thinking levels where supported, configure custom model IDs and token limits for API keys or local servers under **Advanced**, and verify your setup with **Test Connection**.
- API keys and sign-in tokens stay in the Keychain on this device. Audio is never sent to AI providers—only transcript text (plus your question or role in Ask AI) is sent when you trigger an AI feature.

## Languages and good to know

- **Interface languages**: English, Simplified Chinese, Traditional Chinese and Japanese (follows your device language or can be changed via **Settings → App language**).
- **Spoken languages**: Supports the on-device Apple Speech languages available on your device. First-use language models download from Apple and run locally afterward. Select the spoken language explicitly for best accuracy.
- **Single-recording AI scope**: Ask AI and AI Suggestions analyze one recording at a time and do not search other recordings or the web.
- **Background tasks**: Background transcription and AI generation depend on iOS scheduling. If iOS pauses a task, resume it anytime from the **Activity** tab.
- **Imports**: Audio and video are imported through Files and the iOS Share Sheet; Whismur does not pair over Bluetooth with proprietary hardware voice recorders.


## Support

Email [support@carmel.works](mailto:support@carmel.works) for help with Whismur for iPhone, iPad or Mac. Include your device model, OS version, app version and the steps that led to the issue. Please leave out private recordings, transcripts, sign-in codes and API keys.

- **No transcript yet?** Check the spoken language in Settings and connect to the internet for the initial Apple Speech language download. Check Activity for paused tasks.
- **Missing a purchase?** Check your App Store account and choose Restore Purchases in Settings → Whismur Plus.
- **AI connection failed?** Check your provider, model and account access, then choose Test Connection. Save your settings after a successful test.
- **Accidentally deleted a recording?** Open Trash and restore the recording to your library.
