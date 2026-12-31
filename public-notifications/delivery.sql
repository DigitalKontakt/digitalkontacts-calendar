-- Apply ONLY after schema.sql to the future isolated public-development D1.
CREATE TABLE IF NOT EXISTS device_delivery (
  device_id TEXT PRIMARY KEY REFERENCES enrollment_devices(id) ON DELETE CASCADE,
  proof_hash TEXT,
  proof_expires INTEGER NOT NULL DEFAULT 0,
  proof_after INTEGER NOT NULL DEFAULT 0,
  verified_at INTEGER,
  revision INTEGER NOT NULL DEFAULT 0,
  mutation_id TEXT,
  schedule_window INTEGER NOT NULL DEFAULT 0,
  schedule_count INTEGER NOT NULL DEFAULT 0,
  schedule_after INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS public_reminders (
  device_id TEXT NOT NULL REFERENCES enrollment_devices(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  due_at INTEGER NOT NULL,
  next_attempt_at INTEGER NOT NULL,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  lease TEXT,
  lease_until INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','sent','failed')),
  PRIMARY KEY(device_id,id)
);
CREATE INDEX IF NOT EXISTS public_reminders_due ON public_reminders(state,next_attempt_at,lease_until);
-- Only hashed endpoint and random attempt ID; no payload, calendar or credentials.
CREATE TABLE IF NOT EXISTS push_attempts (
  id TEXT PRIMARY KEY,
  endpoint_hash TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('proof','reminder')),
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS push_attempts_time ON push_attempts(at);
CREATE INDEX IF NOT EXISTS push_attempts_endpoint ON push_attempts(endpoint_hash,at);
CREATE TRIGGER IF NOT EXISTS push_attempts_prune AFTER INSERT ON push_attempts
BEGIN
  DELETE FROM push_attempts WHERE at < NEW.at - 86400000;
END;
CREATE TRIGGER IF NOT EXISTS public_delivery_revoke AFTER UPDATE OF token_hash ON enrollment_devices
WHEN NEW.token_hash IS NULL
BEGIN
  DELETE FROM public_reminders WHERE device_id=NEW.id;
  DELETE FROM device_delivery WHERE device_id=NEW.id;
END;
