import { useState, useEffect, useCallback } from 'react';
import { Platform } from 'react-native';
import { supabase } from '../lib/supabaseClient';
import { useAuth } from './useAuth';
import { aesEncrypt as encrypt, aesDecrypt as decrypt } from '../lib/crypto';

export type LLMProvider = 'anthropic' | 'openai' | 'gemini';

export interface ApiKeys {
  anthropic: string;
  openai:    string;
  gemini:    string;
}

/**
 * Hook para manejar las API keys del usuario (plan BYO).
 * Se guardan cifradas en Supabase tabla `profiles` (columnas *_api_key_enc).
 */
export function useApiKeys() {
  const { user } = useAuth();
  const [keys, setKeys] = useState<ApiKeys>({ anthropic: '', openai: '', gemini: '' });
  const [loading, setLoading] = useState(true);

  // Cargar keys al iniciar
  useEffect(() => {
    if (!user) { setKeys({ anthropic: '', openai: '', gemini: '' }); setLoading(false); return; }

    async function load() {
      const { data } = await supabase
        .from('profiles')
        .select('anthropic_api_key_enc, openai_api_key_enc, gemini_api_key_enc')
        .eq('id', user!.id)
        .single();

      if (!data) { setLoading(false); return; }

      const [anthropic, openai, gemini] = await Promise.all([
        decrypt(data.anthropic_api_key_enc ?? '', user!.id),
        decrypt(data.openai_api_key_enc ?? '', user!.id),
        decrypt(data.gemini_api_key_enc ?? '', user!.id),
      ]);

      setKeys({ anthropic, openai, gemini });
      setLoading(false);
    }

    load();
  }, [user?.id]);

  const saveKeys = useCallback(async (newKeys: ApiKeys) => {
    if (!user) return;

    const [anthropicEnc, openaiEnc, geminiEnc] = await Promise.all([
      encrypt(newKeys.anthropic, user.id),
      encrypt(newKeys.openai, user.id),
      encrypt(newKeys.gemini, user.id),
    ]);

    await supabase.from('profiles').update({
      anthropic_api_key_enc: anthropicEnc || null,
      openai_api_key_enc:    openaiEnc || null,
      gemini_api_key_enc:    geminiEnc || null,
      updated_at:            new Date().toISOString(),
    }).eq('id', user.id);

    setKeys(newKeys);
  }, [user]);

  // Obtener la key para un provider específico (para enviar al coach)
  const getKey = useCallback((provider: LLMProvider): string => {
    return keys[provider];
  }, [keys]);

  return { keys, loading, saveKeys, getKey };
}
