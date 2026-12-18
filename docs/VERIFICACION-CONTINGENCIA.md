# Verificación de identidad y cuentas: contingencia manual

Cuando Didit (identidad) o ArgenAPI (cuentas bancarias) no tienen saldo o se caen, nadie queda bloqueado: se valida a mano y todo queda en el legajo del cliente.

## Interruptor global
Sistema › Configuración › **Modo contingencia de verificaciones** (permiso `users.manage`). Dos interruptores, cada uno con motivo obligatorio y registro en Auditoría:

- **Identidad (Didit):** deja de ofrecerse la verificación biométrica; el alta ofrece revisión manual (el cliente sube DNI, selfie y video).
- **Cuentas bancarias (ArgenAPI):** deja de consultarse la API (no gasta saldo ni envía datos); las cuentas quedan «pendientes de validación manual».

Emergencia sin base de datos: variable de entorno `VERIFICATION_CONTINGENCY` = `identity`, `bank` o `identity,bank` (o `all`). Lo forzado por entorno no se apaga desde el panel.
El estado se guarda en la tabla `ops_flag` (se crea sola al primer uso) y se cachea 15 s.

## Qué hace el operador (permiso `kyc.review`)
Ficha del cliente › **Contingencia: validación manual**:

1. **Identidad:** «Pasar a revisión manual» convierte una verificación de Didit en curso en revisión documental y avisa por mail al cliente. La revisión usa los controles de siempre (frente, dorso, rostro, prueba de vida), nota y segundo factor.
2. **Cuenta bancaria:** «Validar a mano» exige: comprobante bancario adjunto (imagen o PDF, hasta 6 MB, guardado con hash SHA-256 en `bank_proof`), CBU/CVU con dígitos verificadores correctos (`lib/cbu.ts`), CUIL del titular igual al del cliente (no se validan cuentas de terceros), nota y segundo factor si está activo.

## Legajo de verificaciones
La ficha del cliente muestra una línea de tiempo (identidad, cuentas, BCRA, padrón ARCA) con método, origen (automática/manual), resultado, operador y comprobante. Se arma con datos existentes (`lib/verification-legajo.ts`).

## ArgenAPI sin saldo
HTTP 402 y 429 se clasifican como `quota_exceeded` (contingencia del servicio), no como dato inválido. El cliente ve que su cuenta queda pendiente de validación manual.

## Controles de pagos relacionados
- Un cliente no puede informar una transferencia para una cuota que ya tiene una transferencia en revisión o acreditada.
- Conciliar una transferencia cuyas cuotas ya están pagadas se bloquea: corresponde rechazarla como duplicada.
