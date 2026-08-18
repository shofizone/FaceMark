-- Integrity constraints and least-privilege grants.
--
-- ⚠️  TWO REVIEWERS REQUIRED for any change to the audit_logs section of this file.
--     ADR-0008. The audit log is the artifact that makes every integrity claim in this
--     system checkable; an audit log the application can rewrite proves nothing.
--
-- Everything here encodes a decision recorded in docs/adr/. None of it is preference.

-- ===========================================================================
-- 1. CHECK constraints
-- ===========================================================================

-- A SUPER_ADMIN is global and has no institution; everyone else must have one.
-- "The service layer always sets it" is exactly the assumption a data import breaks.
ALTER TABLE "users" ADD CONSTRAINT "users_institution_scope_ck" CHECK (
  (role = 'SUPER_ADMIN' AND institution_id IS NULL)
  OR (role <> 'SUPER_ADMIN' AND institution_id IS NOT NULL)
);

-- ADR-0009 + development plan §4: decision_source and confidence are the integrity
-- backbone of an attendance record. Never nullable-by-accident.
--
--   * an automatic match must carry the confidence that produced it — a record
--     claiming AUTO_MATCH with no score cannot be audited or disputed
--   * every human decision must NOT carry one, because a confidence on a
--     teacher-made record invites reading it as if the machine decided
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_confidence_ck" CHECK (
  (decision_source = 'AUTO_MATCH' AND confidence IS NOT NULL)
  OR (decision_source <> 'AUTO_MATCH' AND confidence IS NULL)
);

-- An absence is always a human decision (ADR-0009). If this ever fails, something is
-- writing absences from the matching pipeline, which is the bug this project most
-- needs to not have.
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_absent_is_human_ck" CHECK (
  status <> 'ABSENT' OR decision_source IN ('TEACHER_CONFIRMED_ABSENT', 'TEACHER_OVERRIDE')
);

ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_confidence_range_ck" CHECK (
  confidence IS NULL OR (confidence >= -1 AND confidence <= 1)
);

-- Store each lookalike pair once, in a canonical order. Without this the same pair can
-- be inserted in both orders and a lookup by (a,b) finds only half of them — meaning a
-- student who should always be confirmed silently is not.
ALTER TABLE "lookalike_flags" ADD CONSTRAINT "lookalike_ordered_pair_ck" CHECK (student_a < student_b);

-- ADR-0005: dimensionality and dtype are properties of the model version. Guard the
-- vector blob against a truncated or mis-typed write, which would otherwise surface as
-- a mysterious accuracy problem rather than an error.
ALTER TABLE "face_templates" ADD CONSTRAINT "face_templates_dim_ck" CHECK (dim > 0);
ALTER TABLE "face_templates" ADD CONSTRAINT "face_templates_dtype_ck" CHECK (dtype IN ('float32', 'float16', 'int8'));
ALTER TABLE "face_templates" ADD CONSTRAINT "face_templates_vector_size_ck" CHECK (
  octet_length(vector) = dim * CASE dtype
    WHEN 'float32' THEN 4
    WHEN 'float16' THEN 2
    WHEN 'int8'    THEN 1
  END
);

-- A session cannot close before it opened.
ALTER TABLE "class_sessions" ADD CONSTRAINT "class_sessions_close_after_open_ck" CHECK (
  closed_at IS NULL OR closed_at >= opened_at
);

-- Review gap G5: the clock triple must be complete. A partially-recorded offset is
-- worse than none, because it looks like evidence.
ALTER TABLE "class_sessions" ADD CONSTRAINT "class_sessions_offset_age_ck" CHECK (offset_age_ms >= 0);

-- ===========================================================================
-- 2. gallery_mutations — the consent-revocation propagation log
-- ===========================================================================
-- Review gap G3. Deleting a tombstone reintroduces exactly the bug the table exists to
-- prevent: an offline device never learns a template was revoked.
--
-- Deliberately NOT enforced with a delete trigger, unlike audit_logs — sections cascade
-- to their mutations, and a trigger would block legitimate section deletion. The
-- control is the absent DELETE grant in section 4. Retention pruning, when it is
-- needed, is a maintenance-role job, not something the application may do.

COMMENT ON TABLE "gallery_mutations" IS
  'Append-only per-section gallery change log. The application role has no DELETE. '
  'Deleting rows here breaks consent-revocation propagation to offline devices (G3).';

-- ===========================================================================
-- 3. audit_logs — append-only  ⚠️ TWO REVIEWERS (ADR-0008)
-- ===========================================================================

CREATE OR REPLACE FUNCTION audit_logs_deny_mutation() RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION
    'audit_logs is append-only (ADR-0008): % denied on row id=%',
    TG_OP, COALESCE(OLD.id, NEW.id)
    USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;

-- Second layer of defence. The grants in section 4 are the primary control; this
-- trigger is what survives a careless future migration that re-grants UPDATE.
CREATE TRIGGER audit_logs_no_update
  BEFORE UPDATE ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION audit_logs_deny_mutation();

CREATE TRIGGER audit_logs_no_delete
  BEFORE DELETE ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION audit_logs_deny_mutation();

-- TRUNCATE bypasses row-level triggers entirely, so it needs its own statement-level one.
CREATE OR REPLACE FUNCTION audit_logs_deny_truncate() RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only (ADR-0008): TRUNCATE denied'
    USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_logs_no_truncate
  BEFORE TRUNCATE ON "audit_logs"
  FOR EACH STATEMENT EXECUTE FUNCTION audit_logs_deny_truncate();

COMMENT ON TABLE "audit_logs" IS
  'APPEND-ONLY (ADR-0008). Application role holds INSERT+SELECT only; triggers deny '
  'UPDATE/DELETE/TRUNCATE as a second layer. Two reviewers for any change to these grants.';

-- ===========================================================================
-- 4. Least-privilege application role
-- ===========================================================================
-- The migration role owns the schema. The application connects as facemark_app, which
-- can do its job and nothing more. Untested permissions are assumed permissions, so
-- test/audit-log-append-only.spec.ts asserts every claim made here.

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'facemark_app') THEN
    -- Development password. Production provisions this role out-of-band with a real
    -- secret; the application never sees the owner credentials.
    CREATE ROLE facemark_app LOGIN PASSWORD 'facemark_app';
  END IF;
END
$$;

-- GRANT CONNECT takes a literal database name, so the name has to be interpolated —
-- this migration must work against facemark, facemark_test, and CI's throwaway db alike.
DO $$
BEGIN
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO facemark_app', current_database());
END
$$;

GRANT USAGE ON SCHEMA public TO facemark_app;

-- Ordinary tables: full DML.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO facemark_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO facemark_app;

-- Then take back what the application must not have.
REVOKE UPDATE, DELETE, TRUNCATE ON "audit_logs" FROM facemark_app;
REVOKE UPDATE, DELETE, TRUNCATE ON "gallery_mutations" FROM facemark_app;

-- New tables added by future migrations inherit the permissive default, so a later
-- append-only table must repeat its own REVOKE. Called out because the failure is
-- silent.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO facemark_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO facemark_app;
