# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: user-standalone.spec.ts >> User Flow — Sin Nutricionista >> 1. Registro + onboarding como deportista
- Location: e2e\user-standalone.spec.ts:11:7

# Error details

```
Error: page.goto: net::ERR_CONNECTION_REFUSED at http://localhost:8081/
Call log:
  - navigating to "http://localhost:8081/", waiting until "load"

```

# Page snapshot

```yaml
- generic [ref=e3]:
  - generic [ref=e6]:
    - heading "Vaya… no se puede acceder a esta página" [level=1] [ref=e7]
    - paragraph [ref=e8]:
      - strong [ref=e9]: localhost
      - text: rechazó la conexión.
    - generic [ref=e10]:
      - paragraph [ref=e11]: "Prueba a:"
      - list [ref=e12]:
        - listitem [ref=e13]: •Comprobando la conexión
        - listitem [ref=e14]:
          - text: •
          - link "Comprobar el proxy y el firewall" [ref=e15] [cursor=pointer]:
            - /url: "#buttons"
    - generic [ref=e16]: ERR_CONNECTION_REFUSED
  - button "Actualizar" [ref=e19] [cursor=pointer]
```

# Test source

```ts
  1   | import { Page } from '@playwright/test';
  2   | import { v4 as uuidv4 } from 'uuid';
  3   | 
  4   | const BASE_URL = 'http://localhost:8081';
  5   | 
  6   | /** Generate a random test email */
  7   | export function testEmail(): string {
  8   |   const id = uuidv4().slice(0, 8);
  9   |   return `test-${id}@crescen.app`;
  10  | }
  11  | 
  12  | /** Test password used for all test accounts */
  13  | export const TEST_PASSWORD = 'TestPass123!';
  14  | 
  15  | /**
  16  |  * Mock Whoop tokens in localStorage so onboarding sees wearable as connected.
  17  |  * Must be called BEFORE navigating to the app.
  18  |  */
  19  | export async function mockWhoopConnection(page: Page): Promise<void> {
> 20  |   await page.goto(BASE_URL);
      |              ^ Error: page.goto: net::ERR_CONNECTION_REFUSED at http://localhost:8081/
  21  |   await page.evaluate(() => {
  22  |     localStorage.setItem('whoop_tokens', JSON.stringify({
  23  |       accessToken: 'mock_access_token_for_testing',
  24  |       refreshToken: 'mock_refresh_token_for_testing',
  25  |       expiresAt: Date.now() + 3600000, // 1 hour from now
  26  |     }));
  27  |     localStorage.setItem('whoop_client_id', 'mock_client_id');
  28  |   });
  29  | }
  30  | 
  31  | /**
  32  |  * Register a new account via the auth screen.
  33  |  * With email confirmation disabled, user is logged in immediately after signup.
  34  |  */
  35  | export async function registerAccount(page: Page, email: string, password: string): Promise<void> {
  36  |   await page.goto(BASE_URL);
  37  |   // Wait for auth screen to load
  38  |   await page.waitForSelector('text=Crear cuenta', { timeout: 15000 });
  39  |   // Switch to register mode
  40  |   await page.getByText('Crear cuenta').click();
  41  |   // Fill email and password
  42  |   await page.getByPlaceholder('tu@email.com').fill(email);
  43  |   await page.getByPlaceholder('Mínimo 6 caracteres').fill(password);
  44  |   // Submit
  45  |   await page.getByRole('button', { name: 'Crear cuenta' }).click();
  46  |   // With email confirmation disabled, user goes directly to onboarding
  47  |   // Wait for either OTP screen (if enabled) or onboarding step 1
  48  |   await page.waitForSelector('text=Comenzar', { timeout: 20000 });
  49  | }
  50  | 
  51  | /**
  52  |  * Complete onboarding as a deportista (with mock Whoop).
  53  |  */
  54  | export async function onboardDeportista(page: Page): Promise<void> {
  55  |   // Step 1: Welcome — tap "Comenzar →"
  56  |   await page.waitForSelector('text=Comenzar', { timeout: 10000 });
  57  |   await page.getByText('Comenzar →').click();
  58  | 
  59  |   // Step 2: SOY selector should be visible — ensure "Deportista" is selected (default)
  60  |   await page.waitForSelector('text=Deportista', { timeout: 10000 });
  61  |   // Whoop should show as connected due to mock tokens
  62  |   await page.waitForSelector('text=✓ Conectado', { timeout: 10000 });
  63  |   // Fill model
  64  |   await page.getByPlaceholder('Ej: Whoop 4.0, Apple Watch Ultra 2').fill('Whoop 4.0 Test');
  65  |   // Continue
  66  |   await page.getByText('Continuar →').click();
  67  | 
  68  |   // Step 3: Personal data
  69  |   await page.waitForSelector('text=Personaliza tu experiencia', { timeout: 10000 });
  70  |   await page.getByPlaceholder('¿Cómo te llamas?').fill('Test User');
  71  |   await page.getByPlaceholder('ej: 73.4').first().fill('75');
  72  |   await page.getByPlaceholder('ej: 175').fill('178');
  73  |   await page.getByPlaceholder('ej: 30').fill('30');
  74  |   // Goal: Mantener
  75  |   await page.getByText('→ Mantener').click();
  76  |   // Submit
  77  |   await page.getByText('Ir al dashboard →').click();
  78  | 
  79  |   // Step success
  80  |   await page.waitForSelector('text=¡Todo listo!', { timeout: 10000 });
  81  |   await page.getByText('Abrir Crescen →').click();
  82  | 
  83  |   // Wait for main app to load
  84  |   await page.waitForSelector('text=Hoy', { timeout: 15000 });
  85  | }
  86  | 
  87  | /**
  88  |  * Complete onboarding as a nutricionista (without wearable).
  89  |  */
  90  | export async function onboardNutricionista(page: Page): Promise<void> {
  91  |   // Step 1: Welcome
  92  |   await page.waitForSelector('text=Comenzar', { timeout: 10000 });
  93  |   await page.getByText('Comenzar →').click();
  94  | 
  95  |   // Step 2: Select "Nutricionista"
  96  |   await page.waitForSelector('text=Deportista', { timeout: 10000 });
  97  |   await page.getByText('Nutricionista').click();
  98  |   // Should see the info message about wearable being optional
  99  |   await page.waitForSelector('text=¿Quieres conectar tu wearable?', { timeout: 5000 });
  100 |   // Continue without wearable
  101 |   await page.getByText('Continuar sin wearable →').click();
  102 | 
  103 |   // Step 3: Personal data
  104 |   await page.waitForSelector('text=Personaliza tu experiencia', { timeout: 10000 });
  105 |   await page.getByPlaceholder('¿Cómo te llamas?').fill('Nutri Test');
  106 |   await page.getByPlaceholder('ej: 73.4').first().fill('65');
  107 |   await page.getByPlaceholder('ej: 175').fill('165');
  108 |   await page.getByPlaceholder('ej: 30').fill('35');
  109 |   await page.getByText('→ Mantener').click();
  110 |   await page.getByText('Ir al dashboard →').click();
  111 | 
  112 |   // Step success
  113 |   await page.waitForSelector('text=¡Todo listo!', { timeout: 10000 });
  114 |   await page.getByText('Abrir Crescen →').click();
  115 | 
  116 |   // Wait for main app
  117 |   await page.waitForSelector('text=Hoy', { timeout: 15000 });
  118 | }
  119 | 
```