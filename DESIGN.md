# QueryTutor Design System (`DESIGN.md`)

Extracted from the Stitch project **`QueryTutor`** (`projects/10612695110702899108`) across its Light (`Warm Editorial Scholar`), Dark (`Warm Editorial Charcoal Dark`), Home, Learn & Documentation, Practice Arena, and Settings screens, reconciled with project UI consistency and topographic-map rules.

---

## 1. Visual Direction & Editorial Posture

- **Aesthetic**: Warm, focused, archival reading room paired with a split-pane conversational tutor and SQL workbench.
- **Layout grammar (Claude/ChatGPT-style minimal chat + IDE split)**:
  - Fixed collapsible left sidebar (`288px` / `w-72` on desktop, slide-over drawer on mobile) housing Brand + SQLite version pill, `+ New Session` button, **Curriculum** list, **Workspace** links (`Practice Arena`, `Review & Repetition`, `Progress & Stats`), and bottom settings footer.
  - Sticky top header (`56px` / `h-14`) with sidebar toggle, breadcrumb trail, search/command trigger, active `SQLite` status pill, and theme toggle.
  - Main canvas: centered `768px` (`max-w-3xl`) column for Home & Chat; `12-column` (`7/5` split) for Learn + Documentation Source Drawer; full-height split pane (`42% / 58%`) for Practice Arena.
- **Adaptations from Stitch prototypes**:
  - Placeholder user identity (`Alex Morgan`), fake percentages (`65%`, `100%`), fake counts (`4,120 Registered Users`, `3 due`), and ambient CSS blur orbs (`blur-3xl`) are replaced with real local state, clean sentence-case copy, and the `<TopoMap />` motif.
  - Zero emojis anywhere; all icons use `lucide-react` SVG icons consistently.

---

## 2. Color Tokens (CSS Variables)

All colors are defined as CSS variables on `:root` (Light) and `.dark` (Dark). Components consume semantic tokens only—never raw hex literals.

### Light Theme (`Warm Editorial Scholar`)
| Token | Hex | Role |
| :--- | :--- | :--- |
| `--color-bg` | `#faf9fd` | Primary viewport canvas |
| `--color-surface-low` | `#f4f3f7` | Sidebar, tutor response cards, inset quote blocks |
| `--color-surface` | `#efedf1` | Secondary containers, subtle chips, code inline bg |
| `--color-surface-high` | `#e9e7eb` | Hover surfaces, active sidebar pill, secondary buttons |
| `--color-surface-highest` | `#e3e2e6` | Strong hover / progress track |
| `--color-surface-card` | `#ffffff` | Composer card, user bubbles, citation cards, modals |
| `--color-text` | `#1a1b1e` | Primary ink text |
| `--color-text-muted` | `#57423b` | Secondary body / metadata text |
| `--color-text-subtle` | `#8a726a` | Muted labels, timestamps, placeholders |
| `--color-border` | `#dec0b7` | Single hairline border token (`1px solid`) |
| `--color-accent` | `#9f3c16` | Primary terracotta action & focus accent |
| `--color-accent-hover` | `#bf542c` | Primary hover / container accent |
| `--color-accent-text` | `#ffffff` | Text on primary accent |
| `--color-accent-tint` | `#ffdbcf` | Soft terracotta chip / citation pill bg |
| `--color-accent-tint-text` | `#390c00` | Text inside soft terracotta tint |
| `--color-success` | `#9f3c16` | Terracotta orange valid/active indicator |
| `--color-success-tint` | `#ffdbcf` | Soft orange pill background |
| `--color-success-tint-text` | `#390c00` | Text inside soft orange pill |
| `--color-error` | `#ba1a1a` | Error / syntax diagnostic ink |
| `--color-error-tint` | `#ffdad6` | Error banner background |
| `--color-error-tint-text` | `#93000a` | Text inside error banner |
| `--color-topo-paper` | `#f5f0e6` | Warm beige paper background for `<TopoMap />` |
| `--color-topo-ink` | `#2b2520` | Near-black hand-inked contour lines |

### Dark Theme (`Warm Editorial Charcoal Dark`)
| Token | Hex | Role |
| :--- | :--- | :--- |
| `--color-bg` | `#121315` | Deep warm charcoal canvas |
| `--color-surface-low` | `#1b1c1e` | Sidebar, composer card, raised cards |
| `--color-surface` | `#1f2022` | Standard containers |
| `--color-surface-high` | `#292a2c` | Active sidebar item, hover surfaces, secondary buttons |
| `--color-surface-highest` | `#343537` | Strong hover / progress track |
| `--color-surface-card` | `#0d0e10` | Inset code panels, user/source cards |
| `--color-text` | `#e3e2e4` | Primary off-white ink text |
| `--color-text-muted` | `#dec0b6` | Secondary warm slate text |
| `--color-text-subtle` | `#a68b82` | Muted labels, timestamps, placeholders |
| `--color-border` | `#2e3138` | Single structural hairline border token (`1px solid`) |
| `--color-accent` | `#e56e3e` | Terracotta primary action fill |
| `--color-accent-hover` | `#ffb59a` | Warm terracotta highlight / hover |
| `--color-accent-text` | `#1a0800` | High-contrast ink on terracotta accent |
| `--color-accent-tint` | `#753313` | Soft terracotta chip / active indicator bg |
| `--color-accent-tint-text` | `#ffdbcd` | Text inside soft terracotta tint |
| `--color-success` | `#e56e3e` | Warm orange valid/active indicator |
| `--color-success-tint` | `#753313` | Dark orange pill background |
| `--color-success-tint-text` | `#ffdbcd` | Text inside dark orange pill |
| `--color-error` | `#ffb4ab` | Soft coral diagnostic ink |
| `--color-error-tint` | `#93000a` | Dark error banner background |
| `--color-error-tint-text` | `#ffdad6` | Text inside dark error banner |
| `--color-topo-paper` | `#18191c` | Charcoal paper surface for `<TopoMap />` |
| `--color-topo-ink` | `#a68b82` | Muted warm contour ink in dark mode |

