# Task 5.2 — Design system and layout

Verified December 16, 2026 against the Courtside Graphite Silver design
specification, version 1.0. All eight acceptance criteria passed in desktop
Chrome with mobile and touch emulation.

## Acceptance checklist

| Requirement | Result and evidence |
|---|---|
| Graphite Silver theme | Complete. Continuous CSS graphite/silver gradient, one translucent light content surface, opaque fallback, neutral active states, restrained border and shadow. Desktop, mobile, focus and fallback screenshots reviewed. |
| Shared design tokens | Complete. Central palette, font family/sizes/line heights/weights, tabular numerals, 4px spacing scale, radii, borders, elevation, blur and focus tokens. Existing Tailwind/shadcn semantic colours map to this palette. Both pages consume the same styles. |
| Reusable root layout | Complete. One `AppShell` wraps all pages with a route-aware heading, static KLS / 2026–27 context, navigation and a flexible scrolling content surface. The shell DOM persists during link navigation. |
| Players/Games navigation | Complete. Real Next.js links navigate between `/players` and `/games` using mouse, Enter and emulated touch. |
| Active-page highlighting | Complete. Derived from `usePathname`, with `aria-current="page"`. Checked direct navigation, refresh, back/forward and existing nested `/players/15` and `/games/18328` routes. |
| Minimal placeholders | Complete. Players shows “Player statistics will appear here.” Games shows “Game logs will appear here.” One main landmark and one route heading; no fake data or inactive controls. |
| Responsive layout | Complete. Both routes checked at all six specified viewports. Rail on desktop/tablet; labeled bottom navigation below 768px. No document overflow or overlapping controls. Long unbroken content wraps and scrolls inside the panel. Emulated top/bottom/side safe-area insets are respected. |
| Accessible navigation | Complete. Named icon links, at least 44×44px targets, visible 2px keyboard focus, hover/focus labels on the rail, visible mobile labels and a working skip link. Mouse, keyboard and emulated touch activation checked. |

## Validation

- `npm run typecheck -- --incremental false`: passed.
- `npm run build`: passed, including Next.js's configured build checks.
- `git diff --check`: passed.
- No standalone lint or frontend test script is configured. Browser checks used
  Chrome DevTools Protocol without adding a testing dependency to the project.
- Both Players and Games passed at **1440×900, 1280×720, 1024×768, 768×1024,
  390×844 and 360×800**: 12 route/viewport combinations.
- Sampled actual screenshot pixels beside text runs to check contrast against
  the composited gradient and translucent panel. The minimum sampled contrast
  across the checked text/icons was **5.04:1** after increasing gradient prominence.
  A diffuse shade at the top of the shell and secondary text `#41474E` maintain
  contrast with the darker graphite start and brighter silver finish. The panel
  is slightly more translucent so the transition remains visible through it.
- Forced the opaque panel fallback and verified its `#E8E9EB` background.
- Safe-area emulation: 24px top, 34px bottom, 12px left/right; no document overflow
  and navigation remains above the bottom inset. Viewport uses `viewport-fit=cover`.
- No uncaught browser exceptions or `/api/` requests during the shell checks.
- The existing database-count home page returned HTTP 200.

Browser verification script, JSON results and screenshots are local review
artifacts in `/private/tmp/courtside-task52/`. This is not a committed regression
test suite. Safari, Firefox, physical devices and screen readers were not tested.
The stronger-gradient revision was rechecked on the running development server
at `http://localhost:3000` after a successful production build. Both routes passed
all six viewport checks and the navigation, focus, fallback and safe-area checks.

## Changed files

- `apps/web/src/app/globals.css`: shared tokens, theme bridge, shell styling,
  responsive rules and focus/hover states.
- `apps/web/src/components/app-shell.tsx`: shared header, route-aware navigation,
  skip link and principal content surface.
- `apps/web/src/app/layout.tsx`: mounts the shell and sets safe-area viewport metadata.
- `apps/web/src/app/players/page.tsx` and `apps/web/src/app/games/page.tsx`: placeholders.
- `apps/web/src/app/page.tsx`: fits the documented home page into the shared surface.
- Existing `players/[id]/page.tsx` and `games/[id]/page.tsx`: retain minimal
  placeholders while removing duplicate main landmarks/headings.
- `README.md` and this document: styling conventions and verification record.

## Scope decisions

The written specification is the implementation reference. The existing system
sans-serif stack is retained, with no font downloads or new dependencies. The
documented home page and its read-only database count are preserved. League and
season context remain static.

Leaderboard data, filters, sorting, player drawer, charts, advanced statistics,
game logs, new routes and API/database changes remain deferred to later tasks.
