import { test, expect } from '@playwright/test';

test('smoke: page loads', async ({ page }) => {
  await page.goto('http://localhost:8081');
  await page.waitForTimeout(3000);
  const title = await page.title();
  console.log('Page title:', title);
  expect(title).toBeTruthy();
});
