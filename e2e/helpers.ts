import { Page } from '@playwright/test';
import { v4 as uuidv4 } from 'uuid';

const BASE_URL = 'http://localhost:8081';

/** Generate a random test email */
export function testEmail(): string {
  const id = uuidv4().slice(0, 8);
  return `test-${id}@crescen.app`;
}

/** Test password used for all test accounts */
export const TEST_PASSWORD = 'TestPass123!';

/**
 * Mock Whoop tokens in localStorage so onboarding sees wearable as connected.
 * Must be called BEFORE navigating to the app.
 */
export async function mockWhoopConnection(page: Page): Promise<void> {
  await page.goto(BASE_URL);
  await page.evaluate(() => {
    localStorage.setItem('whoop_tokens', JSON.stringify({
      accessToken: 'mock_access_token_for_testing',
      refreshToken: 'mock_refresh_token_for_testing',
      expiresAt: Date.now() + 3600000, // 1 hour from now
    }));
    localStorage.setItem('whoop_client_id', 'mock_client_id');
  });
}

/**
 * Register a new account via the auth screen.
 * With email confirmation disabled, user is logged in immediately after signup.
 */
export async function registerAccount(page: Page, email: string, password: string): Promise<void> {
  await page.goto(BASE_URL);
  // Wait for auth screen to load
  await page.waitForSelector('text=Crear cuenta', { timeout: 15000 });
  // Switch to register mode
  await page.getByText('Crear cuenta').click();
  // Fill email and password
  await page.getByPlaceholder('tu@email.com').fill(email);
  await page.getByPlaceholder('Mínimo 6 caracteres').fill(password);
  // Submit
  await page.getByRole('button', { name: 'Crear cuenta' }).click();
  // With email confirmation disabled, user goes directly to onboarding
  // Wait for either OTP screen (if enabled) or onboarding step 1
  await page.waitForSelector('text=Comenzar', { timeout: 20000 });
}

/**
 * Complete onboarding as a deportista (with mock Whoop).
 */
export async function onboardDeportista(page: Page): Promise<void> {
  // Step 1: Welcome — tap "Comenzar →"
  await page.waitForSelector('text=Comenzar', { timeout: 10000 });
  await page.getByText('Comenzar →').click();

  // Step 2: SOY selector should be visible — ensure "Deportista" is selected (default)
  await page.waitForSelector('text=Deportista', { timeout: 10000 });
  // Whoop should show as connected due to mock tokens
  await page.waitForSelector('text=✓ Conectado', { timeout: 10000 });
  // Fill model
  await page.getByPlaceholder('Ej: Whoop 4.0, Apple Watch Ultra 2').fill('Whoop 4.0 Test');
  // Continue
  await page.getByText('Continuar →').click();

  // Step 3: Personal data
  await page.waitForSelector('text=Personaliza tu experiencia', { timeout: 10000 });
  await page.getByPlaceholder('¿Cómo te llamas?').fill('Test User');
  await page.getByPlaceholder('ej: 73.4').first().fill('75');
  await page.getByPlaceholder('ej: 175').fill('178');
  await page.getByPlaceholder('ej: 30').fill('30');
  // Goal: Mantener
  await page.getByText('→ Mantener').click();
  // Submit
  await page.getByText('Ir al dashboard →').click();

  // Step success
  await page.waitForSelector('text=¡Todo listo!', { timeout: 10000 });
  await page.getByText('Abrir Crescen →').click();

  // Wait for main app to load
  await page.waitForSelector('text=Hoy', { timeout: 15000 });
}

/**
 * Complete onboarding as a nutricionista (without wearable).
 */
export async function onboardNutricionista(page: Page): Promise<void> {
  // Step 1: Welcome
  await page.waitForSelector('text=Comenzar', { timeout: 10000 });
  await page.getByText('Comenzar →').click();

  // Step 2: Select "Nutricionista"
  await page.waitForSelector('text=Deportista', { timeout: 10000 });
  await page.getByText('Nutricionista').click();
  // Should see the info message about wearable being optional
  await page.waitForSelector('text=¿Quieres conectar tu wearable?', { timeout: 5000 });
  // Continue without wearable
  await page.getByText('Continuar sin wearable →').click();

  // Step 3: Personal data
  await page.waitForSelector('text=Personaliza tu experiencia', { timeout: 10000 });
  await page.getByPlaceholder('¿Cómo te llamas?').fill('Nutri Test');
  await page.getByPlaceholder('ej: 73.4').first().fill('65');
  await page.getByPlaceholder('ej: 175').fill('165');
  await page.getByPlaceholder('ej: 30').fill('35');
  await page.getByText('→ Mantener').click();
  await page.getByText('Ir al dashboard →').click();

  // Step success
  await page.waitForSelector('text=¡Todo listo!', { timeout: 10000 });
  await page.getByText('Abrir Crescen →').click();

  // Wait for main app
  await page.waitForSelector('text=Hoy', { timeout: 15000 });
}
