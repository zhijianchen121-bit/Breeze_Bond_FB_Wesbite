CREATE TABLE preview_deposit_quotes (
  id TEXT PRIMARY KEY,
  payer_hash TEXT NOT NULL,
  selection TEXT NOT NULL,
  discount INTEGER NOT NULL,
  preferred_day TEXT NOT NULL,
  created INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  simulated INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_preview_deposit_created ON preview_deposit_quotes(created);
