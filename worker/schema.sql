-- Un singur tabel pentru tot: încărcări, locații, date lunare, setări.
-- kind: session | location | month | ref
CREATE TABLE IF NOT EXISTS items (
  kind       TEXT    NOT NULL,
  id         TEXT    NOT NULL,
  data       TEXT,
  updated_at INTEGER NOT NULL,          -- ora modificării pe telefon (decide cine câștigă)
  deleted    INTEGER NOT NULL DEFAULT 0,
  server_ts  INTEGER NOT NULL,          -- ordinea pe server (pentru sincronizare)
  PRIMARY KEY (kind, id)
);
CREATE INDEX IF NOT EXISTS items_server_ts ON items (server_ts);
