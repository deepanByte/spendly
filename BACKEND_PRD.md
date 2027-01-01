# Spendly — Backend-Only PRD & Implementation Plan

> **Scope:** Backend architecture, database schema, REST API + server-route contracts, business logic, validation, security, and test plan for **Spendly** (`c:\Projects\expense-tracker`).  
> **Explicitly Out of Scope:** Frontend HTML/CSS/JS redesigns, template styling, the landing-page floating calculator (purely client-side), and YouTube embed modal.  
> **Date:** 2027-01-01

---

## 1. Executive Summary & Current-State Analysis

Spendly is a Flask + SQLite personal finance application with working authentication, three rich frontend-only preview modules backed by `localStorage`, and three unimplemented expense routes. This document defines the complete **backend-only** plan to replace all `localStorage` state and stub routes with a persistent, secure, user-scoped SQLite backend and REST API.

### 1.1 Existing Project Inventory

| File / Area | Current Status | Findings Relevant to Backend |
|---|---|---|
| `requirements.txt` | Present | `flask==3.1.3`, `werkzeug==3.1.6`, `pytest==8.3.5`, `pytest-flask==1.3.0`. No test suite exists yet. |
| `database/db.py` | Minimal | Connects to `SPENDLY_DB` env var or `database/spendly.db` with `sqlite3.Row` and `PRAGMA foreign_keys = ON`. Only creates the `users` table. |
| `app.py` | Partial | Monolithic 170-line file. Working: `/`, `/register`, `/login`, `/logout`, `/profile`, `/terms`, `/privacy`. Stubbed: `/expenses/add`, `/expenses/<int:id>/edit`, `/expenses/<int:id>/delete` (Steps 7–9). `init_db()` runs at import time. |
| `templates/landing.html` | Static mock | Shows hardcoded dashboard stats (`₹18,240`, `₹6,760`, `34` transactions, `Food` / `Travel` / `Bills` bars). Backend should supply real analytics endpoints. |
| `templates/privacy.html` & `templates/terms.html` | Live copy | Promise users can view, edit, and delete their account and expense records. Account edit/delete endpoints do not exist yet. |
| `static/js/challenges.js` | `localStorage` only (`spendly_nospend_v1`) | 1,290 lines defining presets, challenge lifecycle, daily check-ins (`success` / `failed` / `rest`), categories, rules, insights, historical bests, and 6 badges. |
| `static/js/streak.js` | `localStorage` only (`spendly_streak_v1`) | 1,049 lines defining daily spending limit, per-day check-ins with essential expenses, server-checkable outcome rule, 7-day weekly metrics, milestones, and 6 achievements. |
| `static/js/split.js` | `localStorage` only (`spendly_split_v1`) | 1,206 lines defining groups, members, shared expenses in integer **paise**, equal-share remainder distribution, greedy debt simplification, settlements (`payments`), undo, and member/date filtering. |
| `static/js/main.js` | Empty | Placeholder comment only. |

### 1.2 Gaps, Risks & Subtle Discrepancies Found

1. **Security & Session Hardening**
   - `SECRET_KEY` falls back to `"spendly-dev-secret-change-me"`. Production must require an environment variable.
   - No CSRF protection on form POSTs or JSON mutation routes.
   - No explicit cookie security flags (`SESSION_COOKIE_HTTPONLY=True`, `SESSION_COOKIE_SAMESITE="Lax"`, `SESSION_COOKIE_SECURE` configurable via env).
   - `/logout` and `/expenses/<int:id>/delete` are currently defined as `GET` routes; destructive/state-changing actions must require `POST` / `DELETE`.
2. **Import-Time Side Effect**
   - `app.py` calls `init_db()` at module import time, complicating isolated test fixtures and CLI migrations. Move to an application factory `create_app()` + Flask CLI command `flask init-db`.
3. **Currency Representation Drift**
   - `split.js` correctly stores money as **integer paise** (`amountPaise`).
   - `challenges.js` and `streak.js` store floating-point rupees (`saved`, `spent`, `target`, `baselineWeekly`, `limit`).
   - **Standard:** Store **all** monetary values in SQLite as **integer paise** (`*_paise INTEGER`) to avoid floating-point rounding bugs.
