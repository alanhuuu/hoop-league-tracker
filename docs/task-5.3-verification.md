# Task 5.3 — Player leaderboard

Verified December 16, 2026. The Players page uses the existing leaderboard API,
extended with `gamesPlayed`, and the shared Graphite Silver styling.

## Behavior

- Columns: Player, Team, GP, MIN, PTS, REB, AST, STL, BLK, TO, FG%, 3P%, FT%, EFF.
  Statistics are per-game averages except GP and shooting percentages.
- Default order: points descending; ties use player ID ascending.
- Search ignores case, whitespace around the query and accents. Serbian `đ`
  matches `dj`. Search and the single-team filter combine.
- All columns toggle ascending/descending. Statistics sort numerically;
  missing values stay last in either direction. Zero and negative efficiency
  remain valid values. Displayed averages have one decimal; sorting uses the
  original precision. Percentages retain the stored 0–100 scale.
- All matching players render immediately in the scrollable table. There is no
  pagination or Load more button. Search, team and sorting changes return the
  table to its top; the footer counts matches against the full dataset.
- Loading, retryable errors, an empty season and no filter matches have separate
  states. The page validates API data before rendering it.
- The table region scrolls horizontally and vertically, with sticky column
  headings and player names. Controls have labels, compact 36px desktop heights
  and 44px minimum heights on mobile.
  Sort state is exposed through `aria-sort`; result counts are announced through
  a polite live region.

## Validation

- `npm test`: eight regression tests passed for search, combined filtering,
  numerical and text ordering, missing values, zeroes, stable ties, games played,
  formatting and malformed responses. The web CI job now runs these tests.
- `npm run typecheck -- --incremental false`: passed.
- `npm run build`: passed. Repeated successfully in a temporary application copy
  to isolate production browser verification from existing development servers.
- API response exactly matched a read-only SQL query for all **173 players** in
  league 290, season 2026–27, including GP and the full stored averages object.
  Empty and failed database queries returned the expected 200/500 responses.
- Chrome production checks passed at **1440×900, 1280×720, 1024×768,
  768×1024, 390×844 and 360×800**. No document overflow; table overflow stays
  inside its region. Sticky headings/player names were checked after scrolling.
- Browser checks covered 25 → 50 → all rows, preserved rows, button removal,
  filter/sort resets, combined team/name filtering, accent matching, complete
  team options after filtering, zero formatting, keyboard sorting, visible focus,
  loading, retry after failure, empty data, no matches and malformed responses.
  Controlled responses used a 61-player fixture; live data was also checked.
- Load more and sorting did not trigger additional API requests. No uncaught
  browser exceptions were observed. `git diff --check` passed.

Browser scripts, screenshots and JSON results are local artifacts in
`/private/tmp/courtside-task53/`. The committed logic tests are in
`apps/web/tests/leaderboard.test.mjs`. Safari, Firefox, physical devices and
screen readers were not tested.

## Reference styling refinement

Adjusted the shared palette and leaderboard CSS to match the supplied reference
more closely: neutral smoky graphite/silver, softer frosted panel and control
gradients, finer dividers, a continuous table without its enclosing border,
matching sticky player cells, 36px desktop rows, and compact rounded sort tints.
Inactive sort arrows appear on hover/focus, keeping the table quieter. Existing
controls and behavior are retained, including Load more.

The production build, type check and browser behavior checks passed. Screenshots
were reviewed at the six sizes above plus the reference's **900×574** size. Text
contrast sampled against rendered screenshot backgrounds was at least **5.03:1**
across the checked viewports. Mobile controls retain 44px targets. No document
overflow or browser exceptions were observed. Updated screenshots and results
are in `/private/tmp/courtside-task53-style/`.

A further material pass strengthens the broad silver shell/panel highlights,
adds one continuous diagonal gradient behind the table rows, and gives controls,
active navigation and the sort indicator a reflective sheen, inset highlights
and soft shadows. Sticky player cells retain an opaque backing for legibility.
The production build and browser checks passed at all seven sizes; sampled text
contrast remained at least **5.08:1**. Screenshots and results are in
`/private/tmp/courtside-task53-gloss/`.

