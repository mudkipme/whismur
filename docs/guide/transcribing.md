# Recording and transcribing

Start new transcriptions from **Capture** on iPhone, iPad and Mac, or from **Tasks** on the self-hosted web app. Transcription runs locally—on device with Apple Speech, or on your own GPU—without needing an AI account.

## Sources

**Microphone**
: Record directly in both apps. On iPhone, iPad and Mac, Whismur monitors live microphone levels, lets you pause and resume anytime, keeps recording when your screen locks on iOS or from the live menu bar indicator on macOS (`⌘N`), and preserves unfinished drafts across app restarts until you save or discard them. On the self-hosted web app, browsers require `localhost` or HTTPS for microphone access.

**Audio and video files**
: Import one or more audio or video files—only the audio track is extracted and kept. On Apple devices, import via Files, drag and drop onto the window, press `⌘I` or use Finder's **Open With**. On the self-hosted web app, drop files onto the form or click to browse; anything ffmpeg can decode works (MP3, M4A, WAV, FLAC, OGG, MP4, MKV, MOV and more).

**Share from Voice Memos** *(iPhone & iPad)*
: Share recordings from Apple Voice Memos or other apps straight to Whismur via the iOS Share Sheet. Editable `.qta` recordings are converted automatically and imported the next time you open Whismur.

**URL** *(self-hosted web app)*
: Paste a link to a video or audio page. Whismur downloads it with [yt-dlp](https://github.com/yt-dlp/yt-dlp), so YouTube and the [thousands of other sites](https://github.com/yt-dlp/yt-dlp/blob/master/supportedsites.md) it supports work out of the box. The Docker image updates yt-dlp every time it is built.

## Options

**Speech engine and model**
: On iPhone, iPad and Mac, Whismur uses the built-in on-device Apple Speech engine. First-use language models download from Apple and run completely offline afterward. On the self-hosted web app, pick any downloaded GPU model from **Models** (the first run loads the model into GPU memory). See [Choosing a model](./models).

**Language**
: On Apple devices, select the spoken language explicitly in Settings for best accuracy. On the self-hosted web app, auto-detect works well for most recordings, or pick English or Mandarin when you know the language and the model supports a hint (through the [API](/reference/api) you can pass any language code the model supports).

**Speaker labels**
: On the self-hosted web app, **Add speaker labels** tags each line with `Speaker 1`, `Speaker 2` and so on using voice-based speaker detection (**pyannote-segmentation-3.0** and **3dspeaker-eres2net**, plus **qwen3-forced-aligner-0.6b** for Qwen). On iPhone, iPad and Mac, you can turn on optional pause-based estimated speaker hints in **Settings** to visually separate turns in conversation (clearly marked as estimates, not voice identification).

## Tracking progress {#tasks}

- **iPhone, iPad and Mac**: Follow transcription and AI jobs in **Activity** (and on your iOS Lock Screen via Live Activities). Pause, cancel, retry or resume unfinished work without losing progress. On macOS, Whismur prevents App Nap until jobs finish; on iOS, if the system pauses a background task, resume it anytime from **Activity**.
- **Self-hosted web app**: Unfinished work stays on the **Tasks** page and moves through `Preparing`, `Queued` (waiting for the GPU, one task at a time), `Running`, `Failed` or `Cancelled`, then moves to **Transcriptions** once complete.

::: tip Long recordings
Recordings of an hour or more are fine in both apps. On the self-hosted web app, voice-based speaker detection processes the whole recording at once, so it needs more system memory for long files.
:::
