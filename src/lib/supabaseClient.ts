import 'react-native-url-polyfill/auto';
import { createClient } from '@supabase/supabase-js';
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

export const SUPABASE_URL  = 'https://fwjuueqfycfvitunesto.supabase.co';
export const SUPABASE_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZ3anV1ZXFmeWNmdml0dW5lc3RvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODA4ODAwOTksImV4cCI6MjA5NjQ1NjA5OX0.DWdgDV6HLVoTdLtc1G7Rl4ulQRsuMOhMW81R-bI5ZL0';

// Storage adapter for native — persists auth tokens in SecureStore
const nativeStorage = {
  getItem: async (key: string) => {
    try { return await SecureStore.getItemAsync(key); } catch { return null; }
  },
  setItem: async (key: string, value: string) => {
    try { await SecureStore.setItemAsync(key, value); } catch {}
  },
  removeItem: async (key: string) => {
    try { await SecureStore.deleteItemAsync(key); } catch {}
  },
};

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON, {
  auth: {
    persistSession:    true,
    autoRefreshToken:  true,
    detectSessionInUrl: Platform.OS === 'web',
    storage: Platform.OS === 'web' ? undefined : nativeStorage,
  },
});
