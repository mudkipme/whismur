# Whismur privacy policy

Effective December 22, 2026

This policy covers both the Whismur app for iPhone, iPad and Mac and the open-source self-hosted Whismur web app. You can record, import, transcribe, search and export without a Whismur account. Neither app sends your audio or transcripts to the developer.

## Recording and transcription

### iPhone, iPad and Mac

Whismur uses the microphone when you record and reads the audio or video files you choose to import (including through Files or the Share Sheet). Apple Speech transcribes audio on your device. Apple may download a speech model for your selected language. Whismur does not send your audio to the developer or to an AI provider for transcription.

Your device stores recordings, imported audio, transcripts, edits, folders and generated results. You can manage microphone access in system settings.

### Self-hosted web app

The self-hosted web app runs on hardware you control. It uses your browser's microphone when you record, reads files you upload, and—when you paste a media link—downloads the media directly from that third-party site using yt-dlp.

Speech and speaker-detection models are downloaded from Hugging Face to your server's data directory when you choose them, and transcription runs locally on your GPU. All recordings, transcripts, models and settings stay in your own server data volume.

## Optional iCloud Sync (iPhone, iPad and Mac)

If you turn on iCloud Sync, Whismur uses your private iCloud account to sync library data, including audio, transcripts, revisions, folders, notes, mind maps, chats, custom prompts and free transcription usage. Apple operates iCloud under its [privacy policy](https://www.apple.com/legal/privacy/). Turning sync off stops future syncing on that device and does not erase existing copies.

## Optional AI services

In both apps, you choose whether to connect an AI provider or a local OpenAI-compatible server. When you request notes, summaries, mind maps, Ask AI answers or suggestions, Whismur sends only the text needed for that task directly to your chosen endpoint. This may include transcript passages, prompts, your question, role and previous chat messages. Audio is not included. If you enable automatic summaries on Apple devices, new transcriptions can trigger these requests automatically.

Your provider handles requests under its own privacy and retention terms. Check those terms before sharing sensitive information. On Apple devices, **Test Connection** sends a short test prompt.

- **Credential storage on iPhone, iPad and Mac**: API keys and sign-in tokens are kept in the device Keychain. You can clear a key or sign out in Settings and save the change.
- **Credential storage on the self-hosted web app**: API keys and sign-in tokens added in the web UI are stored unencrypted in the server's local database (`whismur.db`) or supplied through container environment variables. Because the self-hosted server has no built-in login, keep it on a trusted network or behind an authenticating reverse proxy.

Whismur may request updated provider and model lists via Pi at launch or when you refresh the catalog. These requests identify the provider and do not include recordings, transcripts or credentials. A provider may also receive a request for the models available to your account. As with other internet connections, services can see connection information such as your IP address.

## Optional MCP server (self-hosted web app)

If you connect an AI agent to the self-hosted server's MCP endpoint (`/mcp`), the agent can read transcripts and notes and submit links for transcription. Restrict the server to a trusted network or authenticating reverse proxy, and note that cloud-based agents may send retrieved text to their own model provider.

## Purchases and usage

- **iPhone, iPad and Mac**: Apple handles Whismur Plus purchases and restores through the App Store. Whismur checks whether you own Whismur Plus and does not receive your payment card details. To count free monthly transcriptions, the app records a recording identifier and calendar month. Deleting the recording does not reset the count.
- **Self-hosted web app**: Free and open source, with no in-app purchases or usage counting.

## Sharing, retention and deletion

Whismur does not sell personal information, display ads or track you for advertising in either app. If you export or share content, the recipient or service you choose receives it, and you control those copies separately.

- **iPhone, iPad and Mac**: Move a recording to Trash to remove it from the library. Delete it permanently from Trash to remove its audio and related content. Deletions sync when iCloud Sync is enabled.
- **Self-hosted web app**: Deleting a transcription removes its transcript, stored audio, summaries, mind maps and chats from your server immediately. You control server backups and the data volume directly.

Deleting a recording does not remove exports, backups or information already sent to another service.

## Contact

For privacy requests or support, email [support@carmel.works](mailto:support@carmel.works). For bug reports related to the open-source self-hosted server, you can also open an issue on [GitHub](https://github.com/mudkipme/whismur/issues). Please do not send API keys or private recordings. We use information you send to respond to your request. We will post updates to this policy here with a revised effective date.
