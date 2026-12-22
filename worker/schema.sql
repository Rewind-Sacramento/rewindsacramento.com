-- Tables for the request system (Cloudflare D1). Email addresses are only ever kept here.
CREATE TABLE IF NOT EXISTS people (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  created INTEGER NOT NULL,
  last_confirm INTEGER NOT NULL DEFAULT 0,  -- when a confirmation email last went out
  last_match INTEGER NOT NULL DEFAULT 0     -- when a "we may have found" email was last tried
);
CREATE TABLE IF NOT EXISTS requests (
  id TEXT PRIMARY KEY,
  person TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  want TEXT NOT NULL,
  station TEXT NOT NULL DEFAULT '',
  year_from INTEGER,
  year_to INTEGER,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'open')),
  created INTEGER NOT NULL,
  confirmed INTEGER,
  emails INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS requests_person ON requests(person);
-- One row per request and tape, so nobody is told about the same tape twice.
CREATE TABLE IF NOT EXISTS sends (
  request TEXT NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
  ia TEXT NOT NULL,
  tape TEXT NOT NULL,
  title TEXT NOT NULL,
  youtube TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'queued' CHECK (state IN ('queued', 'sending', 'sent', 'failed')),
  tries INTEGER NOT NULL DEFAULT 0,
  at INTEGER NOT NULL,
  PRIMARY KEY (request, ia)
);
CREATE INDEX IF NOT EXISTS sends_state ON sends(state);
CREATE TABLE IF NOT EXISTS counters (day TEXT NOT NULL, kind TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, kind));
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
