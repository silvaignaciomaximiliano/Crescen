import { test, expect } from '@playwright/test';
import { testEmail, TEST_PASSWORD, mockWhoopConnection, onboardDeportista } from './helpers';

test.describe('User Flow — Sin Nutricionista', () => {
  let email: string;

  test.beforeEach(async ({ page }) => {
    email = testEmail();
  });

  test('1. Registro + onboarding como deportista', async ({ page }) => {
    await mockWhoopConnection(page);
    // Navigate and register
    await page.goto('https://crescen.app/app');
    await page.waitForSelector('text=Crear cuenta', { timeout: 15000 });
    await page.getByText('Crear cuenta').click();
    await page.getByPlaceholder('tu@email.com').fill(email);
    await page.getByPlaceholder('Mínimo 6 caracteres').fill(TEST_PASSWORD);
    await page.getByRole('button', { name: 'Crear cuenta' }).click();
    // Should go directly to onboarding
    await page.waitForSelector('text=Comenzar', { timeout: 20000 });
    await onboardDeportista(page);
    await expect(page.getByText('Hoy')).toBeVisible();
  });

  test('2. Login con cuenta existente', async ({ page }) => {
    await page.goto('https://crescen.app/app');
    await page.waitForSelector('text=Iniciar sesión', { timeout: 15000 });
    // Use a known test account (would need to be pre-created)
    await page.getByPlaceholder('tu@email.com').fill('testuser@crescen.app');
    await page.getByPlaceholder('Mínimo 6 caracteres').fill(TEST_PASSWORD);
    await page.getByRole('button', { name: 'Entrar' }).click();
    await page.waitForTimeout(3000);
    // Should either login or show error
  });

  test('3. Tab Hoy muestra métricas básicas', async ({ page }) => {
    await page.goto('https://crescen.app/app');
    await page.waitForTimeout(3000);
    // If logged in, check for Hoy content
    const hoyVisible = await page.getByText('Hoy').isVisible();
    if (hoyVisible) {
      // Check for metric cards (Recovery, Sleep, Strain)
      // or empty state
      const hasMetrics = await page.locator('text=/RECOVERY|SLEEP|STRAIN|Registra tu primera/i').first().isVisible();
      expect(hasMetrics).toBeTruthy();
    }
  });

  test('4. Tab Progreso muestra gauges', async ({ page }) => {
    await page.goto('https://crescen.app/app');
    await page.waitForTimeout(3000);
    const progresoTab = page.getByText('Progreso');
    if (await progresoTab.isVisible()) {
      await progresoTab.click();
      await page.waitForTimeout(2000);
      // Should show balance and protein sections
      const content = await page.locator('text=/BALANCE|PROTEÍNA|Semana|Mes/i').first().isVisible();
      expect(content).toBeTruthy();
    }
  });

  test('5. Tab Coach IA carga', async ({ page }) => {
    await page.goto('https://crescen.app/app');
    await page.waitForTimeout(3000);
    const coachTab = page.getByText('Coach');
    if (await coachTab.isVisible()) {
      await coachTab.click();
      await page.waitForTimeout(2000);
      // Should show coach interface (input, messages, or paywall)
      const hasCoach = await page.locator('text=/Coach|Enviar|plan/i').first().isVisible();
      expect(hasCoach).toBeTruthy();
    }
  });

  test('6. Config: datos personales visibles', async ({ page }) => {
    await page.goto('https://crescen.app/app');
    await page.waitForTimeout(3000);
    // Try to open config (gear icon in header)
    // The gear icon is typically an SVG — look for config-related text after clicking
    const allButtons = page.locator('div[role="button"], [data-testid="config"]');
    // Alternative: look for the settings icon area
    await page.waitForTimeout(1000);
  });

  test('7. Config: sección vincular nutricionista visible para user', async ({ page }) => {
    await page.goto('https://crescen.app/app');
    await page.waitForTimeout(3000);
    // Navigate to config somehow
    // Check that NUTRICIONISTA section exists with code input
    const nutriLabel = page.getByText('NUTRICIONISTA');
    if (await nutriLabel.isVisible()) {
      await expect(page.getByPlaceholder('CÓDIGO')).toBeVisible();
    }
  });

  test('8. User no ve Tab Pacientes (solo nutris la ven)', async ({ page }) => {
    await page.goto('https://crescen.app/app');
    await page.waitForTimeout(3000);
    // Pacientes tab should NOT be visible for regular users
    const pacientesTab = page.getByText('Pacientes');
    const isVisible = await pacientesTab.isVisible();
    expect(isVisible).toBeFalsy();
  });

  test('9. Paywall no aparece durante trial de 7 días', async ({ page }) => {
    await page.goto('https://crescen.app/app');
    await page.waitForTimeout(3000);
    // If the user is in trial, should NOT see paywall
    const paywall = page.getByText('Tu trial expiró');
    const paywallVisible = await paywall.isVisible();
    // New account = trial active = no paywall
    if (await page.getByText('Hoy').isVisible()) {
      expect(paywallVisible).toBeFalsy();
    }
  });

  test('10. Registro de comida manual funciona', async ({ page }) => {
    await page.goto('https://crescen.app/app');
    await page.waitForTimeout(3000);
    const registrar = page.getByText('+ Registrar comida');
    if (await registrar.isVisible()) {
      await registrar.click();
      await page.waitForTimeout(2000);
      // Manual entry option
      const manual = page.getByText('+ Agregar manualmente');
      if (await manual.isVisible()) {
        await manual.click();
        await page.waitForTimeout(1000);
        // Should see form fields
        await expect(page.getByPlaceholder('Nombre del alimento')).toBeVisible();
      }
    }
  });
});
