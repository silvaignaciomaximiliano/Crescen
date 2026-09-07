# Plan de implementación — Red de seguridad de revalidación IAP

- [x] 1. Crear la edge function `iap-revalidate-mine`
  - _Requirements: 6.1, 6.2, 6.3, 6.4_

- [x] 2. Mapear el resultado de Apple y persistir el estado autoritativo
  - _Requirements: 3.4, 3.5, 6.1_

- [x] 3. Registrar cada revalidación en `iap_notification_log`
  - _Requirements: 6.5_

- [x] 4. Agregar el estado `'revalidating'` a `useSubscription`
  - _Requirements: 4.1, 5.2_

- [x] 5. Implementar el cliente `revalidateMine()` con timeout
  - _Requirements: 3.3_

- [x] 6. Insertar el gate y el flujo de revalidación en `load()` (y `refresh()`)
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 2.1, 2.2, 2.3, 2.4, 3.1, 3.2, 4.3_

- [x] 7. Invalidación de la memoria de sesión
  - _Requirements: 5.2, 5.3, 5.4, 5.5_

- [x] 8. Consumidores del estado `'revalidating'`
  - _Requirements: 4.1, 4.2, 4.3_

- [x] 9. Tests unitarios de la lógica de decisión del hook
  - _Requirements: 1.1, 2.1, 2.4, 3.1, 3.4, 3.5, 5.1, 5.3_

- [x] 10. Verificación final
  - _Requirements: todos_
