-- 3: the method body composition is worked out with from the scale's impedance (core/body.ts).
ALTER TABLE profiles ADD COLUMN composition_method TEXT NOT NULL DEFAULT 'xiaomi'
  CHECK (composition_method IN ('xiaomi', 'wu2015', 'sun2003'));
