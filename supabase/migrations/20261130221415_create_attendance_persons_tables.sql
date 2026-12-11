
-- ── Table: people added manually for attendance (NOT technicians) ──────────
CREATE TABLE attendance_persons (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  phone       TEXT,
  created_at  TIMESTAMPTZ DEFAULT now()
);

-- ── Table: attendance log for those manual persons ─────────────────────────
CREATE TABLE attendance_persons_log (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  person_id       UUID NOT NULL REFERENCES attendance_persons(id) ON DELETE CASCADE,
  attendance_date DATE NOT NULL DEFAULT CURRENT_DATE,
  logged_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at      TIMESTAMPTZ DEFAULT now(),
  UNIQUE (person_id, attendance_date)
);

-- ── Indexes ────────────────────────────────────────────────────────────────
CREATE INDEX idx_attendance_persons_org
  ON attendance_persons(org_id);

CREATE INDEX idx_attendance_persons_log_org_date
  ON attendance_persons_log(org_id, attendance_date DESC);

CREATE INDEX idx_attendance_persons_log_person_date
  ON attendance_persons_log(person_id, attendance_date DESC);

-- ── RLS: attendance_persons ────────────────────────────────────────────────
ALTER TABLE attendance_persons ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Org members can view attendance_persons"
  ON attendance_persons FOR SELECT
  USING (org_id IN (
    SELECT org_id FROM memberships WHERE user_id = auth.uid()
  ));

CREATE POLICY "Admins can insert attendance_persons"
  ON attendance_persons FOR INSERT
  WITH CHECK (org_id IN (
    SELECT org_id FROM memberships
    WHERE user_id = auth.uid() AND role IN ('admin','owner')
  ));

CREATE POLICY "Admins can delete attendance_persons"
  ON attendance_persons FOR DELETE
  USING (org_id IN (
    SELECT org_id FROM memberships
    WHERE user_id = auth.uid() AND role IN ('admin','owner')
  ));

-- ── RLS: attendance_persons_log ────────────────────────────────────────────
ALTER TABLE attendance_persons_log ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Org members can view attendance_persons_log"
  ON attendance_persons_log FOR SELECT
  USING (org_id IN (
    SELECT org_id FROM memberships WHERE user_id = auth.uid()
  ));

CREATE POLICY "Admins can insert attendance_persons_log"
  ON attendance_persons_log FOR INSERT
  WITH CHECK (org_id IN (
    SELECT org_id FROM memberships
    WHERE user_id = auth.uid() AND role IN ('admin','owner')
  ));

CREATE POLICY "Admins can delete attendance_persons_log"
  ON attendance_persons_log FOR DELETE
  USING (org_id IN (
    SELECT org_id FROM memberships
    WHERE user_id = auth.uid() AND role IN ('admin','owner')
  ));
