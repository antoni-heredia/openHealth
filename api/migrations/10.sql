-- 10: when the person says they fell asleep and woke up (core/sleep.ts OwnTimes), over what the band and the pulse say.
ALTER TABLE sleeps ADD COLUMN own_start INTEGER;
ALTER TABLE sleeps ADD COLUMN own_end INTEGER;
