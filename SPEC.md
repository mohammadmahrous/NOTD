# SPEC: Personal To-Do with iOS Widget

Single user. Built with Claude Code.
Status: scope locked 2026-12-21. Anything not in this file is out of scope until the owner approves it.
Scope change approved 2026-12-22: Search, Filter, and Group By on the list (section 8).
Design change approved 2026-12-22: light mode only; rows are shaded with the workstream color (section 8).

## 1. Product in one paragraph

A very simple to-do list. Items belong to one workstream, can involve people, and can carry tags. Items are added manually (web app, native quick-add, Siri) or by Claude (Claude Duet, Claude chat) through an MCP connector. The iOS widget is the highlight: each widget shows a saved view, and a tap crosses an item off right inside the widget.

## 2. Build path (hybrid)

| Phase | What | Gate to continue |
|---|---|---|
| 0 | Spike: throwaway MCP endpoint, tested from Claude chat, Claude Duet, and a Claude-made iPhone widget | Results decide phases 3 to 5 (see 10.0) |
| 1 | Backend: Cloudflare Worker + D1, REST API, auth | Acceptance criteria pass |
| 2 | Web app (mobile-first, installable to Home Screen) | The owner uses it daily for 3 days |
| 3 | MCP server (for Duet, Claude chat, Claude widget) | Duet can add and close items |
| 4 | Trial: Claude-made widget on the MCP connector, 1 week | Go/no-go on native (see 10.4) |
| 5 | Conditional: thin native iOS app + WidgetKit widget | Acceptance criteria pass |
| 6 | Conditional: push-driven widget refresh (needs paid Apple Developer account) | Claude-added items reach the widget in under 1 minute |

## 3. Statuses

| Status | In list | Look | Position |
|---|---|---|---|
| open | yes | normal | top block |
| closed | yes | strikethrough, muted | bottom block |
| resolved | no (Archive) | n/a | n/a |
| cancelled | no (Archive) | n/a | n/a |

Meaning: closed = "crossed out, I'll check it another day". resolved = "confirmed done, drop it".

### Allowed transitions (enforced server-side, one function, unit tested)

| From | To |
|---|---|
| open | closed, cancelled |
| closed | open, resolved, cancelled |
| resolved | open (restore) |
| cancelled | open (restore) |

- open → resolved is NOT allowed. The API returns `409` with message `Item must be closed before it can be resolved.`
- Every transition sets `status_changed_at`. Moving to closed sets `closed_at`. Leaving closed clears it.
- Bulk action "Resolve closed": resolves every closed item matching a given view.

## 4. Data model (D1 / SQLite)

All ids are ULIDs (text). All timestamps are UTC ISO-8601 text.

```sql
workstreams (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  color TEXT NOT NULL,           -- hex
  sort_order INTEGER NOT NULL,
  is_default INTEGER NOT NULL DEFAULT 0,  -- exactly one row = 1
  archived INTEGER NOT NULL DEFAULT 0
)

people (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  aliases TEXT NOT NULL DEFAULT '[]',     -- JSON array of strings, used for name matching
  created_at TEXT NOT NULL
)

tags (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,              -- stored lowercase
  color TEXT
)

items (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,                    -- 1..200 chars
  note TEXT,
  status TEXT NOT NULL CHECK (status IN ('open','closed','resolved','cancelled')),
  workstream_id TEXT NOT NULL REFERENCES workstreams(id),
  source TEXT NOT NULL CHECK (source IN ('manual','claude')),
  source_link TEXT,                       -- e.g. link to the email that created it
  external_ref TEXT UNIQUE,               -- idempotency key from Claude (e.g. email message id)
  sort_key REAL NOT NULL,                 -- manual order within open items
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  status_changed_at TEXT NOT NULL,
  closed_at TEXT
)

item_people (item_id TEXT, person_id TEXT, PRIMARY KEY (item_id, person_id))
item_tags   (item_id TEXT, tag_id TEXT,    PRIMARY KEY (item_id, tag_id))

views (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  workstream_ids TEXT NOT NULL DEFAULT '[]',  -- JSON; empty = all
  person_ids TEXT NOT NULL DEFAULT '[]',
  tag_ids TEXT NOT NULL DEFAULT '[]',
  tag_match TEXT NOT NULL DEFAULT 'any' CHECK (tag_match IN ('any','all')),
  show_closed INTEGER NOT NULL DEFAULT 1,
  is_system INTEGER NOT NULL DEFAULT 0,       -- system views cannot be edited or deleted
  sort_order INTEGER NOT NULL
)

deleted_records (table_name TEXT, record_id TEXT, deleted_at TEXT)  -- for delta sync
```

