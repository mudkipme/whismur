# Troubleshooting

::: tip Using Whismur on iPhone, iPad or Mac?
See [App support](./ios#support) for Apple Speech downloads, restoring Whismur Plus, Trash and Apple device troubleshooting.
:::

## "No CUDA GPU available"

Whismur can't see your GPU from inside the container.

1. Check `nvidia-smi` on the host.
2. Check the GPU inside a container: `docker run --rm --gpus all nvidia/cuda:12.8.1-base-ubuntu24.04 nvidia-smi`. If this fails, install or reconfigure the [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html).
3. Make sure the container was started with `--gpus all`, or with the `deploy.resources` section from the [Compose example](./getting-started#docker-compose).
4. Update the driver if it doesn't support CUDA 12.8.

The CUDA image only supports NVIDIA. For AMD or Intel, use the Vulkan image (see [Choose an image](./getting-started#choose-an-image)).

## "No Vulkan GPU available"

The Vulkan image can't see your GPU from inside the container. `docker logs whismur` shows what the Vulkan driver reported.

- On NVIDIA, follow the steps above; the container needs `--gpus all` either way.
- On AMD or Intel, check that `/dev/dri` exists on the host and that the container was started with `--device /dev/dri`, or with the `devices` section from the [Compose example](./getting-started#docker-compose).

## The GPU runs out of memory

- Close other programs using the GPU, such as games, other AI tools or a second Whismur.
- Use a smaller model, for example **qwen3-asr-0.6b** instead of 1.7b.
- Lower `WHISMUR_CHUNK_SECONDS` to `10` for the Qwen, Parakeet and Granite models.
- For Whisper on the CUDA image, `WHISMUR_COMPUTE_TYPE=int8_float16` (the default) uses the least memory.
- The Vulkan image needs about half the VRAM for the same model.

When there isn't enough free VRAM to load a model, the transcription shows as queued and waits for it, for up to 10 minutes (`WHISMUR_VRAM_WAIT_SECONDS`), then fails. A local LLM server usually keeps its model loaded after answering: Ollama unloads it after five minutes by default (`OLLAMA_KEEP_ALIVE`), while llama.cpp and vLLM keep it until they stop.

See [Configuration](/reference/configuration).

## A link won't download

Sites change often and yt-dlp has to keep up. Pull the latest image, which ships a recent yt-dlp. Private, members-only or region-locked videos can't be downloaded.

## The microphone tab can't record

Browsers only allow microphone access on `localhost` or over HTTPS. Open Whismur through a reverse proxy with a TLS certificate, and allow microphone access when the browser asks.

## Some speech is missing or mistimed

- Long recordings are processed in chunks of about 20 seconds (30 for Whisper on the Vulkan image). Quiet moments are preferred as split points, but continuous speech may be cut mid-word.
- Qwen can skip short passages in a second language inside a longer one. Compare with **large-v3** if a mixed-language recording matters.
- Alignment times the words the model recognized; it can't recover speech the model left out.

## A sign-in never finishes

If a provider's sign-in redirects to a `localhost` page that won't load, copy that URL from the address bar and paste it into the sign-in dialog. See [AI features](./ai#connecting-a-provider).

## Still stuck?

Open an [issue on GitHub](https://github.com/mudkipme/whismur/issues) with what you tried and the container logs (`docker logs whismur`).
