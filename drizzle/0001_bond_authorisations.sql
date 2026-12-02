CREATE TABLE bond_authorisations (
  attempt_hash TEXT PRIMARY KEY,
  created INTEGER NOT NULL,
  source_hash TEXT NOT NULL,
  intent TEXT UNIQUE
);
CREATE INDEX bond_authorisations_source_created ON bond_authorisations(source_hash, created);
CREATE INDEX bond_authorisations_created ON bond_authorisations(created);
