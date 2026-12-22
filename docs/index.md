---
layout: home

hero:
  name: Whismur
  text: Private transcription for your recordings
  tagline: Record or import audio and video, transcribe privately on your iPhone, iPad or Mac, and turn recordings into cited AI notes, interactive mind maps and Q&A chats. Also available as an open-source self-hosted web app for your own GPU.
  image:
    src: /logo.svg
    alt: Whismur
  actions:
    - theme: brand
      text: Download on the App Store
      link: https://apps.apple.com/app/whismur-recorder-ai-notes/id6807123741
    - theme: alt
      text: iPhone, iPad & Mac
      link: /guide/ios
    - theme: alt
      text: Self-hosted web app
      link: /guide/getting-started

features:
  - icon: 🎙️
    title: Capture from any source
    details: Record directly or import audio and video files on iPhone, iPad and Mac, share from Apple Voice Memos, or paste YouTube and yt-dlp links in the self-hosted web app.
  - icon: 🎧
    title: Read along and refine
    details: Tap any passage to jump straight to that moment. Make inline transcript corrections with revision history on Apple devices, or add voice-based speaker labels on the self-hosted web app.
  - icon: ✨
    title: Cited AI notes
    details: Seven built-in templates and your own custom prompts turn recordings into structured Markdown notes with clickable timestamps that play back the exact source passage.
  - icon: 🧠
    title: Interactive mind maps
    details: Explore a recording's topics as a zoomable, collapsible map or accessible outline, tap any node for source audio, and export as SVG or Markdown.
  - icon: 💬
    title: Ask AI
    details: Chat with a recording using your own AI provider or a local server. Every answer cites the passages it relies on, with role context and AI Suggestions on Apple devices.
  - icon: 🔒
    title: Private by design
    details: Transcription runs locally on your Apple device or your own GPU. Sync across Apple devices with iCloud, or self-host the open-source web app with REST API and MCP support.
---

<script setup>
import { VPButton } from "vitepress/theme";
</script>

<section class="home-section">
  <div class="home-section-header">
    <div>
      <h2>Whismur for iPhone, iPad &amp; Mac</h2>
      <p>Record meetings, lectures, interviews and voice memos—or import audio and video—and transcribe privately on device with Apple Speech. Five new recordings each month are free, or unlock unlimited transcriptions across iPhone, iPad and Mac with a one-time Whismur Plus purchase ($9.99 for a limited time). Requires iOS, iPadOS or macOS 26 or later.</p>
    </div>
    <div class="home-section-actions">
      <VPButton theme="brand" text="Download on the App Store" href="https://apps.apple.com/app/whismur-recorder-ai-notes/id6807123741" />
      <VPButton theme="alt" text="App guide &amp; support" href="/guide/ios" />
    </div>
  </div>
  <div class="home-ios-grid">
    <div>
      <img src="/screenshots/app-iphone-transcript.webp" alt="A recording transcript in Whismur on iPhone">
    </div>
    <div>
      <img src="/screenshots/app-iphone-notes.webp" alt="Cited AI notes in Whismur on iPhone">
    </div>
    <div>
      <img src="/screenshots/app-iphone-mindmap.webp" alt="An interactive mind map in Whismur on iPhone">
    </div>
  </div>
</section>

<section class="home-section">
  <div class="home-section-header">
    <div>
      <h2>Also available as an open-source self-hosted web app</h2>
      <p>Run Whismur in a single Docker container on your own NVIDIA, AMD or Intel GPU. Transcribe uploads, microphone recordings and YouTube or yt-dlp links with open-weight models like Qwen3-ASR, Whisper, Parakeet and Granite—complete with voice-based speaker detection, a REST API and an MCP server.</p>
    </div>
    <div class="home-section-actions">
      <VPButton theme="alt" text="Self-hosting guide" href="/guide/getting-started" />
      <VPButton theme="alt" text="View on GitHub" href="https://github.com/mudkipme/whismur" />
    </div>
  </div>
  <div class="home-screenshot">
    <img class="light-only" src="/screenshots/transcript-light.webp" alt="A transcription in the self-hosted Whismur web app, with the audio player above the timestamped transcript">
    <img class="dark-only" src="/screenshots/transcript-dark.webp" alt="A transcription in the self-hosted Whismur web app, with the audio player above the timestamped transcript">
  </div>
</section>
