-- Fix: columns weight, height, prot_kg must support decimals
-- Run in Supabase SQL Editor

-- weight: 73.4 kg (needs decimals)
ALTER TABLE profiles ALTER COLUMN weight TYPE numeric(5,1) USING weight::numeric(5,1);

-- height: 175.5 cm (usually integer but support decimals just in case)
ALTER TABLE profiles ALTER COLUMN height TYPE numeric(5,1) USING height::numeric(5,1);

-- prot_kg: 2.2 g/kg (needs decimals)
ALTER TABLE profiles ALTER COLUMN prot_kg TYPE numeric(3,1) USING prot_kg::numeric(3,1);
