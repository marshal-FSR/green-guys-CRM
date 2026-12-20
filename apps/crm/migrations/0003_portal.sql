-- Customer page upgrade: an upgrades menu from the price book, thumbs up/down on visits, referrals from the customer page.
ALTER TABLE price_book_items ADD COLUMN show_on_portal INTEGER NOT NULL DEFAULT 1;
ALTER TABLE price_book_items ADD COLUMN blurb TEXT;
ALTER TABLE visits ADD COLUMN rating INTEGER;
ALTER TABLE visits ADD COLUMN rating_note TEXT;
ALTER TABLE referrals ADD COLUMN referred_phone TEXT;
ALTER TABLE referrals ADD COLUMN source TEXT NOT NULL DEFAULT 'owner';
UPDATE price_book_items SET show_on_portal = 0 WHERE name = 'General labor';
