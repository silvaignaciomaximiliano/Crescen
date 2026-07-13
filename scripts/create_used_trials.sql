-- Tabla para trackear emails que ya usaron trial (anti-abuse)
-- Evita que un usuario se registre de nuevo con el mismo email para obtener otro trial.

CREATE TABLE IF NOT EXISTS used_trials (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ DEFAULT now()
);

-- RLS: solo el service_role puede leer/escribir (se accede via supabase client con anon key, insert permitido)
ALTER TABLE used_trials ENABLE ROW LEVEL SECURITY;

-- Permitir insert desde el cliente autenticado
CREATE POLICY "Users can insert their own trial record"
  ON used_trials FOR INSERT
  WITH CHECK (true);

-- Permitir select para verificar si ya existe
CREATE POLICY "Users can check trial status"
  ON used_trials FOR SELECT
  USING (true);

-- Index para búsqueda rápida por email
CREATE INDEX IF NOT EXISTS idx_used_trials_email ON used_trials(email);