4. **Max Amount Comment Mismatch in `split.js`**
   - `split.js` sets `MAX_AMOUNT_PAISE = 1000000000` (`₹1,00,00,000` / ₹1 crore), while its inline comment reads `/* ₹10,00,00,000 */` (10 crore).
   - **Decision required:** Standardize on one cap (recommended: `10_000_000_000` paise = ₹10 crore if matching the comment and `challenges.js`/`streak.js`'s `100_000_000` rupees, or `1_000_000_000` paise = ₹1 crore).
5. **No Backend Persistence for Existing `localStorage` Modules**
   - Clearing browser storage or switching devices loses all Challenges, Streaks, and Split Groups. Data is also not scoped to the authenticated user.
6. **Zero Automated Tests**
   - `pytest` and `pytest-flask` are installed in `requirements.txt` but no `tests/` directory exists.

---

## 2. Goals, Non-Goals & Success Criteria

### 2.1 Goals
- Provide a clean, modular Flask backend (`create_app()` + Blueprints + service layer + SQLite repository helpers) while preserving existing page routes (`/`, `/login`, `/register`, `/profile`, `/challenges`, `/streak`, `/split`, `/terms`, `/privacy`).
- Replace placeholder expense routes (`/expenses/add`, `/expenses/<int:id>/edit`, `/expenses/<int:id>/delete`) with full server-side CRUD and analytics.
- Expose authenticated, versioned REST JSON APIs (`/api/v1/...`) that cover 100% of the data models, validations, and calculations currently implemented in `challenges.js`, `streak.js`, and `split.js`.
- Enforce strict per-user data isolation, input validation, foreign-key integrity, CSRF protection, and atomic multi-step DB transactions.
- Ship with a comprehensive `pytest` suite covering auth, CRUD, edge cases, settlement math, streak math, and authorization checks.

### 2.2 Non-Goals (Out of Scope for Backend v1)
- Modifying frontend templates, CSS, or JavaScript files (backend delivers APIs & existing route contracts; frontend wiring is a separate phase).
- Bank account linking / automated transaction imports (explicitly excluded in `terms.html`).
- Email delivery / SMTP password reset flow (architecture can reserve a hook, no SMTP dependency in v1).
- Multi-currency support (INR / paise only).
- Unequal/percentage/share-based splits in Split Expenses (current product uses equal shares only).
- Real-time collaboration / invite links between distinct Spendly user accounts in Split Expenses (group members remain named records owned by a user, matching `split.js`).
- Backend endpoint for the landing-page calculator.

### 2.3 Success Criteria
- All 6 backend modules pass unit + integration tests with `pytest`.
- Zero float storage for money anywhere in the SQLite schema.
- Every user-owned endpoint returns `401` when unauthenticated and `403`/`404` when accessing another user's resource (never leaking existence).
- Greedy settlement algorithm guarantees `sum(net_balances) == 0` and at most `N - 1` pending transfers for any group of `N` members.
- Existing `GET` page routes and `/register` + `/login` form flows continue to work without breaking current templates.

---

## 3. Proposed Backend Architecture

Keep the dependency footprint lean (stick to Python stdlib + Flask + Werkzeug; optional: no heavyweight ORM required so `database/db.py` stays transparent and matches the repo's SQLite3 style).

```text
c:\Projects\expense-tracker\
├── app.py                      # WSGI entrypoint: app = create_app()
├── requirements.txt            # Pinned runtime & test deps
├── database/
│   ├── __init__.py
│   ├── db.py                   # Connection lifecycle (flask.g), init_db(), schema versioning
│   ├── schema.sql              # Single source of truth for DDL + indexes
│   └── spendly.db              # Git-ignored SQLite database
├── spendly/
│   ├── __init__.py             # create_app(test_config=None) factory
│   ├── config.py               # Dev / Test / Prod configuration
│   ├── errors.py               # Unified JSON error handlers & custom exceptions
│   ├── security.py             # Auth decorators, CSRF token helpers, password helpers
│   ├── validators.py           # Shared validation (ISO dates, money->paise, strings)
│   ├── routes/
│   │   ├── pages.py            # Existing HTML routes (/, /login, /register, /profile, ...)
│   │   ├── auth_api.py         # /api/v1/auth/* & /api/v1/account/*
│   │   ├── expenses_api.py     # /api/v1/expenses/* + /api/v1/dashboard/summary
│   │   ├── challenges_api.py   # /api/v1/challenges/*
│   │   ├── streak_api.py       # /api/v1/streak/*
│   │   └── split_api.py        # /api/v1/split/*
│   └── services/
│       ├── auth_service.py
│       ├── expense_service.py
│       ├── challenge_service.py
│       ├── streak_service.py
│       └── split_service.py
└── tests/
    ├── conftest.py             # Temp SQLite DB, app fixture, authenticated client fixture
    ├── test_auth.py
    ├── test_expenses.py
    ├── test_challenges.py
    ├── test_streak.py
    └── test_split.py
```

### 3.1 Cross-Cutting API Conventions
- **Base Prefix:** `/api/v1`
- **Content-Type:** `application/json` for all API requests and responses.
- **Authentication:** Flask server-signed session cookie (`session["user_id"]`). All `/api/v1/*` endpoints except auth register/login/csrf require authentication.
- **Money Format:** Store and accept `amount_paise` (integer, ≥ 0 or > 0 as specified). Optionally also accept `amount` (decimal string/number) **or** standardize strictly on `amount_paise` in v1 APIs (recommended: strict integer `*_paise` in JSON APIs, decimal rupee conversion handled in HTML form handlers for `/expenses/add` and `/expenses/<id>/edit`).
- **Date Format:** ISO-8601 calendar dates `YYYY-MM-DD`; timestamps in UTC ISO-8601 (`YYYY-MM-DDTHH:MM:SSZ`).
- **Standard Error Envelope:**
  ```json
  {
    "error": {
      "code": "VALIDATION_ERROR",
      "message": "Enter an amount greater than ₹0.",
      "details": { "field": "amount_paise" }
    }
  }
  ```
- **HTTP Status Codes:** `200` OK, `201` Created, `204` No Content (or `200` with deleted/updated summary), `400` Validation Error, `401` Unauthenticated, `403` Forbidden / CSRF Failure, `404` Not Found, `409` Conflict (duplicate email, duplicate group member, active challenge conflict without `replace`), `422` Semantic Rule Violation (e.g., streak outcome mismatch), `500` Internal Server Error.
- **Consistent Pagination:** `?page=1&per_page=20` (default `20`, max `100`) returning `{ "items": [...], "pagination": { "page", "per_page", "total", "pages" } }`.

---

## 4. Database Schema Specification (SQLite)

All tables use `INTEGER PRIMARY KEY AUTOINCREMENT` (or `TEXT` PK only where helpful; integer IDs are consistent with existing `users.id` and `app.py`'s `<int:id>` routes). Foreign keys are enforced via `PRAGMA foreign_keys = ON` on **every** connection, with `PRAGMA journal_mode = WAL` for better concurrency.

### 4.1 `users` (Existing — Extend)
```sql
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    monthly_budget_paise INTEGER CHECK (monthly_budget_paise IS NULL OR monthly_budget_paise >= 0),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
```
> **Note:** Existing `database/spendly.db` only has `(id, name, email, password_hash, created_at)`. Add a lightweight idempotent migration in `database/db.py` to add `monthly_budget_paise` and `updated_at` if missing.

### 4.2 Core Personal Expenses — `expenses`
```sql
CREATE TABLE IF NOT EXISTS expenses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
    category TEXT NOT NULL,
    expense_date TEXT NOT NULL,              -- YYYY-MM-DD
    description TEXT NOT NULL DEFAULT '',
    is_essential INTEGER NOT NULL DEFAULT 0 CHECK (is_essential IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_expenses_user_date ON expenses(user_id, expense_date DESC);
CREATE INDEX IF NOT EXISTS idx_expenses_user_category ON expenses(user_id, category);
```
Recommended default categories (matching existing UI copy): `Food`, `Travel`, `Bills`, `Shopping`, `Entertainment`, `Groceries`, `Medicine`, `Education`, `Rent`, `Subscriptions`, `Other`. Also allow custom categories up to 40 chars.

### 4.3 No-Spend Challenge — `challenges`, `challenge_categories`, `challenge_checkins`, `user_challenge_bests`
```sql
CREATE TABLE IF NOT EXISTS challenges (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    duration_days INTEGER NOT NULL CHECK (duration_days BETWEEN 1 AND 365),
    start_date TEXT NOT NULL,                -- YYYY-MM-DD
    target_paise INTEGER NOT NULL CHECK (target_paise > 0),
    baseline_weekly_paise INTEGER NOT NULL DEFAULT 0 CHECK (baseline_weekly_paise >= 0),
    rules TEXT NOT NULL DEFAULT '',          -- max 1000 chars, newline-separated
    allow_rest_days INTEGER NOT NULL DEFAULT 1 CHECK (allow_rest_days IN (0, 1)),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'ended')),
    ended_on TEXT,
    completed_on TEXT,
    expired_without_checkins INTEGER NOT NULL DEFAULT 0 CHECK (expired_without_checkins IN (0, 1)),
    counted_in_bests INTEGER NOT NULL DEFAULT 0 CHECK (counted_in_bests IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
-- Enforce at most one active challenge per user:
CREATE UNIQUE INDEX IF NOT EXISTS idx_challenges_one_active
    ON challenges(user_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_challenges_user_created ON challenges(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS challenge_categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    challenge_id INTEGER NOT NULL REFERENCES challenges(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    UNIQUE(challenge_id, name COLLATE NOCASE)
);

CREATE TABLE IF NOT EXISTS challenge_checkins (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    challenge_id INTEGER NOT NULL REFERENCES challenges(id) ON DELETE CASCADE,
    checkin_date TEXT NOT NULL,              -- YYYY-MM-DD
    status TEXT NOT NULL CHECK (status IN ('success', 'failed', 'rest')),
    saved_paise INTEGER NOT NULL DEFAULT 0 CHECK (saved_paise >= 0),
    spent_paise INTEGER NOT NULL DEFAULT 0 CHECK (spent_paise >= 0),
    category TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',           -- max 500 chars
    checked_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(challenge_id, checkin_date)
);
CREATE INDEX IF NOT EXISTS idx_challenge_checkins_ch_date ON challenge_checkins(challenge_id, checkin_date);

CREATE TABLE IF NOT EXISTS user_challenge_bests (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    longest_streak INTEGER NOT NULL DEFAULT 0,
    best_saved_paise INTEGER NOT NULL DEFAULT 0,
    most_success_days INTEGER NOT NULL DEFAULT 0,
    completed_count INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
```

### 4.4 Daily Spending Streak — `streak_settings`, `streak_checkins`, `streak_seen_badges`
```sql
CREATE TABLE IF NOT EXISTS streak_settings (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    daily_limit_paise INTEGER NOT NULL DEFAULT 50000 CHECK (daily_limit_paise > 0), -- default ₹500
    best_streak INTEGER NOT NULL DEFAULT 0 CHECK (best_streak >= 0),
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS streak_checkins (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    checkin_date TEXT NOT NULL,              -- YYYY-MM-DD
    status TEXT NOT NULL CHECK (status IN ('success', 'failed')),
    spent_paise INTEGER NOT NULL CHECK (spent_paise >= 0),
    essential_paise INTEGER NOT NULL DEFAULT 0 CHECK (essential_paise >= 0),
    limit_paise_snapshot INTEGER NOT NULL CHECK (limit_paise_snapshot > 0),
    note TEXT NOT NULL DEFAULT '',           -- max 500 chars
    checked_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(user_id, checkin_date)
);
CREATE INDEX IF NOT EXISTS idx_streak_checkins_user_date ON streak_checkins(user_id, checkin_date DESC);

CREATE TABLE IF NOT EXISTS streak_seen_badges (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    badge_id TEXT NOT NULL,                  -- 'a3','a7','a14','a30','a60','a100'
    unlocked_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, badge_id)
);
```

### 4.5 Split Expenses — `split_groups`, `split_members`, `split_expenses`, `split_payments`
```sql
CREATE TABLE IF NOT EXISTS split_groups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,                      -- max 50 chars
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_split_groups_user ON split_groups(user_id, created_at ASC);

CREATE TABLE IF NOT EXISTS split_members (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    group_id INTEGER NOT NULL REFERENCES split_groups(id) ON DELETE CASCADE,
    name TEXT NOT NULL,                      -- max 40 chars
    sort_order INTEGER NOT NULL DEFAULT 0,   -- deterministic remainder allocation
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(group_id, name COLLATE NOCASE)
);
CREATE INDEX IF NOT EXISTS idx_split_members_group ON split_members(group_id, sort_order ASC, id ASC);

CREATE TABLE IF NOT EXISTS split_expenses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    group_id INTEGER NOT NULL REFERENCES split_groups(id) ON DELETE CASCADE,
    payer_id INTEGER NOT NULL REFERENCES split_members(id) ON DELETE CASCADE,
    title TEXT NOT NULL,                     -- max 80 chars
    amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
    expense_date TEXT NOT NULL,              -- YYYY-MM-DD (<= today)
    note TEXT NOT NULL DEFAULT '',           -- max 200 chars
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_split_expenses_group_date ON split_expenses(group_id, expense_date DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_split_expenses_payer ON split_expenses(payer_id);

CREATE TABLE IF NOT EXISTS split_payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    group_id INTEGER NOT NULL REFERENCES split_groups(id) ON DELETE CASCADE,
    from_member_id INTEGER NOT NULL REFERENCES split_members(id) ON DELETE CASCADE,
    to_member_id INTEGER NOT NULL REFERENCES split_members(id) ON DELETE CASCADE,
    amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
    paid_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK (from_member_id <> to_member_id)
);
CREATE INDEX IF NOT EXISTS idx_split_payments_group ON split_payments(group_id, paid_at DESC);
```

> **Cross-Group Referential Integrity:** SQLite foreign keys ensure `payer_id`, `from_member_id`, and `to_member_id` exist in `split_members`, but **the service layer must also verify they belong to the same `group_id`**.

### 4.6 Entity Relationship Summary

```mermaid
erDiagram
    users ||--o{ expenses : logs
    users ||--o{ challenges : creates
    users ||--|| user_challenge_bests : tracks
    users ||--|| streak_settings : configures
    users ||--o{ streak_checkins : records
    users ||--o{ streak_seen_badges : unlocks
    users ||--o{ split_groups : owns
    challenges ||--o{ challenge_categories : restricts
    challenges ||--o{ challenge_checkins : tracks
    split_groups ||--o{ split_members : contains
    split_groups ||--o{ split_expenses : records
    split_groups ||--o{ split_payments : settles
    split_members ||--o{ split_expenses : pays
    split_members ||--o{ split_payments : sends_or_receives
```

---

## 5. Functional Requirements by Module

### Module 1 — Authentication, Account & Profile
- **Keep existing HTML routes working:** `GET/POST /register`, `GET/POST /login`, `GET /profile` (auth-guarded).
- **Harden `/logout`:** Support `POST /logout` (with CSRF token) as canonical; keep `GET /logout` deprecated or redirecting only if template compatibility is needed temporarily (note: `base.html` currently uses `<a href="{{ url_for('logout') }}">`).
- **Validation rules (parity with `app.py`):**
  - `name`: required, trimmed, ≤ 80 chars.
  - `email`: valid format, lowercased, ≤ 254 chars, unique (`COLLATE NOCASE`).
  - `password`: 8–200 chars, hashed with Werkzeug (`scrypt`/`pbkdf2:sha256` default).
- **Endpoints:**

| Method | Path | Auth | Purpose |
|---|---|---|---|
| `GET` | `/api/v1/auth/csrf` | Public | Issue/return CSRF token stored in session. |
| `POST` | `/api/v1/auth/register` | Public | Create user, initialize session, return `201` user profile. |
| `POST` | `/api/v1/auth/login` | Public | Verify credentials, clear & rotate session, return user profile. |
| `POST` | `/api/v1/auth/logout` | Session | Clear session (`204`). |
| `GET` | `/api/v1/account` | Session | Return `id`, `name`, `email`, `monthly_budget_paise`, `created_at`. |
| `PATCH` | `/api/v1/account` | Session | Update `name` and/or `monthly_budget_paise`. |
| `PUT` | `/api/v1/account/password` | Session | Require `current_password` + `new_password` (8–200 chars); rotate session. |
| `DELETE` | `/api/v1/account` | Session | Require `password` confirmation; cascade-delete user + all data (`ON DELETE CASCADE`), clear session. |

- **Security:** Basic in-memory or SQLite-backed rate limit hook on login/register (or documented reverse-proxy limit), generic `"Incorrect email or password."` error to prevent email enumeration, `session.clear()` before setting `user_id` (prevents session fixation).

---

### Module 2 — Core Personal Expenses & Dashboard Analytics
Replaces stub routes in `app.py` and powers real metrics for the landing dashboard preview.

- **Server-rendered routes (existing placeholders):**
  - `GET/POST /expenses/add` — authenticated; validates & inserts expense; redirects or renders form error.
  - `GET/POST /expenses/<int:id>/edit` — authenticated + owner check; updates expense.
  - `POST /expenses/<int:id>/delete` — authenticated + owner check; deletes expense (disallow destructive `GET` deletes; return `405` on `GET`).
- **REST API endpoints:**

| Method | Path | Auth | Purpose |
|---|---|---|---|
| `GET` | `/api/v1/expenses` | Session | List user's expenses with filters: `start_date`, `end_date`, `category`, `is_essential`, `q` (title/description search), `sort` (`date_desc`, `date_asc`, `amount_desc`, `amount_asc`), `page`, `per_page`. |
| `POST` | `/api/v1/expenses` | Session | Create expense (`title`, `amount_paise`, `category`, `expense_date`, `description`, `is_essential`). Returns `201`. |
| `GET` | `/api/v1/expenses/<int:id>` | Session | Fetch single expense (owner-scoped). |
| `PATCH` | `/api/v1/expenses/<int:id>` | Session | Partial update of expense fields (owner-scoped). |
| `DELETE` | `/api/v1/expenses/<int:id>` | Session | Delete expense (owner-scoped). |
| `GET` | `/api/v1/expenses/categories` | Session | Return default categories merged with user's distinct custom categories. |
| `GET` | `/api/v1/dashboard/summary` | Session | Accept optional `month=YYYY-MM` (defaults to current month). Return: `total_spent_paise`, `prev_month_spent_paise`, `month_over_month_pct`, `monthly_budget_paise`, `budget_left_paise`, `budget_remaining_pct`, `transaction_count`, `category_breakdown[]` (sorted desc with `amount_paise`, `count`, `pct`). |
| `GET` | `/api/v1/expenses/export` | Session | Stream user's filtered expenses as CSV (`Content-Disposition: attachment`). |

- **Validation Rules:**
  - `title`: required, trimmed, 1–100 chars.
  - `amount_paise`: integer, `> 0`, `<= MAX_AMOUNT_PAISE` (`10_000_000_000` recommended; confirm cap).
  - `category`: required, trimmed, 1–40 chars.
  - `expense_date`: valid `YYYY-MM-DD`, not in the future (or configurable via flag; recommend `<= today` in user's date).
  - `description`: optional, ≤ 500 chars.
  - `is_essential`: boolean (default `false`).

---

### Module 3 — No-Spend Challenge Backend
Direct server-side port of `static/js/challenges.js` (`spendly_nospend_v1`).

- **Presets (read-only metadata endpoint):**
  - `3` (Easy, default target ₹1,500), `7` (Moderate, ₹3,000), `14` (Challenging, ₹5,000), `30` (Hard, ₹10,000), `custom` (Flexible, 1–365 days).
  - Default restricted categories: `Shopping`, `Eating Out`, `Entertainment`, `Gaming`, `Caffeine & Snacks`, `Subscriptions`, `Travel & Outings`, `Other`.
  - Allowed essentials reference list: `Food & Groceries`, `Medicine`, `Education`, `Rent`, `Transportation`, `Bills & Utilities`.
- **Lifecycle & Business Rules:**
  - **One active challenge per user** (enforced by partial unique index `idx_challenges_one_active`). If `POST /challenges` is called while an active challenge exists:
    - Return `409 Conflict` unless `replace_active: true` is passed; if `true`, transactionally mark the previous active challenge `ended` (`ended_on = today`) and create the new one.
  - **Auto-finalization (`ensure_status`):** Executed lazily on reads/writes for an active challenge when `today > start_date + (duration_days - 1)`:
    - If ≥ 1 check-in exists in range → `status = 'completed'`, `completed_on = end_date`, increment `user_challenge_bests.completed_count` once (`counted_in_bests = 1`).
    - If 0 check-ins exist → `status = 'ended'`, `ended_on = end_date`, `expired_without_checkins = 1`.
  - **Check-in rules:**
    - Allowed only when `status == 'active'` and `start_date <= today <= end_date` (accept optional `date` param only if in `[start_date, min(today, end_date)]`; default `today` — clarify if backfilling is desired).
    - `status`: `success` | `failed` | `rest` (`rest` rejected with `400` if `allow_rest_days == 0`).
    - If `success`: `saved_paise >= 0`, `spent_paise = 0`, optional `category` (validated ≤ 40 chars).
    - If `failed`: `spent_paise >= 0`, `saved_paise = 0`, `category = ''` (or optional purchase category).
    - If `rest`: `saved_paise = 0`, `spent_paise = 0`, `category = ''`.
    - `note`: optional, ≤ 500 chars.
    - If check-in date equals `end_date`, transition challenge to `completed` and update `user_challenge_bests` atomically.
  - **Computed stats & streak math (server-side):**
    - `elapsed`, `remaining`, `completion_pct`, `success_days`, `failed_days`, `rest_days`, `missed_days`, `logged_days`.
    - `saved_paise`, `spent_paise`, `target_pct`, `target_reached`, `before_spend_paise` (`baseline_weekly_paise / 7 * elapsed`), `reduction_pct`, `projected_yearly_paise` (`saved_paise / elapsed * 365`).
    - **Current streak:** Walk backward from `min(today, end_date)` (skipping today if not yet checked in); `rest` continues without incrementing; `success` increments; `failed` or missing day breaks.
    - **Best streak:** Longest contiguous run of `success` days inside the challenge (note: match `challenges.js` exactly — in `challenges.js`, `rest` does not increment or reset `run`, whereas missing/failed resets `run` to `0`).
    - **Category breakdown:** Sum `saved_paise` grouped by `category` (default `'Other'`) for `success` days with `saved_paise > 0`.
    - **6 Badges:** `first` (`logged_days >= 1`), `streak3` (`best_streak >= 3`), `streak7`, `streak14`, `streak30`, `saver` (`target_reached`).
- **Validation:**
  - `name`: 2–60 chars. `duration_days`: integer 1–365. `start_date`: `today <= start_date <= today + 365 days`.
  - `target_paise`: `> 0` and `<= MAX_AMOUNT_PAISE`. `baseline_weekly_paise`: `>= 0` and `<= MAX_AMOUNT_PAISE`.
  - `categories`: 1–15 unique (case-insensitive) non-empty strings, each ≤ 40 chars.
  - `rules`: ≤ 1000 chars.
- **Endpoints:**

| Method | Path | Auth | Purpose |
|---|---|---|---|
| `GET` | `/api/v1/challenges/presets` | Session | Return presets, default categories, and essentials list. |
| `GET` | `/api/v1/challenges/current` | Session | Return active (or most recent) challenge + computed `stats`, `rows[]`, `categories[]`, `badges[]`, `bests`. |
| `GET` | `/api/v1/challenges` | Session | Paginated history of past & current challenges. |
| `POST` | `/api/v1/challenges` | Session | Start a new challenge (`replace_active` flag optional). Returns `201`. |
| `GET` | `/api/v1/challenges/<int:id>` | Session | Get specific challenge with stats & check-ins (owner-scoped). |
| `POST` | `/api/v1/challenges/<int:id>/end` | Session | End active challenge early (`ended_on = today`). |
| `DELETE` | `/api/v1/challenges/<int:id>` | Session | Permanently delete a challenge and its check-ins. |
| `PUT` | `/api/v1/challenges/<int:id>/checkins/<date>` | Session | Create/update check-in for ISO date. Returns updated check-in, stats, `just_completed`, and badges. |
| `GET` | `/api/v1/challenges/<int:id>/calendar` | Session | Optional `month=YYYY-MM`; returns day-by-day status + summary for calendar grid. |
| `GET` | `/api/v1/challenges/<int:id>/insights` | Session | Cumulative savings series, category donut totals, baseline comparison, yearly projection. |
| `GET` | `/api/v1/challenges/bests` | Session | Return `user_challenge_bests` record. |

---

### Module 4 — Daily Spending Streak Backend
Direct server-side port of `static/js/streak.js` (`spendly_streak_v1`).

- **Business Rules:**
  - Auto-create `streak_settings` row with default `daily_limit_paise = 50000` (₹500) on first read.
  - **Budget update (`PUT /api/v1/streak/budget`):**
    - `daily_limit_paise`: integer `> 0` and `<= MAX_LIMIT_PAISE` (`1_000_000_000` paise = ₹1,00,00,000 matching `streak.js`'s `MAX_LIMIT = 10000000`).
    - Mirrors `streak.js`: if a check-in already exists for `today`, update its `limit_paise_snapshot` to the new limit and recompute `status = 'success' if spent_paise <= new_limit else 'failed'`. Past days retain their historical snapshot.
  - **Check-in upsert (`PUT /api/v1/streak/checkins/<date>`):**
    - Date must be valid `YYYY-MM-DD` and `<= today` (future dates rejected with `400`).
    - Uses the row's existing `limit_paise_snapshot` if editing an existing date, otherwise `streak_settings.daily_limit_paise`.
    - `spent_paise >= 0`, `essential_paise >= 0` (excluded from limit check), `note` ≤ 500 chars.
    - **Server-enforced outcome consistency:** If client passes `outcome`, validate `outcome == ('success' if spent_paise <= limit else 'failed')`; return `422` on mismatch. If omitted, derive server-side.
  - **Streak calculation:**
    - Walk sorted check-in dates ascending to compute `total_success`, `total_failed`, `total_spent_paise`, `longest_streak`, and `milestone_dates` for milestones `[3, 7, 14, 30, 60, 100]`.
    - `best_streak = max(longest_streak, stored best_streak)` (persisted monotonically — never drops below prior best).
    - **Current streak:** Consecutive `success` calendar days ending `today` (or `yesterday` if `today` has no check-in yet). Unconfirmed days in the past are treated as breaks when walking backward, matching `streak.js`.
  - **Weekly performance:** Last 7 calendar days ending `today` (`w_success`, `w_failed`, `w_confirmed`, `w_max_paise`, `avg_paise`, `adherence_pct`).
  - **Achievements:** `a3` (3d), `a7` (7d), `a14` (14d), `a30` (30d), `a60` (60d), `a100` (100d). Newly crossed badges are inserted into `streak_seen_badges` and returned in `newly_unlocked[]` on the check-in response so the frontend can show toast alerts once.
- **Endpoints:**

| Method | Path | Auth | Purpose |
|---|---|---|---|
| `GET` | `/api/v1/streak/summary` | Session | Return `daily_limit_paise`, `streak`, `longest_streak`, `best_streak`, `total_success`, `total_failed`, `total_spent_paise`, `today`, `weekly`, `milestones`, `achievements[]`. |
| `PUT` | `/api/v1/streak/budget` | Session | Update `daily_limit_paise` (and re-evaluate today's check-in if present). |
| `GET` | `/api/v1/streak/calendar` | Session | Require/default `month=YYYY-MM`; return all check-ins and milestone flags for that month. |
| `GET` | `/api/v1/streak/checkins/<date>` | Session | Fetch check-in detail for a single day (`404` if none). |
| `PUT` | `/api/v1/streak/checkins/<date>` | Session | Create/update check-in; returns entry, updated summary, `milestone_reached`, `newly_unlocked[]`. |
| `DELETE` | `/api/v1/streak/checkins/<date>` | Session | Delete check-in entry and recompute summary. |

---

### Module 5 — Split Expenses Backend
Direct server-side port of `static/js/split.js` (`spendly_split_v1`).

- **Limits & Validation:**
  - Group name: 1–50 chars.
  - Member name: 1–40 chars, unique per group (case-insensitive), max **30** members per group, min **2** members at group creation, min **1** member remaining (cannot remove last member).
  - Expense title: 1–80 chars, `amount_paise > 0`, `amount_paise <= MAX_AMOUNT_PAISE`, `payer_id` must belong to group, `expense_date <= today`, `note` ≤ 200 chars.
- **Exact Equal-Share & Settlement Algorithm (in `split_service.py`):**
  1. `total_paise = sum(e.amount_paise)`
  2. `base_share = total_paise // n`, `remainder = total_paise - base_share * n`
  3. Order members by `(sort_order ASC, id ASC)`. Member `i` gets `share_paise = base_share + (1 if i < remainder else 0)`.
  4. `paid_paise = sum(e.amount_paise where e.payer_id == m.id)`
  5. `net_paise = paid_paise - share_paise`
  6. Apply recorded `split_payments`: `net[from_id] += amount_paise`, `net[to_id] -= amount_paise`.
  7. Partition into `creditors` (`net > 0`, sorted `(-left, order)`) and `debtors` (`net < 0`, sorted `(-left, order)`).
  8. Greedy two-pointer match emitting `{ from_member_id, to_member_id, amount_paise }` until exhausted. Guarantees ≤ `N - 1` transfers and exact conservation (`sum(net) == 0`).
- **Transactional Cascading Rules:**
  - **Delete member:** Wrap in DB transaction. Reject with `400` if `member_count <= 1`. Otherwise delete member (cascading `split_expenses` where `payer_id = member_id` and `split_payments` involving that member via FK `ON DELETE CASCADE`). Return updated group computation.
  - **Mark settlement paid (`POST /settlements`):** Recompute pending settlements inside a transaction, verify a matching `(from_member_id, to_member_id)` pending transfer exists, and insert the **server-computed** `amount_paise` (do not trust arbitrary client amounts unless explicitly supporting partial payments in a future version; return `409` if settlements changed).
  - **Undo settlement (`DELETE /settlements/<int:payment_id>`):** Remove payment record and return updated balances/pending settlements.
- **Endpoints:**

| Method | Path | Auth | Purpose |
|---|---|---|---|
| `GET` | `/api/v1/split/groups` | Session | List user's groups with `member_count`, `expense_count`, `total_paise`, `pending_count`. |
| `POST` | `/api/v1/split/groups` | Session | Create group with `name` and `members[]` (≥ 2 unique names). Returns `201`. |
| `GET` | `/api/v1/split/groups/<int:group_id>` | Session | Full computed snapshot: members with `paid_paise`/`share_paise`/`net_paise`, `total_paise`, `share_display_paise`, `pending_settlements[]`, `completed_payments[]`, `expenses[]` (filterable by `member_id` and `date`). |
| `PATCH` | `/api/v1/split/groups/<int:group_id>` | Session | Rename group. |
| `DELETE` | `/api/v1/split/groups/<int:group_id>` | Session | Delete group and all members/expenses/payments. |
| `POST` | `/api/v1/split/groups/<int:group_id>/members` | Session | Add member (checks max 30 & uniqueness). |
| `DELETE` | `/api/v1/split/groups/<int:group_id>/members/<int:member_id>` | Session | Remove member (cascades paid expenses & linked payments; forbids removing last member). |
| `GET` | `/api/v1/split/groups/<int:group_id>/expenses` | Session | List expenses (filters: `payer_id`, `date`, `start_date`, `end_date`). |
| `POST` | `/api/v1/split/groups/<int:group_id>/expenses` | Session | Add shared expense; returns expense + recomputed group summary. |
| `PATCH` | `/api/v1/split/groups/<int:group_id>/expenses/<int:expense_id>` | Session | Edit expense; returns expense + recomputed group summary. |
| `DELETE` | `/api/v1/split/groups/<int:group_id>/expenses/<int:expense_id>` | Session | Delete expense; returns recomputed group summary. |
| `POST` | `/api/v1/split/groups/<int:group_id>/settlements` | Session | Record pending settlement as paid (`from_member_id`, `to_member_id`). Returns `201` + updated summary. |
| `DELETE` | `/api/v1/split/groups/<int:group_id>/settlements/<int:payment_id>` | Session | Undo completed settlement; returns updated summary. |

---

## 6. Non-Functional Requirements

| Category | Requirement |
|---|---|
| **Security** | Env-backed `SPENDLY_SECRET_KEY` (fail fast in production if unset). Parameterized SQL everywhere (zero string interpolation). `HttpOnly`, `SameSite=Lax`, and prod `Secure` session cookies. CSRF protection on all state-changing routes (exempting JSON read-only `GET`). Security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`). |
| **Authorization** | Every query for user-owned tables filters by `user_id = session["user_id"]` (or joins through parent owned by `user_id`). Cross-user IDs return `404` to avoid enumeration. |
| **Data Integrity** | `PRAGMA foreign_keys = ON` and `PRAGMA journal_mode = WAL` on every connection. `CHECK` constraints mirror validation rules. Multi-row mutations wrapped in explicit transactions with rollback on error. |
| **Observability** | Structured request logging (method, path, status, latency) without logging passwords, cookies, or tokens. Add `GET /healthz` returning `{ "status": "ok" }` with DB ping (`SELECT 1`). |
| **Performance** | Composite indexes on `(user_id, expense_date)`, `(challenge_id, checkin_date)`, `(user_id, checkin_date)`, `(group_id, expense_date)`. Typical list/summary queries < 50 ms on SQLite for 10k rows per user. |
| **Time / Dates** | Store `created_at`/`updated_at` in UTC ISO-8601. Accept client's `today` boundary consistently via a single clock helper (so tests can freeze time cleanly; default server date, configurable `APP_TIMEZONE` e.g. `Asia/Kolkata` since the app tracks INR). |
| **Optional Migration** | Provide a one-time idempotent endpoint `POST /api/v1/import/local-data` (optional, Phase 5) so existing browser `localStorage` data can be uploaded into a user's account once frontend wires up. |

---

## 7. Phased Implementation Plan

### Phase 1 — Foundation, Config & Database Layer
1. Introduce `spendly/` package with `create_app()` factory in `spendly/__init__.py` and update `app.py` to export `app = create_app()`.
2. Extract `database/schema.sql` containing all tables, constraints, and indexes from Section 4.
3. Upgrade `database/db.py` to use `flask.g` for per-request connections, enable `WAL` + `foreign_keys = ON`, expose `flask init-db` CLI command, and add idempotent column migration for existing `users` table (`monthly_budget_paise`, `updated_at`).
4. Add `spendly/config.py`, `spendly/errors.py`, `spendly/security.py` (CSRF + `login_required` + `api_login_required`), and `spendly/validators.py` (ISO dates, paise conversion, whitespace/length checks).
5. Add `/healthz` and `tests/conftest.py` with isolated temp SQLite fixture.

**Exit Criteria:** App boots cleanly, `flask init-db` is idempotent on both fresh and existing `spendly.db`, health check returns `200`, and no DB work runs at import time.

### Phase 2 — Auth Hardening & Core Expenses Backend
1. Move existing HTML routes to `spendly/routes/pages.py`.
2. Implement `auth_service.py` + `auth_api.py` (CSRF, register, login, logout, account read/update/password/delete).
3. Implement `expense_service.py` + `expenses_api.py` (CRUD, filtering, pagination, categories, dashboard summary, CSV export).
4. Replace stub routes `/expenses/add`, `/expenses/<int:id>/edit`, `/expenses/<int:id>/delete` with real authenticated logic (changing delete to `POST`).
5. Write `tests/test_auth.py` and `tests/test_expenses.py`.

**Exit Criteria:** Full CRUD & analytics work with strict user isolation, account deletion cascades all records, and all auth/expense tests pass.

### Phase 3 — No-Spend Challenge & Daily Streak Backends
1. Implement `challenge_service.py` + `challenges_api.py` (presets, lifecycle, auto-expiration, check-ins, stats, calendar, insights, bests, badges).
2. Implement `streak_service.py` + `streak_api.py` (settings/budget update with today re-evaluation, check-in upsert with outcome consistency check, weekly metrics, milestones, badge unlock tracking).
3. Write `tests/test_challenges.py` and `tests/test_streak.py`, specifically covering rest-day streak skipping, auto-completion on final day, retroactive today limit update, and midnight/month boundary cases.

**Exit Criteria:** 100% behavioral parity with `challenges.js` and `streak.js` logic, verified via pytest with frozen dates.

### Phase 4 — Split Expenses Backend
1. Implement `split_service.py` + `split_api.py` (groups, members, expenses, equal-share math, greedy settlements, mark-paid/undo, transactional member removal).
2. Write `tests/test_split.py`, covering uneven splits (e.g., ₹100 / 3 = 3334, 3333, 3333 paise), multi-party greedy settlement minimizing transfers (≤ `N - 1`), stale settlement rejection (`409`), cross-group ID spoofing rejection, and last-member removal guard.

**Exit Criteria:** Zero rounding discrepancy across all split tests; cascade rules verified.

### Phase 5 — Verification, Documentation & Handoff
1. Add optional one-time `POST /api/v1/import/local-data` if migrating existing browser demo state is desired.
2. Add API contract doc / OpenAPI spec (optional) so frontend integration can proceed against exact request/response payloads.
3. Run full test suite (`pytest -v`), verify clean startup on fresh DB and upgraded existing `spendly.db`, and audit security headers + CSRF coverage.
4. Update `requirements.txt` if any new library (e.g., `tzdata` on Windows for `ZoneInfo("Asia/Kolkata")`) is added.

---

## 8. Open Decisions Before Implementation

1. **Monetary Cap Standardization:** Confirm `MAX_AMOUNT_PAISE` (`10_000_000_000` paise = ₹10 crore vs `1_000_000_000` paise = ₹1 crore in `split.js`).
2. **Logout Route Method:** `templates/base.html` currently links to `/logout` with `<a>` (`GET`). Keep `GET /logout` temporarily for backward compatibility until frontend switches to a `POST` form, or switch strictly to `POST`?
3. **Challenge Check-in Backfilling:** Should `PUT /api/v1/challenges/<id>/checkins/<date>` strictly allow only `today` (matching `challenges.js`), or also allow past dates within the challenge window?
4. **Timezone Handling:** Should "today" default to `Asia/Kolkata` (recommended for INR users) or server local time / UTC?
5. **Account/Data Seed on Register:** Should new accounts start completely empty (recommended) or receive sample data like the frontend demos currently seed in `localStorage`?
