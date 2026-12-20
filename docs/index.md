---
layout: home

hero:
  name: Whismur
  text: Private transcription for your recordings
  tagline: Turn recordings, videos and links into searchable, timestamped transcripts. Summarize them, map them out and ask questions—self-hosted on your own GPU or on your iPhone, iPad or Mac.
  image:
    src: /logo.svg
    alt: Whismur
  actions:
    - theme: brand
      text: Get started
      link: /guide/getting-started
    - theme: alt
      text: iPhone, iPad & Mac
      link: /guide/ios
    - theme: alt
      text: View on GitHub
      link: https://github.com/mudkipme/whismur

features:
  - icon: 🎬
    title: Capture from any source
    details: Upload audio or video, paste links from YouTube and yt-dlp sites on the web app, or record in the background and share from Apple Voice Memos on iPhone and iPad.
  - icon: 🎧
    title: Read along and refine
    details: Tap any passage to jump straight to that moment. Use voice-based speaker labels on the web app, or make inline transcript corrections with revision history on iOS.
  - icon: 📝
    title: Search, organize and export
    details: Export plain text, SRT/VTT subtitles, stored audio or JSON archives. On iOS, organize with folders, search across full transcripts and restore from Trash.
  - icon: ✨
    title: Cited AI notes
    details: Built-in and custom templates turn recordings into structured notes with clickable timestamps that play back the exact source passage.
  - icon: 🧠
    title: Interactive mind maps
    details: Explore a recording's topics as a zoomable, foldable map or accessible outline, tap any node for source audio, and export as SVG or text.
  - icon: 💬
    title: Ask AI
    details: Chat with a recording using your own AI provider or a local server. Every answer cites the passages it relies on, with AI Suggestions on iOS.
---

<script setup>
import { VPButton } from "vitepress/theme";
</script>

<div class="home-screenshot">
  <img class="light-only" src="/screenshots/transcript-light.webp" alt="A transcription in Whismur, with the audio player above the timestamped transcript">
  <img class="dark-only" src="/screenshots/transcript-dark.webp" alt="A transcription in Whismur, with the audio player above the timestamped transcript">
</div>

<section class="home-ios">
  <div class="home-ios-header">
    <div>
      <h2>Whismur for iPhone, iPad &amp; Mac</h2>
      <p>Record or import audio and video, then transcribe on device with Apple Speech. Five new recordings each month are free. Whismur Plus unlocks unlimited transcription with one purchase. Requires iOS, iPadOS or macOS 26 or later.</p>
    </div>
    <div class="home-ios-actions">
      <VPButton theme="brand" text="Join TestFlight beta" href="https://testflight.apple.com/join/Sr8vSe5b" />
      <VPButton theme="alt" text="App guide &amp; support" href="/guide/ios" />
    </div>
  </div>
  <div class="home-ios-grid">
    <div>
      <img class="light-only" src="/screenshots/ios-transcript-light.webp" alt="A recording transcript in Whismur for iOS">
      <img class="dark-only" src="/screenshots/ios-transcript-dark.webp" alt="A recording transcript in Whismur for iOS">
    </div>
    <div>
      <img class="light-only" src="/screenshots/ios-notes-light.webp" alt="Cited AI notes in Whismur for iOS">
      <img class="dark-only" src="/screenshots/ios-notes-dark.webp" alt="Cited AI notes in Whismur for iOS">
    </div>
    <div>
      <img class="light-only" src="/screenshots/ios-mindmap-light.webp" alt="An interactive mind map in Whismur for iOS">
      <img class="dark-only" src="/screenshots/ios-mindmap-dark.webp" alt="An interactive mind map in Whismur for iOS">
    </div>
  </div>
</section>
