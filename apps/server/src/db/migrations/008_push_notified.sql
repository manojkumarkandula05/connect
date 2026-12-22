-- Which messages each device was notified about, so the notification can be cleared once the message has been
-- read on any of the user's devices. Holds only message ids, never content.
CREATE TABLE push_notified (
  device_id  uuid NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  message_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (device_id, message_id)
);
