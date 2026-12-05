-- Existing discounts keep their recorded value without being assigned a new code.
ALTER TABLE preview_deposit_quotes ADD COLUMN promo_code TEXT NOT NULL DEFAULT '';
