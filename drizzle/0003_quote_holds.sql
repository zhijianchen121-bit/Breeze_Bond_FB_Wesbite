CREATE TABLE quote_bookings(hash TEXT PRIMARY KEY, created INTEGER NOT NULL, source TEXT NOT NULL, selection TEXT NOT NULL, details TEXT NOT NULL, amount INTEGER NOT NULL, summary TEXT NOT NULL);
CREATE INDEX quote_rate ON quote_bookings(source,created);
