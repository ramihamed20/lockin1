---
name: search-public-materials
description: How AI agents can search Lock-in public documentation, academic programs, subjects, published sheet titles, and Help Center guides in Arabic and English.
---

# Searching Public Academic Materials on Lock-in

Lock-in provides two public, read-only interfaces for searching approved public academic metadata and documentation without crawling every page.

## 1. Search for Agents Endpoint

- Endpoint: `https://lockin.ly/.well-known/search?q={query}`
- Supported methods: `GET` (query parameters `q`, `lang=ar|en`, `limit=1..20`, `page=1..10`) and HTTP `QUERY` (RFC 10008 with `Content-Type: text/plain` or `application/json`).
- Response format: `text/markdown; charset=utf-8` with YAML front matter, relevance scores, summaries, and canonical URLs.

## 2. Public MCP Tools

Connect to the Streamable HTTP MCP server at `https://lockin.ly/mcp` and call:
- `search_public_content`: Search across public pages, features, programs, subjects, sheet titles, pricing, and help guides.
- `list_subjects`: List active public subjects (filterable by `program_code` or `cohort_code`).
- `list_available_sheets`: List published sheet titles and metadata for active subjects.
- `get_public_sheet_metadata`: Inspect public metadata (title, subject, language, page count, exam classification) for a specific published sheet UUID.
- `search_help_center`: Search published Help Center answers in Arabic or English.

## Data Boundary

Public search and MCP tools expose only public catalog metadata (program names, subject titles, published sheet titles, and public documentation). Paid sheet PDFs, private student notes, and question bank contents require an authenticated, entitled student session and are never exposed via public agent endpoints.
