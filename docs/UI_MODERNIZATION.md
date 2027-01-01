# VozInsight 2.0 — design system and migration record

The UI/UX modernization of the existing application. **Not** a new app and **not**
a backend rewrite: every route, feature and API contract is unchanged, and the work
is confined to presentation plus the shared primitives that presentation needs.

Two things are recorded here that the diff cannot show: **why the tokens are shaped
the way they are**, and **how 536 hardcoded colours were moved onto them** without
guessing.

---

## 1. The structural finding that shaped everything

The obvious first move — edit `:root` and let the cascade do the work — does almost
nothing. A census of `client/src/styles.css` at the baseline commit (`bf820c4`)
found:

| What | Count |
|---|---|
| Hex literals | **599** |
| Distinct hex values | **270** |
| `rgba()` / `rgb()` literals | 91 |
| `var()` references | 256 |
| Tokens defined in `:root` | 31 |

Three palettes coexisted in one file — a navy family, a warm charcoal family, and
roughly twenty near-duplicate greys differing by 1–3 per channel — and the great
majority bypassed the token layer entirely. Changing `--bg-main` would have moved a
handful of rules and left the rest of the UI exactly as it was.

So the work was: **build a token layer that covers every role, then migrate the
literals onto it.** Not edit the variables and hope.

---

## 2. Final design system

### Surfaces — five steps, not two

| Token | Value | Role |
|---|---|---|
| `--surface-0` | `#090B10` | App background — **obsidian** |
| `--surface-1` | `#131720` | Cards, panels, table rows — **graphite** |
| `--surface-2` | `#1B2030` | Hover, inset wells, secondary panels |
| `--surface-3` | `#232838` | Active / pressed |
| `--surface-4` | `#2C3243` | Highest inset, disabled fills |

The old system had a background, a card and an elevated surface. Five are needed
because the app genuinely has five depths: the page, a panel, a row inside that
panel, a row being hovered, and a control inside that row.

### Text — four steps plus inverse

`--text-primary #F4F5F7` (**platinum**), `--text-secondary #A7ADBC`,
`--text-tertiary #7E8698`, `--text-disabled #565D6E`, `--text-inverse #090B10`.

`--text-tertiary` is a measured adjustment, not a taste call: at `#767E90` it was
**4.40:1** on graphite, and it is the most-used small text in the app — every
micro-caption, KPI label and table footnote at 11.5px, all of which need 4.5:1.
Lifting it to `#7E8698` reaches 4.91:1 at the same hue.

**`--text-disabled` is not a "dimmer grey".** It is for disabled controls only. An
early pass auto-mapped every low-contrast grey onto it, which made live text look
inert — so that mapping was rejected and the classifier now distinguishes the two.

### Borders — translucency, not colour

`--border-subtle rgba(255,255,255,.06)`, `--border-default rgba(255,255,255,.10)`,
`--border-strong rgba(255,255,255,.16)`.

White at low alpha rather than a fixed grey, so a border reads correctly on any of
the five surfaces instead of only the one it was sampled from.

### Accents — three roles, and the naming matters

| Family | Token | Role |
|---|---|---|
| Violet | `--accent-primary #8B5CF6` | Product: primary actions, focus, active navigation |
| Gold | `--accent-brand #D4AF37` | Brand: VozLook Studios moments |
| Cyan | `--accent-analytics #22D3EE` | Analytical: figures, chart series, distributions |

Each has `-hover`, `-subtle` (12% tint for backgrounds) and `-border` (38%, for
outlined accents).

**This split fixed a real misnomer.** The previous token `--accent-gold` held cyan
(`#19c8ee`), so every site reading "gold" was actually rendering analytics cyan.
The roles are now separated and the legacy alias resolves to gold — which means the
sites that used to read cyan through it **did change colour**, and that was
intentional.

### Semantic, overlays, elevation, radii

- `--success #34D399`, `--warning #FBBF24`, `--error #F87171`, each with `-subtle` and `-border`.
- `--scrim rgba(0,0,0,.6)` for the drawer backdrop; `--overlay-backdrop rgba(11,13,18,.72)` for dialogs.
- `--focus-ring rgba(139,92,246,.35)`.
- `--shadow-sm/-md/-lg`; `--radius-sm 6px`, `-md 8px`, `-lg 12px`, `-xl 16px`.

### Typography

Inter is declared in `font-family`, with a modern sans-serif stack. **Outstanding:
the face is not loaded** — there is no `@font-face`, so the declaration falls
through to the system stack. Either load it or drop the name.

Tabular figures are applied to every displayed number so analytical values align in
columns: KPI values, health scores, report statistics, table cells, sheet cells and
formula bars. Micro-labels use `--text-tertiary` at 11.5px/700 with letter-spacing,
which is what makes a dense analytics UI legible without enlarging anything.

---

## 3. How the migration was done, and what went wrong

`client/scripts/migrate-colors.mjs` converts sRGB to CIELAB and picks the nearest
token in a perceptual space rather than by RGB distance. It is idempotent, supports
`--dry`, and skips the `@media print` block.

