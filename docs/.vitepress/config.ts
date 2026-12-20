import { defineConfig } from "vitepress";

const repo = "https://github.com/mudkipme/whismur";

export default defineConfig({
  title: "Whismur",
  description: "Private transcription on your own GPU or on iPhone, iPad and Mac, with AI summaries, mind maps and chat.",
  base: process.env.DOCS_BASE || "/",
  cleanUrls: true,
  lastUpdated: true,
  ignoreDeadLinks: "localhostLinks",
  head: [
    ["link", { rel: "icon", type: "image/svg+xml", href: `${process.env.DOCS_BASE || "/"}logo.svg` }],
    ["meta", { name: "theme-color", content: "#5935a8" }],
  ],
  themeConfig: {
    logo: "/logo.svg",
    nav: [
      { text: "Guide", link: "/guide/getting-started", activeMatch: "/guide/(?!ios$)" },
      { text: "iPhone, iPad & Mac", link: "/guide/ios" },
      { text: "Privacy", link: "/privacy" },
      { text: "Reference", link: "/reference/configuration", activeMatch: "/reference/" },
    ],
    sidebar: [
      {
        text: "Guide",
        items: [
          { text: "Getting started", link: "/guide/getting-started" },
          { text: "iPhone, iPad & Mac", link: "/guide/ios" },
          { text: "App privacy", link: "/privacy" },
          { text: "Transcribing", link: "/guide/transcribing" },
          { text: "Reading and exporting", link: "/guide/transcriptions" },
          { text: "Connect an AI agent (MCP)", link: "/guide/mcp" },
          { text: "Choosing a model", link: "/guide/models" },
          { text: "AI features", link: "/guide/ai" },
          { text: "Troubleshooting", link: "/guide/troubleshooting" },
        ],
      },
      {
        text: "Reference",
        items: [
          { text: "Configuration", link: "/reference/configuration" },
          { text: "REST API", link: "/reference/api" },
          { text: "How it works", link: "/reference/architecture" },
          { text: "Development", link: "/reference/development" },
        ],
      },
    ],
    socialLinks: [{ icon: "github", link: repo }],
    editLink: { pattern: `${repo}/edit/main/docs/:path`, text: "Edit this page on GitHub" },
    search: { provider: "local" },
    footer: { copyright: "Copyright © Mudkip" },
  },
});
