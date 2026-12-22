# AI features

AI notes (summaries), interactive mind maps and Ask AI work the same way across iPhone, iPad, Mac and the self-hosted web app—using a language model from a provider you connect. Transcription itself never needs an AI provider.

In both apps, the model reads the transcript page by page through tools rather than in a single prompt, so long recordings work end to end. Notes and mind maps read the whole transcript before finalizing; Ask AI searches and reads what each question needs. Answers cite the passages they draw on, and every citation is verified against the transcript.

## Connecting a provider {#connecting-a-provider}

Open **Settings → AI** on iPhone, iPad and Mac, or **AI → Providers** on the self-hosted web app.

![AI providers in the self-hosted web app](/screenshots/ai-providers-light.webp){.screenshot .light-only}
![AI providers in the self-hosted web app](/screenshots/ai-providers-dark.webp){.screenshot .dark-only}

- **API key**: Paste a key from OpenAI, Anthropic, Google, OpenRouter, DeepSeek, Groq, xAI, Amazon Bedrock and many more.
- **Account / subscription sign-in**: Use a supported provider account where available—browser sign-in with a localhost callback, pasted redirects or device codes depending on the provider.
- **Custom endpoints and local servers**: Connect any OpenAI-compatible server, such as Ollama, LM Studio, vLLM or llama.cpp (including keyless servers on your LAN), to keep everything local.
- **Models and reasoning effort**: Pick from refreshed model catalogs and adjust reasoning or thinking levels where supported.

Platform-specific options:

- **iPhone, iPad and Mac**: Verify your setup with **Test Connection** before saving, and set custom model IDs or token limits under **Advanced** for API key and local server configurations.
- **Self-hosted web app**: Container environment variables such as `OPENAI_API_KEY` or `ANTHROPIC_API_KEY` are picked up automatically without signing in.

::: tip Running a local LLM on the same GPU (self-hosted web app)
Check **Local LLM** when you add an endpoint, or later from its **⋯** menu. Summaries, mind maps and questions using it wait for running and queued transcriptions to finish and unload the transcription model first; transcriptions likewise wait for the LLM to finish and free enough VRAM (see [The GPU runs out of memory](./troubleshooting#the-gpu-runs-out-of-memory)).
:::

::: tip Sign-ins that end on localhost
Some account sign-ins finish by redirecting to a `localhost` address. If that page can't load (for example when running in Docker or on another machine), copy the URL from your browser's address bar and paste it into the sign-in dialog.
:::

## AI notes and summaries

Open **AI notes** (Apple devices) or **Summary** (self-hosted web app) on any recording to turn the transcript into structured Markdown notes.

<div class="ipad-screenshots">
  <div>
    <img src="/screenshots/app-ipad-notes.webp" alt="Cited AI notes in Whismur on iPad">
  </div>
</div>

![A summary with timestamp citations in the self-hosted web app](/screenshots/summary-light.webp){.screenshot .light-only}
![A summary with timestamp citations in the self-hosted web app](/screenshots/summary-dark.webp){.screenshot .dark-only}

- **Playable citations**: Timestamps in the notes are citations. Tap or click one to inspect the original quote and play the matching audio.
- **Multiple versions**: Generate as many versions as you like with different templates or models; earlier versions are preserved so you can switch between them.
- **Export as Markdown**: Copy or export notes as `.md` files.
- **Optional auto-summarize** *(iPhone, iPad & Mac)*: Notes are generated on demand by default, or you can enable **Auto-Summarize After Transcription** in Settings using your preferred default template.

### Templates

Both apps include the same seven built-in templates: **Smart notes**, **Meeting minutes**, **Lecture notes**, **Interview**, **Voice memo**, **Action items** and **Brief**.

Create your own custom prompts in **Settings → Prompt Manager** on Apple devices, or **AI → Templates** on the self-hosted web app. Describe what you want extracted and the model answers in structured Markdown.

![Summary templates in the self-hosted web app](/screenshots/ai-templates-light.webp){.screenshot .light-only}
![Summary templates in the self-hosted web app](/screenshots/ai-templates-dark.webp){.screenshot .dark-only}

## Mind maps

**Mind map** organizes the recording's central topics, themes and supporting points into an interactive tree.

<div class="ipad-screenshots">
  <div>
    <img src="/screenshots/app-ipad-mindmap.webp" alt="An interactive mind map in Whismur on iPad">
  </div>
</div>

![A mind map in the self-hosted web app](/screenshots/mindmap-light.webp){.screenshot .light-only}
![A mind map in the self-hosted web app](/screenshots/mindmap-dark.webp){.screenshot .dark-only}

- Pan, scroll or pinch to zoom, fit the map to your screen, and collapse or expand branches.
- Switch to **Outline** for an indented list (automatically selected for VoiceOver and accessibility text sizes on Apple devices).
- Tap or click any topic node or timestamp to inspect its supporting transcript passages and play the audio.
- Export as an **SVG** image or a **Markdown / text outline**.

## Ask AI

**Ask AI** lets you have multiple saved chats per recording, ask follow-up questions with conversation memory, and jump straight to the cited source passages behind every answer.

<div class="ipad-screenshots">
  <div>
    <img src="/screenshots/app-ipad-ask.webp" alt="Ask AI chat with source citations in Whismur on iPad">
  </div>
</div>

![Ask AI in the self-hosted web app](/screenshots/ask-ai-light.webp){.screenshot .light-only}
![Ask AI in the self-hosted web app](/screenshots/ask-ai-dark.webp){.screenshot .dark-only}

- **Transparent live progress**: Expand **Work** (Apple devices) or **lookups in the transcript** (web app) to see streaming progress and what the model searched for.
- **Role context & AI Suggestions** *(iPhone, iPad & Mac)*: Add an optional role or goal to a chat, or run **AI Suggestions** to surface overlooked issues, actionable next steps and follow-up questions tailored to your role.
- **Switch models anytime** *(self-hosted web app)*: Change models and reasoning effort between messages in the same chat.

Ask AI focuses on one recording at a time and does not search the web or other recordings. To search and compare across recordings on a self-hosted server, see [Connect an AI agent with MCP](./mcp).

## Privacy and storage

- Only the transcript text needed for a request (plus your prompt, question or role) is sent to your chosen provider. Audio is never sent. Use a local OpenAI-compatible server such as Ollama to keep everything on your machine or LAN.
- On iPhone, iPad and Mac, API keys and sign-in tokens are stored in the device Keychain.
- On the self-hosted web app, credentials added in the UI are stored unencrypted in the data volume—[keep it on a trusted network](./getting-started#install)—and in-progress summaries, mind maps and chats resume automatically after a server restart.

See the [Privacy policy](/privacy) for full details.
