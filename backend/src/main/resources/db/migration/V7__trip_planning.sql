ALTER TABLE record DROP CONSTRAINT record_kind_check;
ALTER TABLE record DROP CONSTRAINT record_check;
ALTER TABLE record DROP CONSTRAINT currency_body;
ALTER TABLE record ADD CONSTRAINT record_kind_check CHECK(kind IN ('account','category','transaction','budget','settings','trip','participant','expense','settlement','plan'));
ALTER TABLE record ADD CONSTRAINT record_scope_check CHECK ((kind IN ('participant','expense','settlement','plan')) = (trip_id IS NOT NULL));
ALTER TABLE record ADD CONSTRAINT currency_body CHECK (kind IN ('category','participant','plan') OR (body ? 'currency' AND (body->>'currency') ~ '^[A-Z]{3}$'));
CREATE TABLE trip_attachment (
 id UUID PRIMARY KEY, plan_id UUID NOT NULL REFERENCES record(id),
 trip_id UUID NOT NULL REFERENCES record(id), uploaded_by UUID NOT NULL REFERENCES app_user(id),
 name VARCHAR(120) NOT NULL, media_type VARCHAR(30) NOT NULL CHECK(media_type IN ('application/pdf','image/png','image/jpeg')),
 size INTEGER NOT NULL CHECK(size BETWEEN 1 AND 5242880), digest CHAR(64) NOT NULL,
 content BYTEA, deleted BOOLEAN NOT NULL DEFAULT false, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 CHECK ((deleted AND content IS NULL) OR (NOT deleted AND content IS NOT NULL AND octet_length(content)=size))
);
CREATE INDEX attachment_plan ON trip_attachment(plan_id);
CREATE INDEX attachment_trip ON trip_attachment(trip_id);
CREATE VIEW trip_plans AS SELECT * FROM record WHERE kind='plan';
