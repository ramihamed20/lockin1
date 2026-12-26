---
name: discover-lockin
description: Overview of the Lock-in educational platform for students in Libya, including bilingual Arabic and English entry points, official channels, and public discovery endpoints.
---

# Discovering Lock-in

Lock-in (`https://lockin.ly`) is an independent educational platform for university students in Libya. It brings course sheets, PDF annotations, Active Study, practice questions, mistake review, and study planning together in one connected environment.

## Official Entry Points

- Arabic home: `https://lockin.ly/home/`
- English home: `https://lockin.ly/en/home/`
- About & Official Facts: `https://lockin.ly/about/` and `https://lockin.ly/en/about/`
- Universities & Open Study Paths: `https://lockin.ly/universities/` and `https://lockin.ly/en/universities/`
- Pricing & Subscriptions: `https://lockin.ly/pricing/` and `https://lockin.ly/en/pricing/`
- Help Center: `https://lockin.ly/help/` and `https://lockin.ly/en/help/`
- Official Telegram channel: `https://t.me/lock_in_official`

## Machine-Readable Discovery Endpoints

- Full documentation index: `https://lockin.ly/llms.txt` and `https://lockin.ly/llms-full.txt`
- Search for Agents: `https://lockin.ly/.well-known/search?q={query}` (supports `GET` and HTTP `QUERY`)
- AI Catalog (ARD): `https://lockin.ly/.well-known/ai-catalog.json`
- API Catalog (RFC 9727): `https://lockin.ly/.well-known/api-catalog`
- MCP Server Card: `https://lockin.ly/.well-known/mcp/server-card.json`
- Public MCP Server (Streamable HTTP): `https://lockin.ly/mcp`

## Content Negotiation

Send `Accept: text/markdown` to any public Lock-in page URL to receive a clean Markdown representation with YAML front matter. Standard browser requests continue to receive HTML.
