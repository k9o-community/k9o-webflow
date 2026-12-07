-- k9o-webflow — initial schema migration.

CREATE TABLE webflow_form_submissions (
  id              BIGSERIAL PRIMARY KEY,
  event_id        TEXT NOT NULL UNIQUE,
  site_id         TEXT NOT NULL,
  form_id         TEXT NOT NULL,
  form_name       TEXT NOT NULL,
  submitted_at    TIMESTAMPTZ NOT NULL,
  submitter_email TEXT,
  data            JSONB,
  received_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at    TIMESTAMPTZ
);
CREATE INDEX idx_webflow_form_subs_form ON webflow_form_submissions (form_id);
CREATE INDEX idx_webflow_form_subs_unprocessed
  ON webflow_form_submissions (received_at) WHERE processed_at IS NULL;
