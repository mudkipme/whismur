# Reading, organizing and exporting

Finished recordings live in **Library** on iPhone, iPad and Mac, or **Transcriptions** on the self-hosted web app.

## Library and search

- **iPhone, iPad and Mac**: Organize recordings into folders, filter by folder or date, and search across both titles and full transcript text. Tap any matching snippet to jump straight to that timestamp and play the audio. On Mac, browse in a native three-column split view with keyboard shortcuts and context menus.
- **Self-hosted web app**: Recordings are listed newest first and searchable by title (full-text search across the library is also available through [MCP](./mcp)).

<div class="ipad-screenshots">
  <div>
    <img src="/screenshots/app-ipad-library.webp" alt="Library organized by folders in Whismur on iPad">
  </div>
</div>

![The Transcriptions list in the self-hosted web app](/screenshots/transcriptions-light.webp){.screenshot .light-only}
![The Transcriptions list in the self-hosted web app](/screenshots/transcriptions-dark.webp){.screenshot .dark-only}

## Reading along

Open any recording to read its timestamped transcript alongside the audio player.

- **Tap or click a passage** to jump straight to that moment in the recording.
- On Apple devices, use 15-second skip controls for quick review.
- On the self-hosted web app, the audio player stays pinned at the top, highlights the current line and scrolls along while playing (scrolling elsewhere pauses auto-follow until you come back). Selecting text to copy doesn't trigger a jump, and detected speakers are color-coded.

<div class="ipad-screenshots">
  <div>
    <img src="/screenshots/app-ipad-transcript.webp" alt="A timestamped transcript with audio playback in Whismur on iPad">
  </div>
</div>

![A transcript with the audio player in the self-hosted web app](/screenshots/transcript-light.webp){.screenshot .light-only}
![A transcript with the audio player in the self-hosted web app](/screenshots/transcript-dark.webp){.screenshot .dark-only}

## Inline editing and revision history *(iPhone, iPad & Mac)*

On Apple devices, edit passage text inline to fix names, terminology or recognition errors without breaking timestamps. Whismur keeps prior versions under **Versions and corrections** and flags older AI notes or mind maps whenever the underlying transcript changes.

Transcripts in the self-hosted web app are currently read-only.

## Exporting {#downloading}

Every transcription can be exported at any time—with a live preview via the Share Sheet or macOS Save dialog (`⌘E`) on Apple devices, or from the **Download** menu on the self-hosted web app.

| Format | Availability | Use it for |
| --- | --- | --- |
| **TXT** | Both | Plain text transcript (on Apple devices, can also include selected AI notes and source passages) |
| **Markdown (`.md`)** | Both | Selected AI notes or summaries, plus mind map outlines |
| **SRT** | Both | Timed subtitles for video players and editors |
| **SVG** | Both | Vector image of an interactive mind map |
| **JSON** | iPhone, iPad & Mac | Full structured archive with transcripts, note versions, mind maps, AI chats and source snapshots |
| **VTT** | Self-hosted web app | Subtitles for the web (`<track>`) |
| **Audio** | Self-hosted web app | Stored audio file (as uploaded, or the extracted audio track of a video) |

## Renaming and deleting

- **iPhone, iPad and Mac**: Deleting a recording moves it to **Trash** with its audio, transcripts, notes and history preserved so you can restore it later, permanently delete individual items or empty Trash to reclaim storage.
- **Self-hosted web app**: Use the **⋯** menu to rename a transcription or delete it immediately along with its stored audio and AI results.

## On your phone {#on-your-phone}

For iPhone and iPad, install the native [Whismur app on the App Store](https://apps.apple.com/app/whismur-recorder-ai-notes/id6807123741) for background recording, Voice Memos sharing, iCloud Sync and on-device Apple Speech transcription (see [Whismur for iPhone, iPad & Mac](./ios)).

The self-hosted web app also adapts to mobile browsers and can be added to your home screen as a web app.
