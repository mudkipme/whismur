# Self-hosted web app

Whismur is also available as an open-source, self-hosted web app that runs on your own machine as a single Docker container. Audio is transcribed locally on your GPU; nothing leaves your network unless you connect an AI provider for summaries, mind maps or chat.

::: tip Looking for iPhone, iPad & Mac?
Whismur is available on the [App Store](https://apps.apple.com/app/whismur-recorder-ai-notes/id6807123741) as a native app for iPhone, iPad and Mac that transcribes privately on device with Apple Speech—no server or GPU required. See [Whismur for iPhone, iPad & Mac](./ios) for setup, iCloud Sync and how it compares with the self-hosted web app.
:::

## Choose an image

Whismur comes as two images. Your data works with either, so you can switch later.

| | `latest` (CUDA) | `latest-vulkan` (Vulkan) |
| --- | --- | --- |
| GPU | NVIDIA | NVIDIA, AMD or Intel |
| Image size | About 14 GB | About 1 GB |
| Models | All, including Granite | All except Granite, quantized to 8 bits |
| VRAM for the recommended models | 4–8 GB | 2–4 GB |
| Speaker detection | On the GPU | On the CPU, about 5 minutes per hour of audio |
| Whisper | Skips non-speech, reports how sure it is of the language | Skips only digital silence |
| Qwen's language | Reported by the model | Detected from the transcript, so Cantonese shows as Chinese |
| Qwen word timing | 9 languages | Also Japanese and Korean |

On NVIDIA, choose `latest` unless disk space matters more to you. Models are downloaded separately for each image, so switching images means downloading them again.

## Requirements

- A **GPU** as listed above. See [Choosing a model](./models) for how much VRAM each model needs.
- **Docker**.
- On NVIDIA, a recent driver (for the CUDA image, one that supports **CUDA 12.8**) and the [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html), so containers can use the GPU. Check that `nvidia-smi` works on the host.
- On AMD and Intel, nothing else: the Vulkan image includes the Mesa drivers.
- Disk space for the image plus the models you download.

On NVIDIA, confirm that Docker can see your GPU before going further:

```bash
docker run --rm --gpus all nvidia/cuda:12.8.1-base-ubuntu24.04 nvidia-smi
```

## Install

### Docker Compose

Save this as `compose.yaml`:

```yaml
services:
  whismur:
    image: ghcr.io/mudkipme/whismur:latest
    container_name: whismur
    ports:
      - "8000:8000"
    volumes:
      - whismur-data:/data
    deploy:
      resources:
        reservations:
          devices:
            - driver: nvidia
              count: all
              capabilities: [gpu]
    restart: unless-stopped

volumes:
  whismur-data:
```

For the Vulkan image, use `ghcr.io/mudkipme/whismur:latest-vulkan`. On AMD or Intel, also replace the `deploy` section with:

```yaml
    devices:
      - /dev/dri:/dev/dri
```

Then start it:

```bash
docker compose up -d
```

### Docker

```bash
docker run -d --name whismur --gpus all \
  -p 8000:8000 -v whismur-data:/data \
  --restart unless-stopped \
  ghcr.io/mudkipme/whismur:latest
```

For the Vulkan image, use `ghcr.io/mudkipme/whismur:latest-vulkan`, and on AMD or Intel pass `--device /dev/dri` instead of `--gpus all`.

Open <http://localhost:8000>.

Everything Whismur keeps (transcripts, stored audio, downloaded models, AI settings) lives in the `whismur-data` volume, so you can update or recreate the container without losing anything.

::: warning Keep it on a trusted network
Whismur has no accounts or login. Anyone who can reach port 8000 can read your transcriptions and use your connected AI providers. Run it on your own machine or LAN, or put it behind a reverse proxy that handles authentication.
:::

## Your first transcription

1. Open **Models** and download a transcription model. For English and Mandarin, start with **qwen3-asr-1.7b** (or **qwen3-asr-0.6b** on smaller GPUs) together with **qwen3-forced-aligner-0.6b** for precise timestamps. For other languages, **large-v3-turbo** is a good default.
2. Go to **Tasks**, drop in a file, paste a link or record from your microphone, and press **Start transcription**.
3. Follow its progress in the task list. When it finishes, it moves to **Transcriptions**.

![The New transcription form](/screenshots/new-transcription-light.webp){.screenshot .light-only}
![The New transcription form](/screenshots/new-transcription-dark.webp){.screenshot .dark-only}

## Updating

```bash
docker compose pull && docker compose up -d
```

With plain Docker, pull the new image, remove the old container and run the `docker run` command again. Your data stays in the volume.

## Appearance

Whismur follows your system's light or dark setting. To pick one yourself, use the sun/moon button at the right of the top bar.
