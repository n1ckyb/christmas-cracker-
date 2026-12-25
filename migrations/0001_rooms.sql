CREATE TABLE IF NOT EXISTS rooms (
  code TEXT PRIMARY KEY NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  round_id TEXT NOT NULL,
  phase TEXT NOT NULL CHECK (phase IN ('waiting', 'ready', 'countdown', 'result')),
  token0 TEXT NOT NULL,
  token1 TEXT,
  ready0 INTEGER NOT NULL DEFAULT 0 CHECK (ready0 IN (0, 1)),
  ready1 INTEGER NOT NULL DEFAULT 0 CHECK (ready1 IN (0, 1)),
  seen0 INTEGER NOT NULL,
  seen1 INTEGER NOT NULL DEFAULT 0,
  pull_at INTEGER,
  snap_at INTEGER,
  event0_id TEXT,
  event1_id TEXT,
  reaction0 INTEGER,
  reaction1 INTEGER,
  result_json TEXT
);

--> statement-breakpoint
CREATE INDEX IF NOT EXISTS rooms_expiry ON rooms (expires_at);
