-- Add optional notes column to accounts (e.g. card last-4 digits, statement date).
ALTER TABLE accounts ADD COLUMN notes TEXT;
