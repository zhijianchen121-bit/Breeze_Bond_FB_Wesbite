ALTER TABLE preview_deposit_quotes ADD COLUMN checkout_started INTEGER;
ALTER TABLE preview_deposit_quotes ADD COLUMN checkout_attempt INTEGER NOT NULL DEFAULT 0;
ALTER TABLE preview_deposit_quotes ADD COLUMN checkout_session TEXT;
ALTER TABLE preview_deposit_quotes ADD COLUMN paid_intent TEXT;
CREATE UNIQUE INDEX deposit_session_unique ON preview_deposit_quotes(checkout_session);
CREATE UNIQUE INDEX deposit_intent_unique ON preview_deposit_quotes(paid_intent);
