-- Profile photos: a small JPEG/PNG/WebP chosen by the user, shown to others according to privacy.profilePhoto.
ALTER TABLE users ADD COLUMN avatar bytea;
ALTER TABLE users ADD COLUMN avatar_mime text;
ALTER TABLE users ADD COLUMN avatar_updated_at timestamptz;