---

## 3. Typography (2 Font Families)

To satisfy both the Stitch editorial pairing and the 2-font-family limit, both themes use:
1. **`Plus Jakarta Sans`** — UI, headings, navigation, and long-form tutor prose.
2. **`JetBrains Mono`** — SQL code, inline identifiers, citation chips (`[1]`), keyboard hints, and monospace metadata labels.

| Token | Family | Size | Line Height | Weight | Tracking |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `headline-xl` | Plus Jakarta Sans | `36px` (`2.25rem`) | `44px` | `600` | `-0.02em` |
| `headline-lg` | Plus Jakarta Sans | `24px` (`1.5rem`) | `32px` | `600` | `-0.015em` |
| `headline-md` | Plus Jakarta Sans | `20px` (`1.25rem`) | `28px` | `600` | `-0.005em` |
| `headline-sm` | Plus Jakarta Sans | `16px` (`1rem`) | `24px` | `600` | `-0.005em` |
| `body-lg` | Plus Jakarta Sans | `18px` (`1.125rem`) | `28px` | `400` | `0em` |
| `body-md` | Plus Jakarta Sans | `15px` (`0.9375rem`) | `24px` | `400` | `0em` |
| `body-sm` | Plus Jakarta Sans | `14px` (`0.875rem`) | `20px` | `400` | `0.005em` |
| `label-md` | Plus Jakarta Sans | `14px` (`0.875rem`) | `20px` | `500` | `0.01em` |
| `label-sm` | JetBrains Mono | `12px` (`0.75rem`) | `16px` | `500` | `0.03em` |
| `code-md` | JetBrains Mono | `13px` (`0.8125rem`) | `22px` | `400` | `0em` |

---

## 4. Spacing, Radii & Elevation

- **4px Spacing Scale**: `4px` (`1`), `8px` (`2`), `12px` (`3`), `16px` (`4`), `24px` (`6`), `32px` (`8`), `48px` (`12`), `64px` (`16`). All component padding, gaps, and margins use this scale exclusively.
- **Border Radii**:
  - `sm`: `4px` (`0.25rem`) — inline code badges, kbd tags
  - `md`: `8px` (`0.5rem`) — buttons, inputs, sidebar items
  - `lg`: `12px` (`0.75rem`) — cards, composer box, drawers, modals
  - `full`: `9999px` — citation chips, status indicators
- **Elevation (2 shadow levels + 1px hairline border)**:
  - `--shadow-sm`: `0 1px 4px rgba(26, 27, 30, 0.05)` (light) / `0 1px 4px rgba(0, 0, 0, 0.3)` (dark)
  - `--shadow-md`: `0 8px 24px -4px rgba(26, 27, 30, 0.08)` (light) / `0 12px 32px -4px rgba(0, 0, 0, 0.45)` (dark)

---

## 5. Component Specifications

- **Shared Primitives**: `Button` (`primary`, `secondary`, `ghost`, sizes `sm`/`md`, min `40px` touch height on mobile), `Input` / `Textarea`, `Card`, `Chip` (for status & numbered `[1]` citation triggers), `Panel`, `Tooltip`, `Toast`, `SourceDrawer`, and `TopoMap`.
- **Interactive States (both themes)**:
  - `hover`: subtle surface shift (`--color-surface-high` or `--color-accent-hover`).
  - `focus-visible`: `2px` outline in `--color-accent` with `2px` offset.
  - `active`: slight darken / `0.98` scale press.
  - `disabled`: `50%` opacity, `cursor-not-allowed`.
  - `loading`: `<TopoMap variant="loading" animated />` paired with concise status text on a solid backing panel.
  - `empty` & `error`: bordered card with clear plain-language copy and action button.
- **Chat Layout**:
  - Scrollable message stream (`max-w-3xl` centered) with user bubbles right-aligned on `--color-surface-card` (`1px` border) and assistant responses on `--color-surface-low` (`1px` border, `24px` padding).
  - Fixed bottom composer bar (`--color-surface-card`, `12px` radius, `1px` border, `Enter` to submit, `Shift+Enter` for newline).
  - Inline `[1]`, `[2]` citation chips open a slide-over/side **Source Drawer** showing the document excerpt, full heading path, and direct `sqlite.org` source link.
- **Topographic Map Motif (`<TopoMap />`)**:
  - 2D seeded value/simplex noise field + marching squares contour extraction rendered as SVG `<path>` loops.
  - Every 4th contour line uses thicker stroke (`1.5px` vs `0.75px`).
  - Optional accent "you are here" marker (terracotta dot with thin outer ring).
  - Used in: Home hero panel (text sits on an opaque/high-contrast surface panel), thinking/loading block, sidebar logo mark, and future topic thumbnails / progress map.
  - Never placed behind chat messages, code blocks, SQL editor, results table, or source drawer text.
