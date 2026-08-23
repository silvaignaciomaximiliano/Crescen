/**
 * Test: does signInWithPassword on success/failure affect the existing session?
 * 
 * Run: node --experimental-vm-modules scripts/test-signin-session.mjs
 * Requires: SUPABASE_URL, SUPABASE_ANON, TEST_EMAIL, TEST_PASSWORD env vars
 *           or hardcoded below for the test.
 */
import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://fwjuueqfycfvitunesto.supabase.co';
const SUPABASE_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZ3anV1ZXFmeWNmdml0dW5lc3RvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODA4ODAwOTksImV4cCI6MjA5NjQ1NjA5OX0.DWdgDV6HLVoTdLtc1G7Rl4ulQRsuMOhMW81R-bI5ZL0';

// Test account — replace with a real test account
const TEST_EMAIL = process.env.TEST_EMAIL || 'test@crescen.app';
const TEST_PASSWORD = process.env.TEST_PASSWORD || 'testpass123';
const WRONG_PASSWORD = 'totally_wrong_password_xyz';

const supabase = createClient(SUPABASE_URL, SUPABASE_ANON, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});

const events = [];
supabase.auth.onAuthStateChange((event, session) => {
  events.push({ event, userId: session?.user?.id ?? null, time: new Date().toISOString() });
  console.log(`  [onAuthStateChange] event=${event} userId=${session?.user?.id ?? 'null'}`);
});

async function run() {
  console.log('\n=== 1. Sign in to establish session ===');
  const { data: signInData, error: signInErr } = await supabase.auth.signInWithPassword({
    email: TEST_EMAIL,
    password: TEST_PASSWORD,
  });
  if (signInErr) {
    console.error('CANNOT PROCEED: initial sign-in failed:', signInErr.message);
    process.exit(1);
  }
  const sessionBefore = await supabase.auth.getSession();
  const userIdBefore = sessionBefore.data.session?.user?.id;
  const accessTokenBefore = sessionBefore.data.session?.access_token;
  console.log(`  Session established. userId=${userIdBefore}`);
  console.log(`  access_token prefix: ${accessTokenBefore?.slice(0, 20)}...`);
  events.length = 0; // clear initial events

  console.log('\n=== 2. Test FAILED signInWithPassword (wrong password) ===');
  const { data: failData, error: failErr } = await supabase.auth.signInWithPassword({
    email: TEST_EMAIL,
    password: WRONG_PASSWORD,
  });
  console.log(`  error: ${failErr?.message ?? 'none'}`);
  console.log(`  data.session: ${failData?.session ? 'exists' : 'null'}`);
  
  const sessionAfterFail = await supabase.auth.getSession();
  const userIdAfterFail = sessionAfterFail.data.session?.user?.id;
  const accessTokenAfterFail = sessionAfterFail.data.session?.access_token;
  console.log(`  Session after fail: userId=${userIdAfterFail ?? 'NULL (LOST!)'}`);
  console.log(`  access_token same? ${accessTokenBefore === accessTokenAfterFail}`);
  console.log(`  events emitted during fail: ${events.length}`);
  events.forEach(e => console.log(`    ${e.event} userId=${e.userId}`));

  const sessionSurvived = !!userIdAfterFail && userIdAfterFail === userIdBefore;
  console.log(`\n  >>> SESSION SURVIVED FAILED ATTEMPT: ${sessionSurvived} <<<`);
  events.length = 0;

  console.log('\n=== 3. Test SUCCESSFUL signInWithPassword (correct password, same account) ===');
  const { data: okData, error: okErr } = await supabase.auth.signInWithPassword({
    email: TEST_EMAIL,
    password: TEST_PASSWORD,
  });
  console.log(`  error: ${okErr?.message ?? 'none'}`);

  const sessionAfterOk = await supabase.auth.getSession();
  const userIdAfterOk = sessionAfterOk.data.session?.user?.id;
  const accessTokenAfterOk = sessionAfterOk.data.session?.access_token;
  console.log(`  Session after success: userId=${userIdAfterOk}`);
  console.log(`  userId same? ${userIdBefore === userIdAfterOk}`);
  console.log(`  access_token same? ${accessTokenBefore === accessTokenAfterOk}`);
  console.log(`  events emitted during success: ${events.length}`);
  events.forEach(e => console.log(`    ${e.event} userId=${e.userId}`));

  console.log('\n=== SUMMARY ===');
  console.log(`  Failed attempt preserves session: ${sessionSurvived}`);
  console.log(`  Successful attempt same userId: ${userIdBefore === userIdAfterOk}`);
  console.log(`  Successful attempt new token: ${accessTokenBefore !== accessTokenAfterOk}`);
  
  await supabase.auth.signOut();
}

run().catch(console.error);
