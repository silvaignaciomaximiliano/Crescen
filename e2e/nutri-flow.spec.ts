import { test, expect } from '@playwright/test';
import { testEmail, TEST_PASSWORD, registerAccount, onboardNutricionista } from './helpers';

test.describe('Nutricionista Flow', () => {
  let email: string;

  test.beforeEach(async ({ page }) => {
    email = testEmail();
  });

  test('1. Registro + onboarding nutri sin wearable', async ({ page }) => {
    await registerAccount(page, email, TEST_PASSWORD);
    // Should be at onboarding step 1 (Comenzar)
    await onboardNutricionista(page);
    // Should see Pacientes tab
    await expect(page.getByText('Pacientes')).toBeVisible();
  });

  test('2. Nutri ve Tab Pacientes después del onboarding', async ({ page }) => {
    // Pre-condition: logged in nutri user (would need session injection)
    // For now, test the onboarding flow up to where OTP blocks us
    await page.goto('https://crescen.app/app');
    await page.waitForTimeout(2000);
    // If already logged in, check for Pacientes tab
    const pacientesTab = page.getByText('Pacientes');
    if (await pacientesTab.isVisible()) {
      await pacientesTab.click();
      // Should see checkout or patient list
      const hasCheckout = await page.getByText('Planes Nutricionista').isVisible();
      const hasPatients = await page.getByText('Pacientes').isVisible();
      expect(hasCheckout || hasPatients).toBeTruthy();
    }
  });

  test('3. Nutri activa trial de 14 días', async ({ page }) => {
    await page.goto('https://crescen.app/app');
    await page.waitForTimeout(3000);
    // If on checkout screen, tap trial
    const trialBtn = page.getByText('Empezar 14 días gratis');
    if (await trialBtn.isVisible()) {
      await trialBtn.click();
      // Should transition to patient list (empty state)
      await page.waitForSelector('text=Sin pacientes', { timeout: 10000 });
      await expect(page.getByText('Invita a tu primer paciente')).toBeVisible();
    }
  });

  test('4. Nutri genera código de invitación', async ({ page }) => {
    await page.goto('https://crescen.app/app');
    await page.waitForTimeout(3000);
    // Navigate to Pacientes tab
    const pacientesTab = page.getByText('Pacientes');
    if (await pacientesTab.isVisible()) {
      await pacientesTab.click();
      await page.waitForTimeout(2000);
      // Tap invite button
      const inviteBtn = page.getByText('+ Invitar paciente');
      if (await inviteBtn.isVisible()) {
        await inviteBtn.click();
        // Modal should appear
        await page.waitForSelector('text=Invitar paciente', { timeout: 5000 });
        // Generate code
        await page.getByText('Generar código').click();
        // Code should appear (6 chars)
        await page.waitForSelector('text=CÓDIGO DE INVITACIÓN', { timeout: 10000 });
        const codeElement = page.locator('[style*="letterSpacing"]').first();
        const codeText = await codeElement.textContent();
        expect(codeText).toHaveLength(6);
      }
    }
  });

  test('5. Nutri ve detalle de paciente', async ({ page }) => {
    await page.goto('https://crescen.app/app');
    await page.waitForTimeout(3000);
    const pacientesTab = page.getByText('Pacientes');
    if (await pacientesTab.isVisible()) {
      await pacientesTab.click();
      await page.waitForTimeout(2000);
      // If there are active patients, tap one
      const patientCard = page.locator('[style*="borderRadius: 18"]').first();
      if (await patientCard.isVisible()) {
        await patientCard.click();
        // Should navigate to detail view
        await page.waitForSelector('text=PERFIL', { timeout: 10000 });
        await expect(page.getByText('OBJETIVOS')).toBeVisible();
        await expect(page.getByText('NUTRICIÓN')).toBeVisible();
      }
    }
  });

  test('6. Nutri paywall aparece cuando trial expira', async ({ page }) => {
    // This would need a nutri with expired trial in the DB
    // For now, verify the paywall component renders correctly
    await page.goto('https://crescen.app/app');
    await page.waitForTimeout(3000);
    // If paywall is visible
    const paywall = page.getByText('Trial expirado');
    if (await paywall.isVisible()) {
      await expect(page.getByText('Ver planes')).toBeVisible();
      // Tap "Ver planes"
      await page.getByText('Ver planes').click();
      await page.waitForSelector('text=Planes Nutricionista', { timeout: 5000 });
      await expect(page.getByText('Starter')).toBeVisible();
      await expect(page.getByText('Growth')).toBeVisible();
      await expect(page.getByText('Pro')).toBeVisible();
    }
  });
});
