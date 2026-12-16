CREATE TABLE IF NOT EXISTS auth_login_attempts (
  id BIGSERIAL PRIMARY KEY,
  email_hash CHAR(64) NOT NULL,
  ip_hash CHAR(64) NOT NULL,
  succeeded BOOLEAN NOT NULL DEFAULT FALSE,
  attempted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS auth_login_attempts_email_time_idx
  ON auth_login_attempts(email_hash, attempted_at DESC) WHERE succeeded=FALSE;
CREATE INDEX IF NOT EXISTS auth_login_attempts_ip_time_idx
  ON auth_login_attempts(ip_hash, attempted_at DESC) WHERE succeeded=FALSE;
CREATE INDEX IF NOT EXISTS auth_login_attempts_time_idx
  ON auth_login_attempts(attempted_at);
