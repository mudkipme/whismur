---
layout: home

hero:
  name: Whismur
  text: Private transcription on your GPU or iPhone
  tagline: Turn recordings, videos and links into searchable, timestamped transcripts. Summarize them, map them out and ask questions—self-hosted on your NVIDIA GPU or on device on iPhone and iPad.
  image:
    src: /logo.svg
    alt: Whismur
  actions:
    - theme: brand
      text: Get started
      link: /guide/getting-started
    - theme: alt
      text: iPhone & iPad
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
import { withBase } from "vitepress";
</script>

<div class="home-screenshot">
  <img class="light-only" src="/screenshots/transcript-light.webp" alt="A transcription in Whismur, with the audio player above the timestamped transcript">
  <img class="dark-only" src="/screenshots/transcript-dark.webp" alt="A transcription in Whismur, with the audio player above the timestamped transcript">
</div>

<section class="home-ios">
  <div class="home-ios-header">
    <div>
      <h2>Also on iPhone &amp; iPad</h2>
      <p>Record anywhere, share directly from Apple Voice Memos, and transcribe 100% on device with Apple Speech—no server or subscription needed. Requires iOS / iPadOS 26.0 or later.</p>
    </div>
    <div class="home-ios-actions">
      <a class="home-ios-btn primary" href="https://testflight.apple.com/join/Sr8vSe5b" target="_blank" rel="noreferrer">Join TestFlight beta</a>
      <a class="home-ios-btn secondary" :href="withBase('/guide/ios')">Explore iOS app &amp; Web comparison</a>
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
