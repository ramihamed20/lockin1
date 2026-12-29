---
name: academic-programs
description: Guide to Lock-in supported Libyan universities, academic programs (Medicine and Dentistry), and cohort-scoped study paths.
---

# Understanding Supported Academic Programs on Lock-in

Lock-in organizes study materials around verified academic programs and student cohorts in Libya.

## How Programs and Cohorts Work

1. **Academic Program**: Represents a university faculty/program (for example, Medicine or Dentistry in supported Libyan cities).
2. **Student Cohort**: Represents a specific intake, batch, or academic year within a program.
3. **Cohort-Scoped Access**: Published subjects, sheets, and question sources are scoped to each cohort so students see materials that match their curriculum.

## Checking Live Availability

Availability changes as new cohorts open for registration. Always verify live availability rather than assuming a university or batch is active:

- Human-readable pages: `https://lockin.ly/universities/` (Arabic) and `https://lockin.ly/en/universities/` (English)
- Program overview pages: `/medicine/`, `/en/medicine/`, `/dentistry/`, `/en/dentistry/`
- Public API: `GET https://lockin.ly/api/v1/auth/cohorts`
- MCP tool: `list_academic_programs` on `https://lockin.ly/mcp`
