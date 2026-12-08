# Scoped theme engine and local studio

Baseline 7fcbb5ae0ed1fc97fbddfa9c3da894cf05f48450; previous staging image build 47973462426 succeeded.
This checkpoint derives a bounded semantic palette, tests all 12 presets,
uses the shared ProgressLine inside the preview, and adds a local draft editor
with seven WCAG contrast checks. Staging store exposes the editor by default
through its preview button; ordinary builds remain closed. E2E fixtures can
exercise /#/store?preview=studio. Invalid drafts render the original palette.
No global DOM style mutations, persisted draft, network writes, grant,
publication, checkout or account settings change. Theme Studio here is a
design prototype, not the final Admin 3.0 editor. Full theme token coverage,
actual global activation and browser checks remain required. Staging image
workflow runs pure cosmetic contract tests before building. New tests have
not yet been observed passing in CI at commit creation.
