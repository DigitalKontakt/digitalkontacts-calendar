-- Separate future database only: do not apply to the private pilot.
-- No calendar entries, user identifiers, raw bearer credentials or raw challenges.
CREATE TABLE IF NOT EXISTS enrollment_devices (
  id TEXT PRIMARY KEY,
  token_hash TEXT UNIQUE,
  endpoint TEXT UNIQUE,
  p256dh TEXT,
  auth TEXT,
  proof_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  CHECK ((token_hash IS NULL AND endpoint IS NULL AND p256dh IS NULL AND auth IS NULL)
      OR (token_hash IS NOT NULL AND endpoint IS NOT NULL AND p256dh IS NOT NULL AND auth IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS enrollment_created ON enrollment_devices(created_at);
CREATE TRIGGER IF NOT EXISTS enrollment_prune AFTER INSERT ON enrollment_devices
BEGIN
  DELETE FROM enrollment_devices WHERE token_hash IS NULL AND created_at < NEW.created_at - 86400000;
END;