### Seed data

- Workstreams, in this order: Platform, Mobile, Brand Design, Personal (default), Infra.
- System views: **All** (no filter), **From Claude** (source = claude, open + closed), **Archive** (resolved + cancelled, newest first).
- No seeded people or tags.

### Field rules

- Workstream: exactly one, required. Defaults to Personal.
- People: zero or more, chosen from `people`. Never auto-created from free text.
- Tags: zero or more, free-form. Typing an unknown tag creates it.
- Hard delete exists only for workstreams with no items, people, tags, and non-system views. Items are never hard-deleted in v1.

## 5. List ordering and filtering

Inside any view:
1. Open items, ordered by `sort_key` DESC. New items get `max(sort_key) + 1`, so the newest is on top. Drag-to-reorder sets `sort_key` to the midpoint of its new neighbors.
2. Closed items (if the view has `show_closed`), ordered by `closed_at` ASC, so the item crossed off most recently sits at the very bottom.

View filter semantics: within one field, OR. Across fields, AND. Tags follow the view's `tag_match` (any/all). An empty field means no filter on that field.

Text in titles and notes can be Arabic or English. Every rendered text element uses `dir="auto"` (web) or natural alignment (iOS).

## 6. Auth

- Single user. One login: password, hashed with a strong KDF, stored as a Worker secret (`OWNER_PASSWORD_HASH`).
- Web app: secure, HttpOnly session cookie after login.
- MCP endpoint: OAuth 2.1 via `@cloudflare/workers-oauth-provider`, which Claude custom connectors require. The OAuth consent screen reuses the same password login.
- Native app and scripts: personal access tokens created in Settings, sent as `Authorization: Bearer <token>`. Only a hash of each token is stored. Each token can be revoked.
- No endpoint except `/login`, OAuth discovery, and static assets is reachable without auth.

## 7. REST API (`/api`, JSON)

| Method | Path | Purpose |
|---|---|---|
| GET | /items?view_id=&status=&workstream_id=&person_id=&tag_id=&q= | List; ordering per section 5 |
| POST | /items | Create `{title, note?, workstream_id?, person_ids?, tags?, source_link?, external_ref?}` |
| PATCH | /items/:id | Edit fields (not status) |
| POST | /items/:id/status | `{status}`; enforces section 3 |
| POST | /items/:id/reorder | `{before_id?, after_id?}` |
| POST | /views/:id/resolve-closed | Bulk resolve; returns count |
| GET/POST/PATCH/DELETE | /workstreams, /people, /tags, /views | CRUD |
| GET | /reference | Workstreams, people (with aliases), tags, views in one call |
| GET | /sync?since=ISO | Delta for native app: changed rows + deleted ids since timestamp |
| POST/DELETE | /tokens | Create (returns plaintext once) / revoke |

Errors: `{error: {code, message}}` with correct HTTP status. Creating with an `external_ref` that already exists returns the existing item with `200`, not a duplicate.

## 8. Web app

Stack: React + Vite + Tailwind, served by the same Worker (Cloudflare Vite plugin, Workers static assets). Mobile-first, works on Mac. PWA manifest so it can be added to the iPhone Home Screen. Light mode only.

