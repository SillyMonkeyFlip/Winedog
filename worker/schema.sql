-- WineDog database schema (Cloudflare D1 / SQLite)

CREATE TABLE IF NOT EXISTS accounts (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name          TEXT NOT NULL DEFAULT '',
  role          TEXT NOT NULL DEFAULT 'Normal' CHECK (role IN ('Normal', 'Special')),
  code          TEXT NOT NULL,
  notes         TEXT NOT NULL DEFAULT '',
  disabled      INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL,
  last_login_at INTEGER,
  code_sent_at  INTEGER
);

CREATE TABLE IF NOT EXISTS sessions (
  id           TEXT PRIMARY KEY,
  account_id   INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  token_hash   TEXT NOT NULL UNIQUE,
  created_at   INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  user_agent   TEXT NOT NULL DEFAULT '',
  ip           TEXT NOT NULL DEFAULT '',
  location     TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS sessions_account ON sessions(account_id);

CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS rate_limits (
  key      TEXT PRIMARY KEY,
  count    INTEGER NOT NULL,
  reset_at INTEGER NOT NULL
);

-- Codes are used on their own to sign in, so each one must be unique.
CREATE UNIQUE INDEX IF NOT EXISTS accounts_code ON accounts(code);

-- Game requests and play stats. The Worker also creates these by itself the first
-- time they're used, so running this file again is optional.
CREATE TABLE IF NOT EXISTS game_requests (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL,
  title      TEXT NOT NULL,
  details    TEXT NOT NULL DEFAULT '',
  status     TEXT NOT NULL DEFAULT 'open',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS game_request_votes (
  request_id INTEGER NOT NULL,
  account_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (request_id, account_id)
);
CREATE INDEX IF NOT EXISTS game_request_votes_account ON game_request_votes(account_id);

CREATE TABLE IF NOT EXISTS game_stats (
  account_id      INTEGER NOT NULL,
  game_path       TEXT NOT NULL,
  game_name       TEXT NOT NULL DEFAULT '',
  plays           INTEGER NOT NULL DEFAULT 0,
  seconds         INTEGER NOT NULL DEFAULT 0,
  first_played_at INTEGER NOT NULL,
  last_played_at  INTEGER NOT NULL,
  PRIMARY KEY (account_id, game_path)
);

-- Added later (the Worker adds these columns by itself too):
-- ALTER TABLE accounts ADD COLUMN admin INTEGER NOT NULL DEFAULT 0;         -- 1 = Admin role, can open /dev without the password
-- ALTER TABLE accounts ADD COLUMN site_seconds INTEGER NOT NULL DEFAULT 0;  -- time on the site, for the profile page and level
-- ALTER TABLE accounts ADD COLUMN level_bonus INTEGER NOT NULL DEFAULT 0;   -- levels added or taken away by an admin
-- ALTER TABLE admin_sessions ADD COLUMN account_id INTEGER;                 -- dev panel sessions opened by an Admin account
-- ALTER TABLE accounts ADD COLUMN avatar TEXT NOT NULL DEFAULT '';          -- profile picture (small data: URL)
-- ALTER TABLE accounts ADD COLUMN last_active_at INTEGER;                   -- for "online"
-- ALTER TABLE accounts ADD COLUMN playing_path TEXT NOT NULL DEFAULT '';    -- game they're playing now
-- ALTER TABLE accounts ADD COLUMN playing_name TEXT NOT NULL DEFAULT '';
-- ALTER TABLE accounts ADD COLUMN playing_at INTEGER;

CREATE TABLE IF NOT EXISTS friends (
  a_id       INTEGER NOT NULL,   -- who sent the request
  b_id       INTEGER NOT NULL,
  status     TEXT NOT NULL DEFAULT 'pending',  -- pending or accepted
  created_at INTEGER NOT NULL,
  PRIMARY KEY (a_id, b_id)
);
CREATE INDEX IF NOT EXISTS friends_b ON friends(b_id);

CREATE TABLE IF NOT EXISTS messages (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  from_id    INTEGER NOT NULL,
  to_id      INTEGER NOT NULL,
  body       TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  read_at    INTEGER
);
CREATE INDEX IF NOT EXISTS messages_pair ON messages(from_id, to_id, id);
CREATE INDEX IF NOT EXISTS messages_to ON messages(to_id, read_at);

CREATE TABLE IF NOT EXISTS notifications (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL,
  kind       TEXT NOT NULL,              -- friend, chat, request, admin
  title      TEXT NOT NULL,
  body       TEXT NOT NULL DEFAULT '',
  link       TEXT NOT NULL DEFAULT '',   -- where tapping it goes, like #chat/5
  pinned     INTEGER NOT NULL DEFAULT 0, -- 1 = from an admin, can't be dismissed
  created_at INTEGER NOT NULL,
  read_at    INTEGER
);
CREATE INDEX IF NOT EXISTS notifications_account ON notifications(account_id, id);

-- Buddies (Special and Admin accounts). The Worker also creates these on its own.
CREATE TABLE IF NOT EXISTS buddy_settings (
  account_id INTEGER PRIMARY KEY,
  data       TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS buddy_sheets (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL,
  name       TEXT NOT NULL,
  image      TEXT NOT NULL,
  meta       TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS buddy_sheets_account ON buddy_sheets(account_id);
CREATE TABLE IF NOT EXISTS buddy_shares (
  code       TEXT PRIMARY KEY,
  account_id INTEGER NOT NULL,
  sheet_id   INTEGER NOT NULL,
  name       TEXT NOT NULL,
  image      TEXT NOT NULL,
  meta       TEXT NOT NULL DEFAULT '{}',
  adds       INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS buddy_shares_sheet ON buddy_shares(sheet_id);

-- Game categories (made by the Worker itself too, see src/categories.js)
CREATE TABLE IF NOT EXISTS game_categories (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  name            TEXT NOT NULL,
  emoji           TEXT NOT NULL DEFAULT '',
  blocked_default INTEGER NOT NULL DEFAULT 0,
  sort            INTEGER NOT NULL DEFAULT 0,
  created_at      INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS game_category_games (
  category_id INTEGER NOT NULL,
  game_path   TEXT NOT NULL,
  PRIMARY KEY (category_id, game_path)
);
CREATE INDEX IF NOT EXISTS game_category_games_path ON game_category_games(game_path);
CREATE TABLE IF NOT EXISTS game_category_access (
  account_id  INTEGER NOT NULL,
  category_id INTEGER NOT NULL,
  mode        TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (account_id, category_id)
);