**536 literals were migrated** in two passes (431 + 105), nine more alpha-hex
values by hand, and a further **70 `rgb()`/`rgba()` declarations** afterwards. The
script was worth writing: it is reproducible, reviewable, and the two mistakes it
made were both in the *classifier*, not the matching — exactly the kind of error a
human reviewer catches once and a script can be told about.

**The hex-only migration was not sufficient, and claiming otherwise was a mistake.**
A block-aware audit — one that excludes `:root` and the print theme rather than
counting them as violations — found 69 raw `rgb()`/`rgba()` declarations across 49
lines that the hex census had never seen. Most were the **old palette**: the VozGrid
ribbon, sheet dialogs and number-format editor were still using violet `122,76,255`,
cyan `25,200,238`, navy `15,23,42` and deep navy `2,6,16`. Those surfaces would have
kept rendering pre-2.0 colours regardless of the token layer — the same defect as the
undefined-token fallbacks, but harder to spot because the values are spelled out
rather than inherited. The lesson is that a colour audit has to count every colour
notation, not just hex, and has to know which blocks are allowed to hold literals.

### Mistake 1 — classifying by value instead of by property

The same hex means different things in different positions. `#51483a` as a
`border-color` is a warm divider; as a `background` it is a panel. Value-only
classification promoted it to a bright gold accent border. `#2f4a6b` had the same
problem with violet.

**Fix:** an accent gate. A value may only become an accent *border* if it is
genuinely saturated — `s >= 0.60`, or `s >= 0.35 && L >= 0.12`. Otherwise it maps
to a neutral border token.

### Mistake 2 — treating `--text-disabled` as a dimmer grey

Covered above. Live text must never inherit the disabled treatment.

### The failure mode that is easy to miss entirely

`var(--undefined-token)` with **no fallback** is not a parse error. It is invalid at
computed-value time, and the element **silently inherits its colour from its
parent**. Nothing throws, nothing logs, and the UI looks merely "a bit off".

Two tokens were in exactly this state at the baseline: `--accent-purple` (used by
the formula badge) and `--text-muted` (used in **12 places**). Both were repaired
after the migration surfaced them. A defined-vs-used token audit is now part of the
workflow, and it should be run after any token rename.

Note the asymmetry: tokens used as `var(--x, fallback)` are fine — the fallback
applies cleanly. Only the no-fallback form fails silently.

### Undefined tokens with stale fallbacks

Separately, 25 sites referenced tokens that are **never defined**, relying on the
fallback. Several of those fallbacks were old-palette hex, so they kept rendering
the pre-2.0 colour no matter what the token layer said. Resolved innermost-first,
then five sites were hand-mapped to tokens. The post-audit check is that **no
undefined token references remain**.

### The print theme is untouched

The `@media print` block is an intentional light theme. Migrating it would have
made printed reports unreadable, so the script skips that range explicitly.

---

## 4. Components

`client/src/components/ui/`:

| Component | Notes |
|---|---|
| `Button` | `forwardRef`; primary/secondary/ghost/danger; `type` **defaults to `"button"`** so a Cancel inside a form cannot submit it |
| `Badge` | Six tones matching the accent and semantic families |
| `Skeleton`, `SkeletonText` | Shared `skeleton-shimmer` keyframe |
| `Spinner` | `role="status"` plus an `.sr-only` label |
| `EmptyState` | Renders real `h3`/`p` so existing `.empty-state` rules apply |
| `InlineError` | `role="alert"`; shows retry only when a handler is supplied |
| `FormField` | `<label htmlFor>` + `aria-describedby` pointing at a real hint; `useId`; `children` render prop for selects/textareas |

**On `FormField`.** The auth pages previously wrapped each input in a `<label>` and
relied on implicit association. That works, but it gives nowhere to hang a hint or
an error, so the label text and the password rules were visually adjacent without
being programmatically related — a screen reader announced "Email address, edit
text" and nothing about the constraints. Association is now explicit, so the rules
are announced with the field.

It is a presentational wrapper and deliberately does not manage state or
validation: `maxLength`, `minLength`, `pattern`, `title`, `required`,
`autoComplete`, `type`, `value` and `onChange` are all passed through untouched, so
the registration contract is unchanged.

Two defects were fixed while building `Button`, and both are worth stating because
they were invisible in a static reading:

- **`.primary-button` looked disabled.** It used `--surface-0` with
  `cursor: not-allowed`, while being the class on Save, New sheet, Apply, Print and
  Edit Profile.
- **`.danger-button` was identical to `.secondary-button`**, so all nine delete
  actions looked neutral.

Both fixed at the shared class: **108 legacy call sites** pick the correction up
without any JSX change.

---

## 5. Layout decisions worth recording

### Auth (`AuthLayout.jsx`)

Two-panel grid `minmax(0, 1.05fr) minmax(0, 0.95fr)` capped at 1060px. Below 900px
it becomes a single column at `min(100%, 440px)` and **`.auth-visual` is removed,
not scaled down** — a phone is short, and the email field has to be above the fold.
The identity panel's headline is a `<p>`: Login and Register each own their own
`h1`, and two `h1`s in one document is an accessibility defect, not a style choice.
The motif is `aria-hidden` with no text, axis values or series names.

