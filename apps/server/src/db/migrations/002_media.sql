-- Encrypted attachments. The server stores ciphertext chunks in a blob store
-- and only this bookkeeping in Postgres. Keys never reach the server.

CREATE TABLE media_uploads (
  id             uuid PRIMARY KEY,
  owner_user_id  uuid NOT NULL,                  -- no FK: blobs must be removed by the sweeper first
  size           bigint NOT NULL,                -- declared total ciphertext bytes
  chunk_count    integer NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  completed_at   timestamptz,
  expires_at     timestamptz NOT NULL
);
CREATE INDEX media_uploads_owner ON media_uploads (owner_user_id);
CREATE INDEX media_uploads_expiry ON media_uploads (expires_at);

CREATE TABLE media_chunks (
  media_id  uuid NOT NULL REFERENCES media_uploads(id) ON DELETE CASCADE,
  idx       integer NOT NULL,
  size      integer NOT NULL,
  sha256    text NOT NULL,                       -- of the ciphertext chunk, verified on upload
  PRIMARY KEY (media_id, idx)
);
