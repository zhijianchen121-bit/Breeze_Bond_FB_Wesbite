CREATE TABLE bookings (
  ref TEXT PRIMARY KEY,
  retry_hash TEXT NOT NULL UNIQUE,
  source_hash TEXT NOT NULL,
  created INTEGER NOT NULL,
  details TEXT NOT NULL,
  setup TEXT,
  status TEXT NOT NULL DEFAULT 'pending_card'
);
CREATE INDEX booking_rate ON bookings(source_hash,created);
