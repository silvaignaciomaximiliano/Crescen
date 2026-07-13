# Checkout Nutricionista — Spec

## Planes

| Plan | Precio | Pacientes incluidos | Extra por paciente | Balance propio |
|------|--------|--------------------|--------------------|----------------|
| Starter | $14.990 CLP/mes | 5 | $1.990/paciente adicional | Free (incluido) |
| Growth | $29.990 CLP/mes | 15 | $1.590/paciente adicional | Free |
| Pro | $49.990 CLP/mes | 40 | $1.190/paciente adicional | Free |

## Trial
- 14 días gratis (sin tarjeta, igual que usuario B2C)
- Plan Starter durante el trial (5 pacientes)
- Después del trial → paywall con los 3 planes

## Flujo
1. Usuario selecciona "Nutricionista" en onboarding
2. Completa datos personales
3. Pantalla de planes (3 cards) — puede elegir o empezar trial
4. Trial: activa `is_nutri = true` + `nutri_subscriptions.status = 'trial'` + `max_patients = 5`
5. Después de 14 días sin pago → paywall bloquea panel nutri
6. Pago → MercadoPago checkout → webhook activa plan + max_patients según tier

## Tabla `nutri_subscriptions` (ya existe)
- `status`: trial | active | expired | cancelled
- `plan`: starter | growth | pro
- `max_patients`: 5 | 15 | 40
- `amount`: 14990 | 29990 | 49990
- `started_at`: timestamp
- `expires_at`: timestamp (trial = 14 días desde started_at)

## Paciente del nutri
- No pasa por checkout individual
- Recibe plan Pro (sin AI Coach) automáticamente al vincularse
- Su suscripción se marca como `source = 'nutri'` para no mostrar paywall
- Si se desvincula → revierte a pricing B2C (trial ya usado, va a paywall)

## Implementación
- Edge function `nutri-checkout/index.ts` — crea preference de MercadoPago con external_reference = `{nutri_id}|{plan}`
- Edge function `webhook-mp` — detectar tipo nutri y activar `nutri_subscriptions`
- Pantalla de planes en onboarding (después de seleccionar "Nutricionista")
- Paywall nutri (bloquea panel cuando trial/suscripción expira)
- Lógica de "pacientes adicionales" → fase 2 (MVP no cobra extras, solo limita max_patients)
