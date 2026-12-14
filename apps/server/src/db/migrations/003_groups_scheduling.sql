-- Internet-only groups and scheduled / short-lived delivery.

CREATE TABLE groups (
  id          uuid PRIMARY KEY,
  name        text NOT NULL,
  created_by  uuid NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE group_members (
  group_id   uuid NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role       text NOT NULL DEFAULT 'member',
  joined_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (group_id, user_id)
);
CREATE INDEX group_members_user ON group_members (user_id);

-- Envelopes may be held until deliver_at (scheduled messages).
ALTER TABLE envelopes ADD COLUMN deliver_at timestamptz;
ALTER TABLE envelopes ADD COLUMN group_id uuid;
CREATE INDEX envelopes_due ON envelopes (deliver_at) WHERE deliver_at IS NOT NULL;
