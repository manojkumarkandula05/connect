-- Delivery/read receipts ("ticks") waiting for each of the sender's devices. A phone whose app is in the
-- background misses live socket events, so receipts are also kept here and handed over when it reconnects.
-- Holds only message ids and a status, never message content.
CREATE TABLE receipt_queue (
  id         bigserial PRIMARY KEY,
  device_id  uuid NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  payload    jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX receipt_queue_device ON receipt_queue (device_id, id);
