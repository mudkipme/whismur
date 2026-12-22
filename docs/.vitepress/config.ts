import { defineConfig } from "vitepress";

const repo = "https://github.com/mudkipme/whismur";

export default defineConfig({
  title: "Whismur",
  description:
    "Private on-device transcription for iPhone, iPad and Mac—also available as an open-source self-hosted web app—with cited AI notes, mind maps and chat.",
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
      { text: "iPhone, iPad & Mac", link: "/guide/ios" },
      { text: "Guide", link: "/guide/transcribing", activeMatch: "/guide/(?!ios$)" },
      { text: "Privacy", link: "/privacy" },
      { text: "Reference", link: "/reference/configuration", activeMatch: "/reference/" },
    ],
    sidebar: [
      {
        text: "Getting started",
        items: [
          { text: "iPhone, iPad & Mac", link: "/guide/ios" },
          { text: "Self-hosted web app", link: "/guide/getting-started" },
          { text: "Privacy policy", link: "/privacy" },
        ],
      },
      {
        text: "Features",
        items: [
          { text: "Recording & transcribing", link: "/guide/transcribing" },
          { text: "Reading, organizing & exporting", link: "/guide/transcriptions" },
          { text: "AI features", link: "/guide/ai" },
        ],
      },
      {
        text: "Self-hosted server",
        items: [
          { text: "Choosing a model", link: "/guide/models" },
          { text: "Connect an AI agent (MCP)", link: "/guide/mcp" },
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
