-- 9: the cards of Today, their order and which are hidden (core/today.ts), as JSON { order, hidden }.
ALTER TABLE profiles ADD COLUMN today_cards TEXT;
