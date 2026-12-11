# AI features

Summaries, mind maps and Ask AI use a language model from a provider you connect. Transcription itself never needs one.

The model reads the transcript page by page through tools rather than in a single prompt, so long recordings work too. Summaries and mind maps read the whole transcript before writing; Ask AI looks up what each question needs. Answers cite the passages they draw on, and every citation is checked against the transcript.

## Connecting a provider

Open **AI → Providers** and press **Connect** next to a provider.

![AI providers](/screenshots/ai-providers-light.webp){.screenshot .light-only}
![AI providers](/screenshots/ai-providers-dark.webp){.screenshot .dark-only}

- **API key**: paste a key from OpenAI, Anthropic, Google, OpenRouter, DeepSeek, Groq, xAI, Amazon Bedrock and many more.
- **Subscription sign-in**: use an existing plan such as Claude Pro/Max, ChatGPT or GitHub Copilot, where the provider supports it.
- **Environment variables**: keys set on the container, such as `OPENAI_API_KEY` or `ANTHROPIC_API_KEY`, are picked up without signing in.
- **Add endpoint**: connect any OpenAI-compatible server, such as Ollama, LM Studio, vLLM or llama.cpp, to keep everything local. Its models are listed automatically.

::: tip Running the model on the same GPU
Check **Local LLM** when you add the endpoint, or later from its **⋯** menu. Summaries, mind maps and questions using it then wait for running and queued transcriptions to finish, and the transcription model is unloaded before they start. Transcriptions likewise wait for them to finish, then for the LLM server to free enough VRAM (see [The GPU runs out of memory](./troubleshooting#the-gpu-runs-out-of-memory)).
:::

::: tip Sign-ins that end on localhost
Some subscription sign-ins finish by redirecting to a `localhost` address. When Whismur runs on another machine or in Docker, that page won't load. Copy the URL from your browser's address bar and paste it into the sign-in dialog.
:::

## Summaries

On a transcription, open **Summary** and press **Summarize**. Pick a template, a model and, for models that reason, how much effort they spend. The models you used last are listed under **Recent** with their effort, and the newest one is picked for you.

![A summary with timestamp citations](/screenshots/summary-light.webp){.screenshot .light-only}
![A summary with timestamp citations](/screenshots/summary-dark.webp){.screenshot .dark-only}

Timestamps in the summary are citations. Click one to see the passage it refers to and play it. The **⋯** menu copies the summary as Markdown or downloads it as a `.md` file.

You can write as many summaries as you like, for example with different templates or models, and switch between them from the list at the top.

### Templates

The built-in templates are **Smart notes**, **Meeting minutes**, **Lecture notes**, **Interview**, **Voice memo**, **Action items** and **Brief**. Create your own under **AI → Templates**: describe what to write, and the model answers in Markdown, in the recording's language unless your prompt asks for another. Duplicate a built-in template to use it as a starting point.

![Summary templates](/screenshots/ai-templates-light.webp){.screenshot .light-only}
![Summary templates](/screenshots/ai-templates-dark.webp){.screenshot .dark-only}

## Mind maps

**Mind map** draws the recording's topics as a tree that appears while the model writes it.

![A mind map](/screenshots/mindmap-light.webp){.screenshot .light-only}
![A mind map](/screenshots/mindmap-dark.webp){.screenshot .dark-only}

- Drag to pan, scroll or pinch to zoom, and click a circle to fold a branch. The buttons in the corner zoom, fit the map to the view, and go full screen.
- **Outline** shows the same map as an indented list, which is easier to read on small screens.
- Timestamps on a point open the passages it came from.
- The **⋯** menu copies the map as a Markdown outline, or downloads it as Markdown or as an SVG image.

## Ask AI

**Ask AI** is a chat about the transcription. Start from a suggested question or type your own, then ask follow-ups; the model remembers the conversation. You can switch models and reasoning effort between questions.

![Ask AI](/screenshots/ask-ai-light.webp){.screenshot .light-only}
![Ask AI](/screenshots/ask-ai-dark.webp){.screenshot .dark-only}

Expand **lookups in the transcript** to see what the model searched for. Chats are saved, so you can come back to them from the list at the top or start a new one.

## Privacy and storage

- The transcript text is sent to the provider you choose: all of it for summaries and mind maps, the passages it looks up for Ask AI. Audio is never sent. Use a local endpoint such as Ollama to keep everything on your machine.
- If the server restarts while a summary, mind map or answer is being written, it picks up where it left off.
- API keys and sign-in tokens are stored unencrypted in the data volume. Anyone who can reach Whismur can use your connected providers, so [keep it on a trusted network](./getting-started#install).
