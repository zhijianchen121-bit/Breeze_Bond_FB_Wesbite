ALTER TABLE preview_deposit_quotes ADD COLUMN booking_details TEXT;
ALTER TABLE preview_deposit_quotes ADD COLUMN mail_claim TEXT;
ALTER TABLE preview_deposit_quotes ADD COLUMN mail_until INTEGER NOT NULL DEFAULT 0;
ALTER TABLE preview_deposit_quotes ADD COLUMN mail_sent INTEGER;
ALTER TABLE preview_deposit_quotes ADD COLUMN mail_checked INTEGER NOT NULL DEFAULT 0;
ALTER TABLE preview_deposit_quotes ADD COLUMN mail_snapshot TEXT;
CREATE INDEX pending_mail ON preview_deposit_quotes(mail_sent, mail_checked) WHERE checkout_session IS NOT NULL;
CREATE TABLE booking_webhook (id INTEGER PRIMARY KEY, endpoint TEXT NOT NULL, signing_key TEXT NOT NULL);
