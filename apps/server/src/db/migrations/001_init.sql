-- CONNECT initial schema.
-- The server stores NO message plaintext and NO private keys. Envelopes hold
-- Signal ciphertext addressed to a single device and are deleted on ack.

CREATE TABLE users (
  id            uuid PRIMARY KEY,
  phone         text NOT NULL UNIQUE,              -- E.164
  display_name  text,
  about         text,
  privacy       jsonb NOT NULL DEFAULT '{"lastSeen":"everyone","online":"everyone","profilePhoto":"everyone","readReceipts":true,"typingIndicators":true,"whoCanContact":"everyone"}',
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz
);

CREATE TABLE devices (
  id               uuid PRIMARY KEY,
  user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name             text NOT NULL,
  platform         text NOT NULL,
  registration_id  integer NOT NULL,
  identity_key     text NOT NULL,                   -- public key only
  created_at       timestamptz NOT NULL DEFAULT now(),
  last_seen_at     timestamptz,
  revoked_at       timestamptz
);
CREATE INDEX devices_user_active ON devices (user_id) WHERE revoked_at IS NULL;

CREATE TABLE signed_prekeys (
  device_id   uuid PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
  key_id      integer NOT NULL,
  public_key  text NOT NULL,
  signature   text NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE one_time_prekeys (
  device_id   uuid NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  key_id      integer NOT NULL,
  public_key  text NOT NULL,
  PRIMARY KEY (device_id, key_id)
);

CREATE TABLE refresh_tokens (
  id           uuid PRIMARY KEY,
  device_id    uuid NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  family_id    uuid NOT NULL,
  token_hash   text NOT NULL UNIQUE,              -- SHA-256 of the token; the token itself is never stored
  expires_at   timestamptz NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  used_at      timestamptz,
  revoked_at   timestamptz
);
CREATE INDEX refresh_tokens_device ON refresh_tokens (device_id);

CREATE TABLE otp_challenges (
  phone       text PRIMARY KEY,
  code_hash   text,                                -- HMAC-SHA256(pepper, phone:code); NULL when the provider holds the code
  expires_at  timestamptz NOT NULL,
  attempts    integer NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE envelopes (
  id                   uuid PRIMARY KEY,
  recipient_device_id  uuid NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  recipient_user_id    uuid NOT NULL,
  sender_user_id       uuid NOT NULL,
  sender_device_id     uuid NOT NULL,
  message_id           uuid NOT NULL,
  type                 smallint NOT NULL,
  body                 text NOT NULL,              -- Signal ciphertext (base64)
  priority             text NOT NULL DEFAULT 'normal',
  created_at           timestamptz NOT NULL DEFAULT now(),
  expires_at           timestamptz NOT NULL
);
CREATE INDEX envelopes_recipient ON envelopes (recipient_device_id, created_at);
CREATE INDEX envelopes_expiry ON envelopes (expires_at);

CREATE TABLE message_dedup (
  sender_device_id  uuid NOT NULL,
  message_id        uuid NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (sender_device_id, message_id)
);

CREATE TABLE blocks (
  user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_user_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, blocked_user_id)
);

-- Security audit trail. Never contains message content, OTPs or tokens.
CREATE TABLE audit_log (
  id          bigserial PRIMARY KEY,
  user_id     uuid,
  device_id   uuid,
  action      text NOT NULL,
  ip          text,
  meta        jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_log_user ON audit_log (user_id, created_at);