## Liqui Design integration

Installed `@liqui-design/glass` **0.8.0** and registered `@liqui-design` in
`components.json`. The upstream button/select source is kept separately in
`src/components/ui/liqui`, along with its MIT license; the original shadcn Button
is preserved. Neutral `--lq-*` tokens and `material.ts` share the palette and
optics, with no color dispersion, low edge shading and restrained refraction.

The shell uses `LiquiBackdrop` and `LiquiThemeProvider`; `LiquiGlass` supplies the
main panel's frosted material. The scrolling content wrapper is
`.page-glass-content`, inside the existing main landmark. Search, the team trigger
and action buttons use the library's glass surfaces. The dropdown popup uses a
denser frosted material so table text does not compete with its options. Table
data stays crisp above the glass layers.

Validation passed:

- Type check, production build, all eight logic tests, and `git diff --check`.
- Live API data and all prior leaderboard interactions at seven viewport sizes.
- New glass buttons activate with both Enter and Space, and retain visible focus.
- Team selection works with the keyboard; Escape closes the popup and returns
  focus to the trigger. Open/closed checks use `aria-expanded`, since Base UI may
  retain a hidden popup in the DOM.
- The mobile popup fits within the viewport, scrolls its full team list and has
  at least 44px option targets. Desktop/mobile screenshots were reviewed after
  the opening transition completed.
- Sampled main-view text contrast was at least **5.40:1**. No uncaught browser
  exceptions were observed.

Browser checks used Chrome against an isolated production build. Safari, Firefox,
physical devices and screen readers remain unverified; the library provides
frosted fallbacks where SVG backdrop refraction is unavailable. Artifacts are in
`/private/tmp/courtside-task53-liqui/`.

Column headers now use plain text and a direction arrow for sorting. Removed
the hover fill and active header's glossy background, rounded shape and shadow;
keyboard focus and clickable sorting are retained.

The leaderboard now fills the card's available height: an automatic toolbar row,
a flexible scrolling table row and an automatic footer row replace the table's
64dvh limit. The count and Load more stay at the bottom of the card. Production
build and seven desktop/tablet/mobile layout checks passed, including 360×480;
the content does not overflow and Load more still works. Screenshots and metrics
are in `/private/tmp/courtside-task53-height/`.

## Show all players

Removed the incremental row limit, its state/constant and Load more. Every
matching player now renders immediately in the scrolling table. The footer shows
matching players against the complete dataset; search, team selection and sorting
still reset the table's scroll position. Earlier Load more checks above describe
the superseded implementation.

The production build, eight logic tests and browser checks passed. Verified all
**173 real players** render in the original default order, all rows sort, team
and accent-insensitive name filters combine, counts remain accurate, and filters
and sorting do not refetch. A 61-player fixture showed all 61 rows and all 31 team
matches without a cap. Seven desktop/tablet/mobile layout checks passed, including
360×480, with the footer visible and the last row reachable by scrolling.
Artifacts are in `/private/tmp/courtside-task53-all-players/`.

## Automatic browser darkening

The user confirmed Safari was forcing a dark appearance when the table appeared
dark with unreadable values. The authored theme has no dark table variant.
Changed the root declaration from `color-scheme: light` to `only light`, and added
`colorScheme: "only light"` to the Next.js viewport export so the browser receives
the opt-out before styles load. This follows
[WebKit's documented opt-out](https://webkit.org/blog/18541/introducing-adaptive-dark-mode/).

Production build passed. Browser verification used Chromium's automatic darkening
emulation: before the fix, forced darkening repainted the page; after the fix,
sampled table/header pixels stayed identical under normal light, OS dark
preference and forced darkening at 402×740 and 1440×900. The initial meta tag was
also verified. This checks the opt-out, not a physical iPhone Safari rendering.
Artifacts are in `/private/tmp/courtside-mobile-colors/`.
