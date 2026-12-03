# Getting started

Whismur runs on your own machine as a single Docker container. Audio is transcribed locally on your NVIDIA GPU; nothing leaves your network unless you connect an AI provider for summaries, mind maps or chat.

::: tip Looking for iPhone & iPad?
Whismur is also available as a standalone iPhone and iPad app that transcribes on device with Apple Speech—no server or GPU required. Join the beta on [TestFlight](https://testflight.apple.com/join/Sr8vSe5b) or see [iPhone & iPad app](./ios) for features and how it compares with the web app.
:::

## Requirements

- An **NVIDIA GPU**. 4–8 GB of VRAM covers the recommended models; see [Choosing a model](./models).
- A recent NVIDIA driver that supports **CUDA 12.8**. Check that `nvidia-smi` works on the host.
- **Docker** with the [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html), so containers can use the GPU.
- Disk space for the image (several gigabytes, mostly CUDA and PyTorch) plus the models you download.

Confirm that Docker can see your GPU before going further:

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