Screens:
1. **List** (main)
   - Top: view switcher: All, All, saved views and Archive in a scrolling row; below it, one two-line button per workstream, always on screen: name, then the open-item count in brackets, with the workstream color as an underline. A workstream button is All narrowed to that workstream. **From Claude** has no tab here; it stays available through the API and MCP.
   - Quick-add bar: type a title, Enter to add. Optional inline tokens: `+Mobile` (workstream), `@Ava` (person, must match name or alias, otherwise shows "unknown person, add?"), `#waiting` (tag). With no `+token`, the workstream is the view's single workstream if it has exactly one, otherwise Personal.
   - Row: tap the circle to toggle open/closed. Shows title, people initials, tags. The whole row is shaded with its workstream color (lighter when closed), and the workstream name appears in the row unless the list is grouped by workstream. Closed rows show strikethrough, muted.
   - Row menu: Edit, Resolve (closed only), Cancel.
   - Header button: "Resolve closed (n)", visible when n > 0.
   - Drag handle on open rows to reorder.
   - **Search, Filter, Group By** (a small toolbar under the view switcher; all work client-side on the current view's items):
     - Search: matches title, note, person names, and tag names, case-insensitive. Applies in every view, including Archive. Cleared when the view changes.
     - Filter: temporary chips on top of the current view: workstreams, people, tags (any/all). Same semantics as view filters (within one field OR, across fields AND). Not remembered; cleared when the view changes. "Save as view" turns the chips into a saved view (the current view's own filters are not included).
     - Group By: None, Workstream, Person, or Tag. Remembered per view. Sections have a header and a count. Inside a section the usual order holds (open by `sort_key`, closed at the bottom). An item with several people or tags shows in each matching section; items with none go to a "No person" / "No tag" section at the end. Drag to reorder works within a section.
2. **Item sheet**: edit every field. Shows source and source link.
3. **Archive**: resolved + cancelled, search box, Restore button.
4. **Settings**: workstreams, people (with aliases), tags, views (builder: pick workstreams, people, tags, any/all, show closed), access tokens.

Design: minimal, no clutter, one accent color, workstream colors as the only other color. No onboarding, no empty-state illustrations.

## 9. MCP server (`/mcp`, remote, Streamable HTTP)

Built with Cloudflare's `agents` SDK (`McpAgent`) behind the OAuth provider. Items created here get `source = 'claude'`.

| Tool | Input | Behavior |
|---|---|---|
| get_reference | none | Workstreams, people (with aliases), tags, views. Claude should call this first. |
| list_items | view?, workstream?, person?, tag?, status? (default open+closed), limit? (default 50) | Names accepted instead of ids |
| add_item | title, workstream, people?, tags?, note?, source_link?, external_ref? | Unknown workstream → error listing valid ones. Unknown person → error `Unknown person "<name>". Ask the user before calling add_person.` |
| update_item | id, title?, note?, workstream?, people?, tags? | |
| set_status | id, status | Enforces section 3 |
| set_priority | id, priority (true or false) | Adds or removes the `priority` tag, keeping the other tags |
| reorder_item | id, and one of to (`top`, `bottom`), above_id, below_id | Moves an open item in the manual order (section 5). Only open items |
| resolve_closed | view? | Bulk resolve |
| add_person | name, aliases? | |

Tool annotations: `get_reference` and `list_items` are marked read-only, so the widget can load by itself. `set_status` is marked non-destructive (every status can be undone), so one tap closes an item. `set_priority` and `reorder_item` are marked non-destructive too. The other tools carry no marks.

Tool descriptions must carry these rules, since that is where Duet reads them:
- `add_item`: "Always pass external_ref when the item comes from an email or event, so the same source never creates two items."
- `set_status` and `resolve_closed`: "Only resolve when the user explicitly asks to resolve. Closing is fine when the user says something is done; resolving is the user's own confirmation step."
- `add_item`: "Pick the workstream from get_reference. If unsure, use Personal and say so."

## 10. Phase details and acceptance criteria

### 10.0 Phase 0: spike (half a day)
- Deploy an authless MCP endpoint with fake in-memory data and two tools (`list_items`, `set_status`). Delete it after the spike.
- The owner adds it as a custom connector in Claude, then tests:
  - (a) Claude chat can list and close items.
  - (b) Claude Duet can do the same.
  - (c) A Claude-made iPhone widget can show items from it and close one with a tap.
- Outcomes:
  - (a) fails → stop and rethink.
  - (b) fails → fallback for Duet: Duet appends rows to a Google Sheet "inbox" via the Google Sheets connector, and a Worker Cron Trigger imports them every 5 minutes. Spec this fallback before building it.
  - (c) fails → skip phase 4 and go to phase 5.

### 10.1 Phase 1: backend
- Migrations create the schema and seed data.
- Status machine has unit tests for every allowed and forbidden transition.
- Every REST endpoint has an integration test (Vitest + Workers test pool).
- Unauthenticated requests get `401`.
- `external_ref` idempotency is tested.

### 10.2 Phase 2: web app
- Add, close, reopen, resolve, cancel, restore, reorder, edit, and filter all work on iPhone Safari and Mac.
- A newly closed item lands at the very bottom, crossed out.
- Arabic titles render right-to-left.
- Lighthouse PWA installable check passes.

### 10.3 Phase 3: MCP
- Passes MCP Inspector against the deployed URL with OAuth.
- From Claude Duet: "Add a to-do to send Ava the compliance notes, Mobile" creates the right item with person and workstream.
- Adding the same item twice with the same `external_ref` creates one item.
- Resolving an open item through MCP returns the 409 message.

### 10.4 Phase 4: Claude widget trial (no code)
the owner makes the widget in a Claude chat on iPhone, for example: "Make a large widget that shows open and closed to-dos from my To-Do connector for the Platform view. Tapping an item's circle closes it. Closed items are crossed out at the bottom."

Use it for 7 days, then decide:
- Go native if any of these hold:
  - Tap-to-close is unreliable.
  - Refresh lag is a real annoyance.
  - The daily cap is hit.
  - Per-view widgets are too awkward to make and keep up.
- Otherwise stop. The product is done.

### 10.5 Phase 5: thin native iOS app (conditional)
- SwiftUI, iOS 17 minimum, Xcode project under `/ios`. Targets: app, widget extension. They share an App Group and a Keychain access group.
- **App** (deliberately thin):
  - Screens: token setup, list for one picked view (toggle, resolve closed), quick-add sheet, and an "Open full app" link to the web app.
  - Full management stays in the web app.
- **Data**:
  - `/sync` deltas cached as JSON in the App Group container.
  - Mutations go to the API immediately. On failure, they wait in a queue in the App Group and are sent later.
  - The app reloads widget timelines after every mutation and on foreground. It also does a background refresh via `BGAppRefreshTask`.
- **Widget**:
  - `AppIntentConfiguration` with one parameter, `view` (an `AppEntity` backed by the cached views).
  - Families: systemSmall (open count + top 2), systemMedium (5 rows), systemLarge (10 rows), accessoryRectangular (top 2), accessoryInline (open count + view name).
  - Each row's circle is a `Button(intent: ToggleItemIntent(itemId:))`. The intent updates the cache optimistically, calls the API, and reloads timelines. Closed rows are crossed out and placed at the bottom.
  - The header has a "Resolve closed" button (`ResolveClosedIntent(viewId:)`), shown when n > 0.
  - A `+` link opens the deep link `todo://add?view=<id>` in the app's quick-add.
  - Timeline policy: `.after(15 minutes)`.
- **Other entry points**:
  - `AddItemIntent` (title, workstream?) for Siri, Shortcuts, and the Action Button.
  - An iOS 18+ Control Center control that opens quick-add.
- **Acceptance**:
  - Tapping a widget circle crosses the item off in under 1 second and survives an app restart.
  - Two widgets on different views stay correct after a change in one.
  - Works with free Apple ID signing (expect weekly re-install from Xcode).

### 10.6 Phase 6: live refresh (conditional, paid Apple Developer account)
- When an item changes through MCP or the web app, the Worker sends a push that reloads widgets.
- Use WidgetKit push updates if the target iOS version supports them. Verify against current Apple docs before building. Otherwise, use a silent APNs push to the app, which then reloads timelines.
- APNs key stored as a Worker secret.
- Acceptance: an item added by Duet appears in the widget in under 1 minute while the phone is unlocked.

## 11. Out of scope (v1)

Due dates, reminders, priorities, subtasks, recurring items, attachments, sharing or multiple users, Android, a native Mac app, notifications, analytics.

## 12. Open items

None blocking. Phase 0 results may change phases 3 to 5.
