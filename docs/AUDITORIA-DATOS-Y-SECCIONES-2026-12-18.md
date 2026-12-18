# Auditoría de datos, integraciones y secciones del admin — 18/12/2026

Solo lectura. Base consultada: la de desarrollo compartida (`BEGIN READ ONLY` + `ROLLBACK`). No se modificó ningún dato.
Reproducible con `npx tsx scripts/audit-datos.ts --env-file .env.local` (no imprime nombres, DNI, CUIL, CBU ni importes).

Totales: 44 usuarios, 53 perfiles, 41 verificaciones, 21 créditos, 183 pagos, 40 billeteras. 33 controles: 20 sin hallazgos.

## Hallazgos de datos

| Id | Gravedad | Qué pasa | Casos | Lectura |
|----|----------|----------|-------|---------|
| I6 + C2 | Alta | Una persona tiene el DNI del perfil distinto del leído en la verificación **y** una cuenta bancaria verificada con otro CUIL de titular | 1 | Real. Revisión manual: puede ser un error de carga o una cuenta de un tercero |
| P2 | Alta | 3 pagos acreditados `transferencia_rm` con misma persona, importe y referencia | 1 grupo | Real: cobranza posiblemente contada tres veces. Falta decidir cuál es el válido |
| P4 | Alta | Pago acreditado (25/08) sin comprobante | 1 | Real. Se puede regenerar el comprobante |
| P7 | Media | Cuota pagada (18/08) sin un pago acreditado asociado | 1 | Probablemente la cuota se marcó a mano; conciliar |
| I9/I8 | Media | Verificación Didit aprobada sin sesión asociada, sin datos extraídos ni puntaje facial | 1 | Aprobación sin evidencia. Re-verificar o documentar |
| I4/I7 | Media | 5 perfiles aprobados (`creditos_online`) sin DNI/CUIL ni fotos: 3 admin, 1 comercio, 1 cliente | 5 | Staff y comercios no necesitan KYC de cliente; el cliente sí requiere revisión |
| I12 | Baja | Perfiles sin usuario (huérfanos) | 12 | 0 créditos; 3 con verificación. Candidatos a limpieza |
| L5 | Media | Crédito vigente de una persona sin identidad aprobada | 1 | Revisar |
| P6 | Media | Pagos `pending` de más de 30 días (34 de Mercado Pago, resto tarjeta/rapipago) | 40 | Links vencidos que nunca se cerraron: ensucian listados y métricas |
| L1b | Baja | 6 créditos aprobados sin cuotas | 6 | Probablemente normal: aún no desembolsados (8 aprobados, 7 desembolsos) |

Imágenes de identidad: 29 verificaciones guardan la foto como `data:` (base64 dentro de la base), 12 están vacías. Funciona, pero engorda la tabla y las consultas; la hoja de ruta ya prevé almacenamiento de objetos.

Sin hallazgos: emails/DNI/CUIL duplicados, CBU compartido, cuentas principales duplicadas, cuotas vs plazo, suma de cuotas vs total, desembolsos sin cuenta, `externalId` repetido, consultas BCRA vs CUIL, saldo de billetera vs movimientos, saldos negativos.

## Integraciones

| Servicio | Estado |
|----------|--------|
| BCRA | OK |
| Didit | OK (clave, workflow y webhook configurados; 3 controles) |
| Base de datos, correo, billetera, documentos | OK |
| www.unicreditos.com | 8/8 rutas OK |
| Mercado Pago | Advertencia: el token del entorno local es de **prueba** |
| ARCA / AFIP | **Falla**: no hay certificado (`AFIP_CUIT/CERT/KEY/ENVIRONMENT` ausentes). Padrón y constancia no pueden consultarse en este entorno |
| unicred-one.vercel.app | 404 en todo: probablemente otro proyecto o protegido; no es la web publicada |

Pendiente de confirmar: si producción (Vercel) tiene el certificado de ARCA y el token real de Mercado Pago. Eso se ve en el panel de Vercel, no desde acá.

## Secciones del admin

- **Duplicada (corregida en esta rama):** «Panel Ejecutivo (Recharts)» llevaba a la misma pantalla que «Panel de Control» y mostraba el nombre de una librería. Se quitó del menú.
- **Solapadas, a decidir:** Originación › Solicitudes / Aprobaciones y Créditos › En revisión / Todos / Otorgados leen las mismas tablas (`applications` y `credits`) con filtros distintos. BCRA / Riesgo e Historial BCRA. Finanzas › Finanzas y Analíticas.
- **Técnica:** Webhooks Didit es una bitácora de operación; podría vivir bajo Sistema.
