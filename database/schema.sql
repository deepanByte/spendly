-- Spendly schema. All money values are integer paise.

CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    monthly_budget_paise INTEGER CHECK (monthly_budget_paise IS NULL OR monthly_budget_paise >= 0),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS expenses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
    category TEXT NOT NULL,
    expense_date TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    is_essential INTEGER NOT NULL DEFAULT 0 CHECK (is_essential IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_expenses_user_date ON expenses(user_id, expense_date DESC);
CREATE INDEX IF NOT EXISTS idx_expenses_user_category ON expenses(user_id, category);

CREATE TABLE IF NOT EXISTS challenges (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    duration_days INTEGER NOT NULL CHECK (duration_days BETWEEN 1 AND 365),
    start_date TEXT NOT NULL,
    target_paise INTEGER NOT NULL CHECK (target_paise > 0),
    baseline_weekly_paise INTEGER NOT NULL DEFAULT 0 CHECK (baseline_weekly_paise >= 0),
    rules TEXT NOT NULL DEFAULT '',
    allow_rest_days INTEGER NOT NULL DEFAULT 1 CHECK (allow_rest_days IN (0, 1)),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'ended')),
    ended_on TEXT,
    completed_on TEXT,
    expired_without_checkins INTEGER NOT NULL DEFAULT 0 CHECK (expired_without_checkins IN (0, 1)),
    counted_in_bests INTEGER NOT NULL DEFAULT 0 CHECK (counted_in_bests IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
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
    checkin_date TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('success', 'failed', 'rest')),
    saved_paise INTEGER NOT NULL DEFAULT 0 CHECK (saved_paise >= 0),
    spent_paise INTEGER NOT NULL DEFAULT 0 CHECK (spent_paise >= 0),
    category TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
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

CREATE TABLE IF NOT EXISTS streak_settings (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    daily_limit_paise INTEGER NOT NULL DEFAULT 50000 CHECK (daily_limit_paise > 0),
    best_streak INTEGER NOT NULL DEFAULT 0 CHECK (best_streak >= 0),
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS streak_checkins (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    checkin_date TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('success', 'failed')),
    spent_paise INTEGER NOT NULL CHECK (spent_paise >= 0),
    essential_paise INTEGER NOT NULL DEFAULT 0 CHECK (essential_paise >= 0),
    limit_paise_snapshot INTEGER NOT NULL CHECK (limit_paise_snapshot > 0),
    note TEXT NOT NULL DEFAULT '',
    checked_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(user_id, checkin_date)
);
CREATE INDEX IF NOT EXISTS idx_streak_checkins_user_date ON streak_checkins(user_id, checkin_date DESC);

CREATE TABLE IF NOT EXISTS streak_seen_badges (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    badge_id TEXT NOT NULL,
    unlocked_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, badge_id)
);

CREATE TABLE IF NOT EXISTS split_groups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_split_groups_user ON split_groups(user_id, created_at ASC);

CREATE TABLE IF NOT EXISTS split_members (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    group_id INTEGER NOT NULL REFERENCES split_groups(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(group_id, name COLLATE NOCASE)
);
CREATE INDEX IF NOT EXISTS idx_split_members_group ON split_members(group_id, sort_order ASC, id ASC);

CREATE TABLE IF NOT EXISTS split_expenses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    group_id INTEGER NOT NULL REFERENCES split_groups(id) ON DELETE CASCADE,
    payer_id INTEGER NOT NULL REFERENCES split_members(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
    expense_date TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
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
