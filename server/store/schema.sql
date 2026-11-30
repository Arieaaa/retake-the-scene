-- Review-only app schema DDL, matching the applied cloud migration (Retake app schema v1).
-- The platform manages function_backend private RLS. The migration subset rejects CHECK and
-- ON DELETE CASCADE, so value constraints and expiry cleanup are enforced by the Function;
-- every application read/write still includes the authenticated owner_hash.
CREATE TABLE app.retake_visitors (
  token_hash text PRIMARY KEY,
  expires_at bigint NOT NULL
);

CREATE TABLE app.retake_runs (
  id text PRIMARY KEY,
  owner_hash text NOT NULL REFERENCES app.retake_visitors (token_hash),
  create_key text NOT NULL,
  episode_id text NOT NULL,
  expires_at bigint NOT NULL,
  version bigint NOT NULL,
  state_version integer NOT NULL,
  document jsonb NOT NULL,
  UNIQUE (owner_hash, create_key)
);

CREATE INDEX retake_visitors_expires_at_idx ON app.retake_visitors (expires_at);
CREATE INDEX retake_runs_expires_at_idx ON app.retake_runs (expires_at);