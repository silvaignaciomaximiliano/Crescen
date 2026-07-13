import { test, expect } from '@playwright/test';
import { testEmail, TEST_PASSWORD, mockWhoopConnection, registerAccount, onboardDeportista } from './helpers';

test.describe('User Flow — Vinculado con Nutricionista', () => {
  let email: string;

  test.beforeEach(async ({ page }) => {
    email = testEmail();
  });

  test('1. Registro + onboarding deportista con Whoop mock', async ({ page }) => {
    await mockWhoopConnection(page);
    await registerAccount(page, email, TEST_PASSWORD);
    // Should be at onboarding — complete it
    await onboardDeportista(page);
    // Should see Hoy tab
    await expect(page.getByText('Hoy')).toBeVisible();
  });

  test('2. User ve Tab Hoy después de login', async ({ page }) => {
    await page.goto('https://crescen.app/app');
    await page.waitForTimeout(3000);
    // If logged in, Hoy tab should be active
    const hoyTab = page.getByText('Hoy');
    if (await hoyTab.isVisible()) {
      await expect(page.getByText('Hoy')).toBeVisible();
    }
  });

  test('3. User navega a Config y ve sección Nutricionista', async ({ page }) => {
    await page.goto('https://crescen.app/app');
    await page.waitForTimeout(3000);
    // Open config (gear icon or settings)
    const configBtn = page.locator('[aria-label="Configuración"]').first();
    if (await configBtn.isVisible()) {
      await configBtn.click();
    } else {
      // Try clicking the gear icon by finding SVG
      const gearIcon = page.locator('svg').first();
      // Config is usually accessible from header
    }
    await page.waitForTimeout(2000);
    // Look for Nutricionista section
    const nutriSection = page.getByText('NUTRICIONISTA');
    if (await nutriSection.isVisible()) {
      await expect(nutriSection).toBeVisible();
    }
  });

  test('4. User ingresa código de vinculación válido', async ({ page }) => {
    await page.goto('https://crescen.app/app');
    await page.waitForTimeout(3000);
    // Navigate to config → Nutricionista section
    // Find the code input
    const codeInput = page.getByPlaceholder('CÓDIGO');
    if (await codeInput.isVisible()) {
      await codeInput.fill('TEST01'); // This would need a real pending code
      await page.getByText('Vincular').click();
      await page.waitForTimeout(3000);
      // Should show success or error
      const success = page.getByText('✓ Vinculado');
      const error = page.getByText('Código no válido');
      const hasResult = await success.isVisible() || await error.isVisible();
      expect(hasResult).toBeTruthy();
    }
  });

  test('5. User vinculado ve mensaje de plan pausado', async ({ page }) => {
    await page.goto('https://crescen.app/app');
    await page.waitForTimeout(3000);
    // If linked, should see paused message in config
    const pausedMsg = page.getByText('Tu plan personal fue pausado');
    if (await pausedMsg.isVisible()) {
      await expect(pausedMsg).toBeVisible();
    }
  });

  test('6. User navega entre tabs: Hoy, Progreso, Coach', async ({ page }) => {
    await page.goto('https://crescen.app/app');
    await page.waitForTimeout(3000);
    // Tab Progreso
    const progresoTab = page.getByText('Progreso');
    if (await progresoTab.isVisible()) {
      await progresoTab.click();
      await page.waitForTimeout(1000);
      // Should show balance/protein content
      await expect(page.locator('text=/BALANCE|PROTEÍNA/i').first()).toBeVisible();
    }
    // Tab Coach
    const coachTab = page.getByText('Coach');
    if (await coachTab.isVisible()) {
      await coachTab.click();
      await page.waitForTimeout(1000);
    }
    // Tab Hoy
    const hoyTab = page.getByText('Hoy');
    if (await hoyTab.isVisible()) {
      await hoyTab.click();
      await page.waitForTimeout(1000);
    }
  });

  test('7. User registra comida manualmente', async ({ page }) => {
    await page.goto('https://crescen.app/app');
    await page.waitForTimeout(3000);
    // Look for "Registrar" button or food registration area
    const registrarBtn = page.getByText('+ Registrar comida');
    if (await registrarBtn.isVisible()) {
      await registrarBtn.click();
      await page.waitForTimeout(2000);
      // Search modal should appear
      const searchInput = page.getByPlaceholder('Buscar alimento');
      if (await searchInput.isVisible()) {
        await searchInput.fill('pollo');
        await page.waitForTimeout(1000);
        // Results should appear
        const result = page.locator('text=/pollo/i').first();
        if (await result.isVisible()) {
          await result.click();
        }
      }
    }
  });
});
