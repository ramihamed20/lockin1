# Decoration preview checkpoint

Base d5694c04148c8829599e4cb3f19bb1399eb06432; preceding studio staging image build 48044347032 passed.
Adds 18 local CSS-only design presets: six frames, six banners and six timers.
Staging storefront switches between existing theme/studio and new decoration
gallery. Independent selections combine in a sample profile and static timer.
No timer engine, ownership, persistent customization, financial mutations,
global CSS overrides, or new dependencies. Preview state resets on leaving
the category. E2E route /#/store?preview=decorations is development/fixture
only outside explicitly enabled staging builds. New node and Playwright
tests are authored; staging workflow already includes cosmetic node tests.
Actual browser and deployment evidence remain outstanding.
