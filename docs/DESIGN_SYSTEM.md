# Design System: Haven

The shared look and building blocks of the Haven front end (P3, 2026-12-10). Read this before you add or restyle a screen.
Phase 4 (page-by-page polish, 2026-12-10) applied these rules to every module screen and added the shared page patterns in sections 11 to 13. Later phases follow them.
Sign-out confirmation and Haven calendar (2026-12-13, professor's suggestions): sections 5 and 12b.
Property photos S8 (2026-12-13): gallery on the property page and cover photos on property cards (section 11).
Redesign extras S3 and S6 (2026-12-13): occupancy donut (section 8) and table spacing (section 12).
Redesign Phase 5 (2026-12-13): dialogs, toasts, form errors, page error cards and empty states (section 13).
Redesign Phase 4 (2026-12-13): module pages and print styles (sections 11, 12 and 12a).
Redesign Phase 3 (2026-12-13): app shell and the seven dashboards (sections 5 and 8).
Redesign Phase 2 (2026-12-13): landing page, sign-in, registration, MFA screens (CSS only) and the change-password meter (section 9).
Redesign Phase 1 (2026-12-13): navy and teal gradient palette, Plus Jakarta Sans, 44px buttons, icon Back button, more-actions menu, avatars, icon tiles, skeleton loading, sticky table headers and the logo (sections 2, 3 and 3a).

## 1. Ground rules
- **Identity:** navy and teal, with the gradients in section 2.1a. Do not add new brand colours. Use at most 2 or 3 gradients per screen; plain white cards stay the default surface.
- **No frameworks or libraries.** Plain HTML, CSS and JavaScript only. Icons are inline SVG from `frontend/js/icons.js`.
- **Local font only.** Plus Jakarta Sans (OFL 1.1) is served from `frontend/assets/fonts/` with system fonts as the fallback. The security policy (Helmet defaults) blocks external fonts and images, so never link to Google Fonts, CDNs or remote images.
- **Tokens, not raw values.** Colours, spacing, font sizes, radii and shadows come from the CSS variables in `:root` at the top of `frontend/css/app.css`. A raw colour (`#...`, `rgb(...)`) outside `:root` is a bug.
- **No inline styles** for layout. Use the layout helpers (section 4). The only allowed inline styles are values computed from data, such as chart bar widths in `charts.js`.
- **Accessibility is part of the design:** visible focus, keyboard use, `prefers-reduced-motion`, `forced-colors` and touch targets of at least 44px for main navigation (section 7).
- **Only one stylesheet for the app:** `frontend/css/app.css`. The landing page adds `frontend/css/landing.css` on top of it and uses the same tokens.

## 2. Tokens
All tokens live in `:root` in `frontend/css/app.css`.

### 2.1 Colour
| Token | Use |
|---|---|
| `--navy-900` #0B1F3A, `--navy-800` #16365F, `--navy-700` #1D4A7A | Brand navy: sidebar, dark sections, toasts |
| `--teal-700` #0B7A6C, `--teal-800`, `--teal-500` #14B8A6, `--teal-300` #5EEAD4, `--teal-100` #E3F4F1 | Brand teal (prefer the `--accent` names below in components) |
| `--accent`, `--accent-hover`, `--accent-soft` | Links, the current menu item, ghost-button hover (primary buttons use Teal Glow) |
| `--on-glow` #06221F, `--on-amber` #3B1A00, `--on-grad` white | Text on Teal Glow, on Amber, and on the dark gradients |
| `--tile-{teal,blue,amber,red,gray,violet,rose,green,navy}-bg` and `-fg` | Icon tiles and avatars (classes `.tile-*`) |
| `--skeleton`, `--skeleton-shine` | Loading placeholders |
| `--bg` | Page background |
| `--surface` | Cards, tables, dialogs, inputs |
| `--surface-alt` | Table header row |
| `--surface-hover` | Hover on menu items and secondary buttons; code and key boxes |
| `--border`, `--border-hover`, `--border-strong` | Card and table lines; hovered cards; inputs and secondary buttons |
| `--text`, `--muted` | Main text; secondary text, hints, labels |
| `--focus` | Focus ring (on light backgrounds) |
| `--white` | Text on navy, teal and red backgrounds; focus ring on dark backgrounds |
| `--on-dark`, `--on-dark-muted`, `--on-dark-subtle` | Text on navy, from strongest to weakest |
| `--on-dark-line`, `--on-dark-hover` | Lines and hover background on navy |
| `--success-*`, `--warn-*`, `--danger-*`, `--info-*`, `--neutral-*` | Status colours: `-bg` background, `-fg` text, `-border` border. `--danger-hover` for the danger button |
| `--chart-1` to `--chart-4` | Chart series, in this order |
| `--hero-scrim` | Navy layer (55%) over Aurora in the landing hero, so white text keeps 5.7:1 even at the light end |
| `--on-dark-border` | Border of outline buttons on dark backgrounds (`.btn-light`) |
| `--placeholder-bg` | Background shown while a picture loads, and behind the property placeholder |

### 2.1a Gradients and contrast (checked 2026-12-13, WCAG ratios)
| Token | Where | Text on it | Lowest ratio where text sits |
|---|---|---|---|
| `--grad-midnight` | Dashboard welcome banners, `.card-highlight` | white only | 5.23 (teal end) |
| `--grad-sidebar` | Sidebar (a subtle Midnight) | `--on-dark-subtle` and stronger | 5.60 (bottom) |
| `--grad-ocean` | Sign-in, registration and MFA panels | white | 5.47 (teal end) |
| `--grad-aurora` | Landing hero and header | white, only on the dark left part (a navy layer covers the light end) | 9.48 (middle); the light end #2DD4BF is 1.9 and never carries text |
| `--grad-night` | Landing footer, dark feature cards | white | 10.36 |
| `--grad-glow`, `--grad-glow-hover` | Primary buttons, active menu item | `--on-glow` | 6.72 (5.20 on hover) |
| `--grad-lagoon` | Decoration only | none | the light end is 2.49 on white, so not for bars |
| `--grad-lagoon-bar` | Charts, progress and occupancy bars | none | 5.3 against white (3:1 needed) |
| `--grad-amber` | "New" badge, notification count | `--on-amber` | 5.62 |
| `--grad-mint` | Light sections, `.card-tint`, empty states | `--text`, `--muted`, `--accent` | 4.60 (`--accent`), 4.72 (`--muted`) |

Other pairs: `--muted` on `--bg` 4.97; `--accent` on white 5.23; `--border-strong` on white 3.69 (form fields); status badges 5.82 to 7.57; tile colours 4.51 to 10.24.

### 2.2 Spacing
| Token | Value | Typical use |
|---|---|---|
| `--space-1` | .25rem | Tiny gaps: label to hint, badge groups |
| `--space-2` | .5rem | Gaps between buttons, inside compact items |
| `--space-3` | .75rem | Gaps between list items, table cell padding |
| `--space-4` | 1rem | Default gap between blocks, card padding on phones |
| `--space-5` | 1.25rem | Card padding |
| `--space-6` | 1.5rem | Page padding, page header bottom margin |
| `--space-8` | 2rem | Between page sections |
| `--space-10` | 2.5rem | Large separation (for example "Notices you sent") |
| `--space-12` | 3rem | Hero and brand panels |
| `--space-14`, `--space-18`, `--space-20` | 3.5, 4.5, 5rem | Landing page sections only |

Values under .25rem (hairlines such as `.15rem`) and fixed component sizes (for example 42px control height) are not spacing and may stay as they are.

### 2.3 Type
Font stacks: `--font-sans` (Plus Jakarta Sans, then system UI fonts) and `--font-mono` (codes, keys, JSON). Glyphs the font lacks, such as ₱, come from the system font.

| Token | Value | Use |
|---|---|---|
| `--text-xs` | .8rem | Badges, table headings, menu group headings, captions |
| `--text-sm` | .875rem | Hints, secondary lines, small buttons |
| `--text-base` | 1rem | Body text |
| `--text-md` | 1.1rem | Section titles, card headings |
| `--text-lg` | 1.25rem | Dialog titles, page titles on phones, big numbers on phones |
| `--text-xl` | 1.6rem | Page titles, dashboard numbers |
| `--text-2xl` | 2rem | Brand panel headline |
| `--text-3xl` | 1.6 to 2.2rem (grows with the screen) | Landing section headings |
| `--text-display` | 2.1 to 3.4rem (grows with the screen) | Landing hero heading |

### 2.4 Shape, elevation and sizes
- Radius: `--radius-sm` (6px, menu rows), `--radius-md` (10px, buttons and inputs), `--radius` (12px, cards and tables), `--radius-lg` (16px, dialogs and the sign-in card), `--radius-xl` (18px, landing cards), `--radius-2xl` (28px, landing hero picture), `--radius-pill` (badges).
- Shadows: `--shadow` (cards), `--shadow-md` (menus), `--shadow-lg` (dialogs), `--shadow-toast`, `--shadow-drawer` (mobile menu); landing only: `--shadow-header`, `--shadow-menu`, `--shadow-raised`, `--shadow-art`.
- Overlays: `--hover-tint` (icon buttons), `--overlay` (dialog backdrop), `--scrim` (behind the mobile menu), `--brand-glow` (the soft teal light on navy brand panels).
- Motion: `--lift` (2px up on hover for clickable cards; off for reduced motion); `--shadow-glow` (primary button).
- Sizes: `--control-h` (44px: every button and input, `.btn-sm` only has smaller text), `--touch-min` (44px icon buttons, menu links and tabs), `--sidebar-w`, `--sidebar-w-collapsed`, `--topbar-h`, `--content-max` (1280px page width).

## 3. Components
Build screens from these helpers in `frontend/js/ui.js`. Their signatures are stable; pages should not re-create them.

| Helper | What it gives you |
|---|---|
| `h(tag, props, ...children)` | Creates DOM elements. Text is always set as text, never as HTML. |
| `pageHeader({ title, description, actions, breadcrumbs, back })` | The page title (h1), description, action buttons, breadcrumbs and the shared Back button |
| `section(title, ...children)` | A titled page section (h2) |
| `dataTable({ caption, columns, rows })` | A table; on phones each row becomes a card with labels |
| `pager({ page, limit, total, onPage })` | Previous and next page controls |
| `statusBadge(status)` | A coloured badge for a record status |
| `alertBox(kind, ...content)` | `info`, `success`, `warn` or `danger` message |
| `emptyState({ title, text, action, image })` | Shown when a list has nothing to show; a small decorative photo unless `image: false` |
| `loading()`, `loading(text)` | Skeleton placeholders for a page; with text, a spinner and the text |
| `errorCard({ kind, title, text, retry, back })` | Whole-page error card; `kind` is `notFound`, `denied` or `failed` |
| `printButton(label, size)` | Opens the browser's print dialog (S1) |
| `avatar(name, role, size)` | Round initials, one colour per role; `size` is `sm` or `lg` |
| `moreMenu(items)` | "More actions" button with a popover menu; `dataTable` uses it automatically when a row has more than two actions |
| `timeline(items)` | A list of dated entries (responses, notes) |
| `openDialog`, `confirmDialog`, `formDialog`, `buildForm` | Dialogs and forms with built-in validation messages |
| `toast(message, kind)`, `announce(text)` | Short messages; screen-reader announcements |
| `rememberList`, `listHref`, `backButton` | Back behaviour for list and detail pages (add new lists to `LIST_PATHS`). The Back button is an arrow icon ("Go back") top-left beside the breadcrumb; its label is the tooltip |
| `textBlock(title, text)`, `historyList(items, options)` | Long text on detail pages; activity history (section 11) |
| `filterBar`, `resultsCount`, `listEmpty`, `isFiltered`, `tabNav` | List pages (section 12) |
| `actionButton`, `runAction`, `passwordSentDialog` | Request buttons and feedback (section 13) |

CSS classes used with them: `.btn` with `.btn-primary`, `.btn-secondary`, `.btn-danger`, `.btn-ghost`, `.btn-sm`; `.icon-btn`; `.card`; `.stat-grid` and `.stat-card` (with `.tone-warn` or `.tone-danger`); `.kv` (key and value list); `.filters` (search and filter bar); `.tabs`; `.btn-row`; `.cell-actions`; `.badge-*`; `.alert-*`.

### 3a. Redesign components (Phase 1, 2026-12-13)
- **Buttons:** primary (Teal Glow, `--on-glow` text), secondary (white and border), ghost (text), danger (red), `.icon-btn` (44px square, always with `aria-label`) and `.icon-btn-bordered`. A running request shows a spinner (`aria-busy`).
- **Stat cards:** `.stat-card` with a `.stat-icon` tile and one `.tile-*` colour: teal (people, totals), blue (active, in progress), amber (warnings, pending), red or gray (locked, denied, overdue).
- **Highlight cards:** `.card-highlight` (Midnight gradient, white text) for important totals; `.card-tint` (Soft Mint) for soft highlights.
- **Alerts:** `.alert` with an icon, `.alert-title` and one link; links take the alert colour.
- **Avatars:** `avatar()`: Administrator navy, Owner violet, Manager teal, Tenant blue, Maintenance amber, Leasing rose, Accountant green.
- **Tables:** header row stays visible while the table scrolls (max 70% of the screen height), row hover, number columns use tabular figures.
- **Badges:** status badges keep the soft status colours; `.badge-new` and the notification count use Amber.
- **Logo:** `assets/images/logo.svg` (favicon) and `icon('logo')` in the brand mark (Teal Glow tile).

Rules:
- One primary button per area. Destructive actions use `.btn-danger` and a confirmation dialog.
- Every table has a caption (`dataTable` shows it to screen readers only) and is a keyboard-scrollable region. Every form field has a label.
- Status is never shown by colour alone: badges and alerts always carry text.

## 4. Layout helpers
Small classes that replace inline styles. Use them for the space between blocks; components keep their own inner spacing.

| Class | Effect |
|---|---|
| `.mt-1` to `.mt-10`, `.mb-1` to `.mb-6` | Margin top or bottom from the spacing scale (`.mt-4` = `--space-4`) |
| `.my-2`, `.my-4` | Margin top and bottom |
| `.w-full` | Full width (for example the sign-in button) |
| `.max-w-form` | Limits a form card to 640px |
| `.focus-heading` | A heading that receives focus from code shows no outline |
| `.kv-single` | A `.kv` list with one pair per row |
| `.badge-group` | Several badges side by side |
| `.issue-list` | A short indented list under a status |
| `.auth-icon` | The shield icon above sign-in and MFA headings |
| `.noscript-note` | The "JavaScript is needed" message in the HTML pages |

The helpers are at the end of `app.css`, so they win over component margins.

## 5. Shell and menu
- The sidebar menu is grouped. Each route's `nav` entry names its group: `nav: { label, icon, group }`.
- Groups, in order: `overview` (Overview), `leasing` (Properties and leasing), `operations` (Operations), `finance` (Finance), `admin` (Administration). They are defined in `NAV_GROUPS` in `frontend/js/app.js`. An unknown group shows under "More".
- Who sees an item is still decided only by the route's `roles` (`canAccess`). A group is shown only when the role has at least one item in it.
- Collapsed sidebar: group headings are hidden visually (they still label the lists for screen readers) and a thin line separates the groups. On phones the menu is a drawer with headings shown.
- The account menu shows the user's avatar (colour by role), name, email and role.
- **Sign out** asks first (`confirmDialog`: "Sign out?", Cancel and Sign out); Cancel returns focus to the account button. An expired session signs out without asking.
- Look (Redesign Phase 3): sidebar on `--grad-sidebar` (a subtle Midnight); the current page uses Teal Glow with `--on-glow` text; white top bar with the notification bell (Amber count) and the account menu.

**Adding a page:** add the route with `roles` and, if it belongs in the menu, `nav: { label, icon, group }`. Use an icon that exists in `icons.js`. If it is a list with detail pages, call `rememberList` and add the path to `LIST_PATHS` in `ui.js`.

## 6. Menu items per role (checked 2026-12-10, unchanged by P3)
| Role | Overview | Properties and leasing | Operations | Finance | Administration |
|---|---|---|---|---|---|
| Administrator | Dashboard, Notices | Properties | | | Users, Property access, Audit log, Settings, Registrations |
| Property Owner | Dashboard, Notices | Properties, Leases | | | |
| Property Manager | Dashboard, Notices | Properties, Available units, Applications, Leases, Tenants | Maintenance, Complaints, Inspections | Billing | |
| Leasing Officer | Dashboard, Notices | Properties, Available units, Applications, Leases, Tenants | Complaints | | |
| Accountant | Dashboard, Notices | Properties, Leases | | Billing, Reports | |
| Maintenance Staff | Dashboard, Notices | | Maintenance, Inspections | | |
| Tenant | Dashboard, Notices | Available units, Applications, Leases | Maintenance, Complaints | Billing | |

## 7. Accessibility checklist for every screen
- Text contrast at least 4.5:1, and 3:1 for borders, focus rings and chart colours. All token pairs in use were checked on 2026-12-10 (39 of 39 pass).
- Visible focus on every interactive element (`:focus-visible` ring; white on navy).
- Everything works with the keyboard: Tab order follows the screen, Escape closes menus and dialogs, focus returns to the button that opened them.
- After navigation, focus moves to the page heading and the page title is announced.
- Motion is off when the user asks for reduced motion. In forced-colours mode, buttons and badges keep a border and the current menu item keeps an outline.
- Layouts must work on phones (the browser checklist uses about 375px). Tables turn into cards under 720px; the sidebar becomes a drawer under 900px.

## 8. Dashboards (P3 Delivery 2)
Every role's dashboard (`frontend/js/pages/dashboard.js`) has the same order:
1. **Welcome banner** (Midnight, `.welcome`): avatar, date, greeting (the page h1), the role's description, and the first three quick links as buttons.
2. **Needs your attention**: one tinted alert row per item (red, amber or blue background, icon, link), most urgent first (`danger`, then `warn`, then `info`). An item appears only when its count is above zero. When nothing needs attention, a green "Nothing needs your attention right now" message is shown. Each row has a coloured edge and icon, and the tone is also said in words for screen readers ("Urgent", "To do", "For your information").
3. **The role's sections**: number cards with a coloured icon tile (`icon`, `tile`; a warning or danger tone turns the tile amber or red; `highlight` puts one key total on the Midnight gradient), Lagoon charts (the collected bars; occupancy as a donut for the Property Manager and Property Owner, `donutChart({ label, segments, center, centerLabel })`, with the occupancy rate in the middle and a legend with counts and percentages; the Leasing Officer keeps the stacked bar), and tables. Numbers count up once (visual only; screen readers get the final value; off for reduced motion). The Administrator sees one card per role with its avatar colour.
4. **Quick links**: the rest of the role's most used pages as tiles.

Rules:
- Dashboards use **only** the data `/api/dashboard` already sends to the role. Do not add requests or show anything the role cannot already see.
- Links (attention rows, number cards, quick links) are shown only when the role may open the page: `mayOpen(href, user)` checks the path part with `canAccess`, the same rule as the menu. Otherwise the row or card is plain text.
- Attention links open the list already filtered (for example `/leases?status=Pending+Approval`). Use only filters the list page supports.
- Staff roles without any property (manager, leasing officer, owner) see only the "no properties" message.
- To change what a role sees, edit `ATTENTION` and `QUICK` in `dashboard.js`.

## 9. Sign-in, registration and landing pages (P3 Delivery 3)
- **Sign-in (`app.html`) and registration (`register.html`)** share one layout, `authLayout()` in `frontend/js/authLayout.js`:
  - left: the Deep Ocean brand panel (brand, headline, short lead, key points or numbered steps, a framed photo, and a footer line);
  - right: `<main>` with the page's card (`.auth-card`; `.auth-card.wide` for the MFA setup and registration forms).
  - Under 900px the brand panel becomes a short bar above the form (points, photo and footer hidden). Under 600px the form sits directly on the page, without the card frame.
  - The layout is presentation only. The sign-in, MFA, recovery-code and registration steps stay in `pages/login.js` and `register.js`.
- **Landing page (`index.html` + `css/landing.css`)**: static HTML that uses the same tokens. Landing-only classes start with `l-`. Its text is the public description of the system; change it only on purpose.
- Panel text is white or `--on-dark` (lowest 4.64:1 at the teal corner; the text sits on the navy part). `authLayout({ photo: 'signin' | 'register' })` adds the photo as a decorative framed picture (`.auth-photo`), not behind text.
- **Sign-in:** a Show / Hide button in the password box (`passwordToggle(input)` in `ui.js`; it only changes the input type).
- **Registration:** fields are grouped into sections (`.form-group`); the reference number is shown large in `.ref-card` with a copy button.
- **MFA screens (CSS only, `mfaUi.js` unchanged):** the code field is one field styled as large spaced digits (`.code-input`), numbered setup steps, the QR code in a card, recovery codes as numbered tiles, a Teal Glow shield (`.auth-icon`).
- **Change password (Account):** a five-segment meter and the five rules ticking off while typing (`.pw-meter`); it reads the same rules as `backend/validators/password.js`, and the server still decides.
- **Landing:** header see-through over the Aurora hero and solid white once scrolled (`.is-scrolled`); hero buttons `.btn-light` and `.btn-text-light`; features on Soft Mint with rotating tile colours; How it works and the footer on Night Sky; a Roles section with the seven roles (icon colours match the avatars); a Midnight call-to-action band (`.l-cta`). The two-factor card (`.l-float`) sits under the hero photo, not over it (owner chose this on 2026-12-13).

## 9a. Images (Final T6)
- Photos live in `frontend/assets/images/` (WebP, under 200 KB each). Every source and licence is in `docs/IMAGE_CREDITS.md`; add a row there for any new photo. Never hotlink: the security policy only allows images from the site itself.
- Every `<img>` has `width`, `height` and `alt`. Decorative images (empty states, property placeholder, thumbnails) use `alt=""`; content photos describe what they show. Photos below the fold use `loading="lazy"`.
- Text never sits directly on a photo.
- Landing: hero photo and the "In practice" section (`.l-photo-card`).
- Properties: until property photos exist, the list shows a thumbnail and the detail page a picture of `property-placeholder.svg` with the caption "No photo yet" (`.prop-thumb`, `.prop-overview`, `.prop-figure`).

## 10. Not part of the design system
- Dark mode (decided: not in P3).
- Automatic browser testing (decided: left out in Phase 4).

## 11a. Property photos (S8)
- **Property page:** "Photos" section after the summary card. Thumbnails (`.photo-grid`) open a large view in a dialog (`.photo-view`) with Previous, Next, the arrow keys and "Photo 3 of 7". The cover shows a "Cover" badge; the summary card shows the cover instead of the placeholder.
- **Managing:** only the assigned Property Manager (not on archived properties) sees "Add photo" and each photo's "⋯" menu: Set as cover, Move earlier, Move later, Edit caption, Remove (confirm, danger). Up to 10 photos; JPEG, PNG or WebP up to 5 MB.
- **Property cards** show the cover photo (`cover_photo_id` from the list API) or the placeholder.
- **Alt text:** the caption, or "Photo N of <property>". Card images are decorative (`alt=""`) because the card names the property.

## 11. Detail pages (Phase 4)
Every detail page uses the same order. Each module still shows only the fields that matter for it.
1. **Header:** `pageHeader({ title, back, breadcrumbs, status, actions })`. The status badge sits beside the title (screen readers hear "Status: ..."). Actions are the buttons the role may use now.
2. **Main facts:** a `.kv` list in a summary card (`card card-summary`: Lagoon bar on top, each fact with a light teal line on its left).
3. **Long text:** `textBlock(title, text)` for descriptions, findings, notes and reasons. It returns nothing when the text is empty and keeps line breaks.
4. **Related records** (contracts, units, responses, work notes), each in its own section with `.mt-8` between sections.
5. **Activity history** last: `historyList(items, { emptyText, tenantView, labels, formatValue })`.

Rules:
- `historyList` with `tenantView: true` shows only who acted (as the server labels it for tenants), what happened and the date. Never show tenants internal reasons, old and new values, or staff and administrative details.
- Long names and text must wrap on phones (the CSS already does this for headers, `.kv`, timelines, text blocks and notices).
- Look (Redesign Phase 4): section titles have a small Teal Glow bar; responses, work notes and history show as a timeline (teal line and dots); each building on a property is its own card.

## 12. List pages (Phase 4)
Order: header, tabs if any (`tabNav`), filter bar, results line, table, pager.
- `filterBar({ label, path, query, fields, keep, stayOnApply })`: field kinds `search`, `select`, `check` and `date`. The button says "Search" when the bar has only a search box, otherwise "Apply". "Reset" keeps the values in `keep` (for example the current tab). `stayOnApply: true` keeps the screen at the filter after Apply or Reset instead of jumping to the top; use it when the list sits low on the page.
- `resultsCount({ total, page, limit, filtered, noun })`: "12 leases", "3 matching leases" or "Showing 51-100 of 120 leases".
- `listEmpty({ filtered, total, path, query, keep, noun, title, text, action, stayLabel })` picks the message:
  - page number above 1: "Nothing on this page" with a link to the first page (the server returns total 0 past the last page);
  - filters in use: "No ... match these filters" with "Reset filters";
  - otherwise the page's own "nothing yet" title and text, written for the role (for example tenant versus staff).
- Only offer filters the API already supports. Missing filters are listed in `FUTURE_REQUIREMENTS.md` (FR-5).
- On phones each filter field is full width and Apply and Reset share one row.
- Look (Redesign Phase 4): the filter bar is a white card with Apply and Reset on the right; the pager is a white bar; tabs get a Lagoon underline that grows in (S4, off for reduced motion); notices lift on hover.
- **Properties** show as cards instead of a table (`.prop-grid`, `.prop-card`): placeholder photo, type and status badges, name (the whole card opens the property), address, buildings, units and occupancy with a Lagoon bar (`.meter`, decorative; the text gives the value). Only fields the list API already returns.

- **Table spacing (S6):** Account > Display offers Comfortable (default) or Compact. `setDensity()` saves it in this browser (`localStorage` key `haven.density`) and sets `data-density` on `<html>`; Compact reduces cell padding on screens wider than 720px only (phones keep the card layout).

## 12b. Date and month fields: Haven calendar
- `buildForm` (`type: 'date'` or `'month'`) and `filterBar` (`kind: 'date'`) wrap the field with `datePicker(input)`: the field still accepts typing; the browser's own calendar icon is hidden (Chrome, Edge, Safari; Firefox keeps its small icon) and a 44px calendar button opens the Haven calendar (popover).
- Calendar: the field's name on top; previous and next buttons, month and year lists; a 7-column grid (Sunday first); today has a teal ring; the chosen day uses Teal Glow with `--on-glow` text; days outside the field's `min` and `max` are struck through and cannot be chosen; Today and Clear at the bottom. Month fields show a 12-month grid.
- Keyboard: arrows move by day and week (month fields: by month and row), Page Up and Page Down by month (with Shift, by year), Home and End to the week's ends, Enter picks, Esc closes and returns focus to the button. Screen readers hear the full date ("Monday, 15 March 2027, today").
- The value format (`YYYY-MM-DD`, `YYYY-MM`), `min`/`max` and every check are unchanged; picking a date fires `input` and `change` like typing. Phones: the calendar is full width.

## 12a. Print (Redesign Phase 4, S1)
- `printButton(label, size)` opens the browser's print dialog. Used for: the lease summary (lease detail page), the bill and payment lists (Billing, "Print list") and the payment receipt (Payment details dialog, "Print receipt").
- `@media print` hides the sidebar, top bar, filters, tabs, pager, page and row actions, and adds a "Haven Property Management" line on top. An open dialog prints on its own (the receipt).

## 13. Feedback (Phase 4)
- **Buttons that send a request** use `actionButton({ label, icon, kind, onClick })` or `runAction(fn, success, after)`: the button is marked busy (`aria-busy`, `aria-disabled`), a second click is ignored until the request ends, success shows a toast, failure shows an error toast.
- **Forms** (`buildForm`, `formDialog`) check before sending: required fields, minimum length (`minlength`, for example titles of at least 3 characters, the same as the server) and number ranges ("must be between 1 and 20", "must be a number"). The server still checks everything.
- **Destructive actions** (archive, void, deactivate, cancel, withdraw) always ask first: `confirmDialog`, or a `formDialog` with `danger: true` when a reason must be entered, with a danger button that names the action (for example "Deactivate account").
- **Dismiss button:** "Cancel", except when the action itself starts with "Cancel" (for example "Cancel inspection"); then it says "Go back", so two buttons never say "Cancel".
- **Loading and errors:** `loading()` (skeletons) while a page loads. A page that cannot be shown gets `errorCard`: icon tile, title (the page h1), message, then "Try again" (failed loads only), "Back to <list>" when the role may open the list, and "Go to dashboard". Not found uses a blue search icon, access denied an amber lock, a failed load a red alert.
- **Temporary passwords** are never shown. After Create user, Reset password and Approve registration, `passwordSentDialog` says "A temporary password was sent to <email>."
- **Dialogs on phones:** smaller padding, the title wraps, and every button is full width, stacked with the main (last) button on top.
- Look (Redesign Phase 5):
  - **Dialogs:** blurred dark backdrop, short open animation, footer that stays visible while a long dialog scrolls. Destructive confirms (`confirmDialog({ danger: true })` and `formDialog({ danger: true })`) show a red warning icon beside the message.
  - **Toasts:** top-right under the top bar (bottom on phones), white card with a coloured left edge and icon tile: `success`, `error`, `warn`, `info`. Errors stay 9 seconds, others 5; each has a close button.
  - **Form errors:** red 2px border on the field, the message under it with an alert icon, and the summary at the top of the form.
  - **Empty states:** Soft Mint background (`--grad-mint`; muted text 4.72:1) with a dashed teal border.
  - All animations turn off for reduced motion.
