-- 5: total energy (basal + active) of a day and of a session when an app saved it, and the profile's day without
-- exercise for the estimate when none did (core/energy.ts).
ALTER TABLE daily_activity ADD COLUMN total_kcal INTEGER;
ALTER TABLE sessions ADD COLUMN total_kcal REAL;
ALTER TABLE profiles ADD COLUMN activity_level TEXT CHECK (activity_level IN ('sedentary', 'light', 'active', 'heavy'));