### Application shell (`DashboardLayout.jsx`)

Sidebar 248px, 208px at ≤900px, drawer below 640px, 72px collapsed. The active nav
item carries a violet **edge bar in addition to** its tint, so state survives
greyscale and low colour discrimination. Below 640px `.sidebar-bottom` is **no
longer hidden** — the drawer is a full-height scrollable panel, and hiding it
removed the only in-drawer link to `/about`.

### Dashboard and DataCore

Cyan for analytical figures, gold reserved for brand moments; the health score keeps
gold because it is the page hero. Radii unified. Every hardcoded gradient tokenised.
Both skeleton implementations share one keyframe.

---

## 6. Verification and its limits

| Check | Baseline | After stage 3 |
|---|---|---|
| Client unit tests | 444 / 27 files | **481 / 29 files** |
| Browser E2E (Chromium) | 61 / 9 files | **61 / 9 files** |
| `vite build` | exit 0 | exit 0 |
| Server tests (real MongoDB) | pass | pass |
| Responsive matrix | — | 18 viewports × 9 routes, portrait + landscape, in CI |

**There is no browser and no outbound HTTPS in the development environment used for
this work.** Every screenshot, viewport measurement and console check therefore comes
from the CI run, not from anything observed directly. `mongodb-memory-server` cannot
run locally either. This limitation is stated rather than papered over: no rendered
page was reviewed by eye during development.

---

## 7. Accessibility, measured rather than asserted

`scripts/audit-design-system.mjs` computes WCAG 2.1 contrast from the real token
values, against the threshold the type actually requires. These are the current
numbers, not intentions:

| Pair | Ratio | Needs | Verdict |
|---|---|---|---|
| platinum on obsidian | 18.04:1 | 4.5 | AA |
| platinum on graphite | 16.44:1 | 4.5 | AA |
| secondary on graphite | 7.98:1 | 4.5 | AA |
| tertiary on graphite | 4.91:1 | 4.5 | AA |
| violet as text | 5.37:1 | 4.5 | AA |
| cyan as text | 9.92:1 | 4.5 | AA |
| gold as text | 8.53:1 | 4.5 | AA |
| success / warning / error | 9.33 / 10.74 / 6.48 | 4.5 | AA |
| white on the button fill | 5.06:1 | 4.5 | AA |
| white on the button fill, hover | 5.74:1 | 4.5 | AA |
| white on the button fill, active | 6.34:1 | 4.5 | AA |
| button border vs surface | 3.55:1 | 3.0 | AA non-text |

Two of these needed a real decision:

**White on the signature violet is 4.23:1**, and a 14px/600 button label is normal
text, not "large". Rather than change the specified brand colour, the filled button
gets its own ladder at the same 258-degree hue — `#7C4DEE` / `#7345E0` / `#6D3ED6`
— so it passes at rest, hover and press while `#8B5CF6` remains the accent for
borders, tints, focus rings and active navigation, where it is a non-text colour
needing only 3:1. **The hover state was the worst offender at 3.34:1** — worse than
resting, and hover is where a user lingers.

**No glassmorphism.** There is no `backdrop-filter` anywhere. The three
`filter: blur()` calls are decorative halos on the About page.

## 8. The audit exists because two silent defects shipped

Both of these passed every test, because jsdom has no layout engine and does not
resolve custom properties against a real cascade:

1. **Undefined `var()`.** Not a parse error — invalid at computed-value time, so
   the element inherits its parent's colour and the UI merely looks "a bit off".
   Two tokens were in this state, one used in twelve places.
2. **Circular `var()`.** `--border-subtle: var(--border-subtle)`, introduced by a
   migration script that ran `replace()` across the whole file and so rewrote the
   token's own definition. A self-referential custom property is invalid, so all
   **82** `border: 1px solid var(--border-subtle)` declarations dropped out. Most
   borders in the application were simply absent.

The script is proven to fail: reintroducing the circular token exits 1 and names
it; an undefined token is named with its use count. It runs in CI before the unit
tests.

## 9. Spacing

A census found **51 distinct pixel values across 920 padding/margin/gap
declarations** — the kind of inconsistency that makes an interface look assembled
rather than designed. `--space-1` … `--space-12` are defined from what was actually
in use, not invented.

They are deliberately **not** mass-applied. Rewriting all 920 at once would shift
every pixel-tuned responsive rule, including the 320px overflow fixes, and a diff
that size hides a regression. Migration is opportunistic.

## 10. Remaining work

- **Load Inter or drop the name.** It is declared in `font-family` but there is no
  `@font-face`, no font file and no dependency, so the system stack is what
  renders. Shipping the face means adding a file and its licence.
- **Stage 7**: the final regression pass and the full §18 report, including
  before/after screenshots — which cannot be captured in this environment.
- **Components still to build**: cards, dialogs, tabs, tables, tooltips, toasts.
  `FormField` covers inputs and, through its render prop, selects. Dialogs are the
  largest remaining gap and the riskiest to change, because the existing dialogs
  own their own focus management and Escape handling.
- **Spacing migration**: 51 distinct values remain; the scale exists but is not
  yet applied broadly.
