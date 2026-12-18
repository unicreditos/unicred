# Hoja de ruta de calidad y seguridad

Estado al 2026-12-18, rama `mejoras/auditoria-2026-12`. Origen: auditoría de calidad (informe `docs/AUDITORIA-CALIDAD-2026-12-18.md` en el repo de trabajo).
"Calidad bancaria" no es un estado que se alcance con un PR: es un conjunto de controles que se cumplen y se verifican de forma continua. Esta hoja separa lo hecho, lo que falta y lo que depende de una decisión.

## Hecho en esta rama (con pruebas)

| Área | Cambio | Archivos |
|---|---|---|
| API móvil admin | Apagada salvo `MOBILE_ADMIN_API=on` (sin segundo factor); intentos bloqueados auditados | `lib/mobile/ops.ts`, `lib/mobile/policy.ts` |
| Auditoría | Rechazar crédito, orden de desembolso, score y KYC aprobado/rechazado dejan actor y detalle | `lib/mobile/ops.ts` |
| Tokens | Token móvil ligado a la clave vigente: cambiarla/restablecerla invalida los anteriores | `lib/mobile/jwt.ts`, `lib/mobile/auth.ts` |
| Errores | 33 rutas ya no devuelven mensajes de base de datos, red ni proveedores | `lib/mobile/errors.ts`, `lib/mobile/cors.ts` |
| Dependencias | `next` 16.5.3, `node-forge` 1.4.5, `zod` 4.6.7 (package.json y bun.lock) | `package.json`, `bun.lock` |
| Registro web | Botón "Confirmar y seguir" ya no queda bloqueado; claves candidatas sin repetidos | `components/register-wizard.tsx`, `lib/identity.ts`, `lib/identity-choices.ts` |
| Dinero | Validación estricta de monto/plazo/tasa antes de calcular o guardar un crédito | `lib/finance.ts` (`assertLoanInputs`) |
| Subidas móviles | Se verifica la firma real del archivo (PDF/JPG/PNG/WEBP), base64, tamaño y tope de archivos pendientes | `lib/mobile/upload-check.ts` |
| Registro móvil | Formato de email, topes de largo, lista de claves obvias | `lib/mobile/signup-check.ts` |
| CORS móvil | En producción solo dominios propios; localhost y `exp://` solo en desarrollo | `lib/mobile/origins.ts` |
| Subidas web | Comprobantes de pago y documentos del comercio se contrastan con los bytes reales (PDF/JPG/PNG/WEBP) y se guarda el tipo real; la ruta de documentos del comercio suma límite de cargas y tope de tamaño | `lib/file-sniff.ts`, `lib/proof-storage.ts`, `lib/merchant-documents.ts`, `app/api/merchant/documents/route.ts` |
| Errores web | Rutas públicas, de pagos, billetera, perfil y Didit ya no devuelven al navegador mensajes técnicos de proveedores o de la base | `app/api/public/bcra-fx`, `app/api/payments/mp-process`, `app/actions/didit.ts` y otras |
| Cadena de suministro | Dependabot semanal (bun y GitHub Actions) | `.github/dependabot.yml` |

## Ajustes de Vercel (se hacen en el panel, no en el código)

1. **Skew Protection** (Project → Settings → Advanced → Skew Protection): evita que un navegador con la versión vieja llame a un backend nuevo durante un despliegue (acciones de servidor y rutas `/api` con contratos distintos). Conviene activarlo y fijar una ventana de al menos 24 horas, dado que hay una app móvil con sesiones largas.
2. **On-demand concurrent builds** (Project → Settings → Build & Deployment): permite que los builds no esperen en cola. Tiene costo por build adicional; útil si se despliega con frecuencia desde varias ramas.
3. **Variables de entorno** a revisar antes de mergear: `MOBILE_ADMIN_API` (no definir = apagada), `ADMIN_2FA_LOGIN=yes` (segundo factor obligatorio para operadores), `CRON_SECRET`.

## Pendiente (ordenado por riesgo)

**Alto — requiere decisión del equipo**
- **Tabla de amortización que cierre al centavo.** Hoy cada fila de capital/interés se redondea por separado y la suma de capital puede desviarse centavos del monto (la cuota y el saldo final sí cierran). Corregirlo cambia los importes impresos en contratos y liquidaciones ya firmados (`contract-hash`): hay que definir si aplica solo a créditos nuevos y quién lo valida legalmente.
- **Segundo factor obligatorio para operadores** (`ADMIN_2FA_LOGIN=yes`) y política de sesiones de administración. Es configuración, no código.
- **Verificación de correo y de identidad en el registro móvil.** El web exige identidad antes de crear la cuenta; el móvil crea la cuenta y deja el estado en "pendiente de verificación".
- **Aprobación en dos pasos (cuatro ojos)** para desembolsos y cambios de score por encima de un monto.

**Medio**
- CSP del sitio público con nonces (hoy permite `'unsafe-inline'` y `'unsafe-eval'`).
- Reemplazar `xlsx` (aviso alto sin parche; solo se usa para exportar en `lib/uc/excel-export.ts`).
- Subidas móviles: pasar de base64 en JSON a almacenamiento de objetos con URL firmada y tabla de documentos; antivirus.
- Revocación de sesión móvil al cerrar sesión (hoy solo se invalida al cambiar la clave).
- Idempotencia explícita en altas de pagos (clave de idempotencia por solicitud).
- Dividir archivos grandes (`app/merchant/_client.tsx`, `lib/mobile/ops.ts`, `app/actions/payments.ts`) y reducir `as any`.

**Operativo / cumplimiento (fuera del repositorio)**
- Alertas y tablero de errores (Sentry o similar), métricas de pagos y colas, y alarma por webhooks fallidos.
- Copias de seguridad con restauración probada y objetivos de recuperación escritos (RPO/RTO).
- Rotación de secretos y registro de quién accede a qué en producción.
- Evidencia de cumplimiento (prevención de lavado de activos, protección de datos personales, BCRA/Transparencia): la plataforma sirve de soporte, la validación es del área legal y de cumplimiento.
- Prueba de penetración externa antes de escalar volumen.

## Cómo se verifica
`npm run typecheck && npm run lint && npm test && npm run build` (en CI además `bun install --frozen-lockfile`). Las pruebas contra Postgres real solo corren con `TEST_DATABASE_URL` local `*_test`.
