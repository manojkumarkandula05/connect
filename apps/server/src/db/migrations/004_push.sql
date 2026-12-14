-- Web Push subscriptions (one per device). Pushes carry no message content.
CREATE TABLE push_subscriptions (
  device_id   uuid PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
  endpoint    text NOT NULL,
  p256dh      text NOT NULL,
  auth        text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
