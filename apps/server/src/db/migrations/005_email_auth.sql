-- Email sign-in replaces phone OTP. Phone numbers become optional, self-declared profile fields
-- used only so people can be found by number (they are not verified).

-- email: lower-cased; NULL only for legacy phone-only accounts.
-- password_hash: scrypt$N$r$p$salt$hash (never the password itself).
ALTER TABLE users ADD COLUMN email text;
ALTER TABLE users ADD COLUMN email_verified_at timestamptz;
ALTER TABLE users ADD COLUMN password_hash text;
ALTER TABLE users ADD COLUMN password_changed_at timestamptz;
ALTER TABLE users ALTER COLUMN phone DROP NOT NULL;
CREATE UNIQUE INDEX users_email_key ON users (email);

-- One pending emailed code per (address, purpose). Only an HMAC of the code is stored:
-- HMAC-SHA256(pepper, purpose:email:code). password_hash holds the chosen password (already hashed) during sign-up.
CREATE TABLE email_challenges (
  email         text NOT NULL,
  purpose       text NOT NULL CHECK (purpose IN ('signup', 'login', 'reset')),
  code_hash     text NOT NULL,
  password_hash text,
  expires_at    timestamptz NOT NULL,
  attempts      int NOT NULL DEFAULT 0,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (email, purpose)
);

DROP TABLE IF EXISTS otp_challenges;
