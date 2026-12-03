# Transcribing

New transcriptions start from the **Tasks** page.

## Sources

**Upload**
: Drop a file onto the form or click to browse. Anything ffmpeg can decode works: MP3, M4A, WAV, FLAC, OGG, MP4, MKV, MOV and more. Only the audio of a video is kept.

**URL**
: Paste a link to a video or audio page. Whismur downloads it with [yt-dlp](https://github.com/yt-dlp/yt-dlp), so YouTube and the [thousands of other sites](https://github.com/yt-dlp/yt-dlp/blob/master/supportedsites.md) it supports will work. The Docker image updates yt-dlp every time it is built.

**Microphone**
: Record directly in the browser, then transcribe the recording. Browsers only allow microphone access on `localhost` or over HTTPS, so reach Whismur through a reverse proxy with a certificate if you want to record from another device.

## Options

**Model**
: Only downloaded models can be picked. The first time you use a model it loads into GPU memory, which can take a little while. See [Choosing a model](./models).

**Language**
: Auto-detect works well for most recordings. Pick English or Mandarin when you know the language and the model supports a hint; this avoids misdetection on short or noisy clips. Through the [API](/reference/api) you can pass any language code the model supports.

**Add speaker labels**
: Tags each line with `Speaker 1`, `Speaker 2` and so on. This needs the two speaker detection models (**pyannote-segmentation-3.0** and **3dspeaker-eres2net**) from **Models**, and Qwen also needs **qwen3-forced-aligner-0.6b**. The option only appears for models with precise timestamps.

## Tasks

Work that isn't finished stays on the **Tasks** page. A task moves through these states:

| Status | Meaning |
| --- | --- |
| Preparing | Downloading the link or storing the uploaded audio |
| Queued | Waiting for the GPU; one task runs at a time |
| Running | Being transcribed, with a progress bar |
| Failed | Stopped with an error, shown on the task |
| Cancelled | Stopped by you |

Cancel a task while it runs, or delete a failed or cancelled one. Finished tasks move to **Transcriptions**.

::: tip Long recordings
Recordings of an hour or more are fine. Speaker detection processes the whole recording at once, so it needs more system memory for long files.
:::
