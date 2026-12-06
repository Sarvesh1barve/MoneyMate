CREATE TABLE auth_rate_limit (
 bucket_hash CHAR(64) PRIMARY KEY,
 window_start TIMESTAMPTZ NOT NULL,
 attempts BIGINT NOT NULL CHECK (attempts > 0)
);

CREATE INDEX auth_rate_limit_window ON auth_rate_limit(window_start);
