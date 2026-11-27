# SOLUCION.md — Agente conversacional "Órdenes de Compra SAP"

Estado al redactar: núcleo, agente, API, front y módulo terminados y verificados con herramientas locales y un modelo simulado; se probaron los 6 casos con el modelo real (con la estimación de costo de la sección 4) y el agente está desplegado en Lightsail. Los puntos que siguen pendientes están marcados como **[pendiente]** o "no verificado".

## 1. Problema

Cada compra llega a administración por correo con una solicitud (Excel), la cotización del proveedor y la aprobación del líder, y la analista digita a mano en SAP proveedor, descripción, centro de costos, subárea, valor, IVA, aprobador y condiciones de pago. Le duele a la analista administrativa (tiempo y errores de digitación que se corrigen en el cierre contable), a Contabilidad y Auditoría (el control de quién puede aprobar qué monto es mental, no sistemático) y a la dirección (nadie mide cuántas OC se crean después de recibir la factura).

## 2. Arquitectura

```
┌──────────────┐  HTTP   ┌──────────────────────────────────────────────────┐
│ Front (web/) │ ──────▶ │ Backend (src/app.ts, node:http)                  │
│ HTML plano   │ ◀────── │  límites: tamaño, tasa por IP                    │
│ chat + tool  │         │  ┌────────────────────────────────────────────┐  │
│ calls +      │         │  │ Ciclo del agente (src/agent/ciclo.ts)      │  │
│ confirmar    │         │  │  prompt → modelo → herramientas → respuesta│  │
└──────────────┘         │  │  sesiones + confirmación pendiente         │  │
                         │  └──────┬─────────────────────┬───────────────┘  │
                         └─────────┼─────────────────────┼──────────────────┘
                                   │                     │
                    ┌──────────────▼───────┐   ┌─────────▼──────────────┐
                    │ Adaptador LLM        │   │ Herramientas oc_*      │
                    │ src/llm (Anthropic,  │   │ src/tools/oc.ts        │
                    │ fetch, sin SDK)      │   │ + lib/ (zod, sin shell)│
                    └──────────────┬───────┘   └──────┬──────────┬──────┘
                                   │                  │          │
                          API de Anthropic     fixtures/ (RO)   SapAdapter
                                                                 src/sap/mock.ts
                                                                      │
                                                                   out/ (RW)
```

| Responsabilidad | Dónde vive |
|---|---|
| **Comportamiento** del agente | `agent/prompt.md` |
| **Conocimiento** del proceso | `src/knowledge/ordenes-compra.md` (se carga junto al prompt) |
| **Ejecución** (reglas de negocio) | `src/tools/oc.ts` y `src/tools/lib/` |
| Proveedor LLM | `src/llm/adapter.ts` (interfaz) y `src/llm/anthropic.ts` |
| SAP | `src/sap/adapter.ts` (interfaz) y `src/sap/mock.ts` |

Un cambio de reglas de negocio toca `src/tools/lib/validar.ts` y el conocimiento, no el servidor. `demo.ts` importa las herramientas directamente, sin servidor ni modelo.

## 3. Ciclo del agente

- **Bucle** (`src/agent/ciclo.ts`): arma el contexto (system prompt + historial), llama al adaptador LLM, ejecuta las herramientas que pida el modelo, devuelve los resultados y repite hasta que el modelo responde sin pedir herramientas. Los turnos de una misma sesión se serializan.
- **Tope de iteraciones**: `MAX_ITERATIONS` (25 por defecto). Al alcanzarlo, el agente responde con el último texto del modelo y la lista de herramientas ejecutadas. También hay tope de tokens por sesión (`MAX_TOKENS_PER_SESSION`), timeout por llamada y límite de peticiones por IP.
- **El modelo no inventa valores**: el prompt lo prohíbe y, además, el diseño lo hace innecesario. `oc_validar`, `oc_construir_payload` y `oc_crear` releen el caso desde `fixtures/` y rechazan cualquier `paquete` o `payload` enviado por el modelo que difiera del recalculado. El modelo no puede cambiar un monto para que "cuadre".
- **Confirmación humana** (CA3):
  1. Cuando `oc_validar` devuelve un caso apto con confirmaciones, la sesión lo registra como confirmación pendiente.
  2. El turno termina con una pregunta del agente y la API devuelve `needsConfirmation = true`. El front resalta la burbuja y muestra el botón Confirmar.
  3. Solo el mensaje inmediatamente posterior que confirma (texto como "confirmo" o el botón) pasa la confirmación a "confirmada". Si el siguiente mensaje no confirma, vuelve a pendiente.
  4. `oc_crear` con `confirmado = true` consulta a la sesión: si no hay confirmación registrada, se rechaza. Aunque el modelo ponga `confirmado: true` por su cuenta, no crea la OC.
- **Errores** (CA5): un error de herramienta vuelve al modelo como resultado con `ok: false`. Un error o timeout del proveedor se muestra en el chat en lenguaje claro y la sesión sigue activa. Todas las llamadas quedan en `out/log.jsonl` y en el historial visible.

## 4. Elección del modelo

- **Proveedor**: Anthropic, por la calidad en llamadas a herramientas y porque la integración por `fetch` es corta y fácil de explicar.
- **Modelo por defecto**: `claude-haiku-5-5`, el más económico de la familia según la [documentación oficial](https://docs.claude.com/en/docs/about-claude/models/overview) (desde $0.10 de entrada y $0.50 de salida por millón de tokens). Si fallara al elegir o encadenar herramientas, se pasa a `claude-sonnet-5-5` ($2 y $10) cambiando solo `LLM_MODEL`.
- **Razonamiento del modelo**: Haiku 5.5 piensa de forma adaptativa por defecto. El adaptador reenvía sin modificar el contenido de cada respuesta del modelo (incluidos esos bloques) en los turnos con herramientas. `LLM_MAX_OUTPUT_TOKENS` acota el gasto por llamada y `LLM_EFFORT` permite bajar el esfuerzo.
- **Costo estimado por caso procesado**: unos **$0.0034 USD** en promedio con `claude-haiku-5-5` (menos de medio centavo). Se midió con el modelo real: `npm run medir:costo` procesa `sol-001` a `sol-006` como lo haría la analista ("Procesa la solicitud X" y, si el agente pide confirmación, "Confirmo") y suma los tokens que registra cada llamada. Costo = tokens de entrada × precio de entrada + tokens de salida × precio de salida.

  | Caso | Resultado | Turnos | Llamadas al modelo | Tokens de entrada | Tokens de salida | Costo |
  |---|---|---|---|---|---|---|
  | `sol-001` | Creada sin intervención | 1 | 5 | 28.778 | 870 | $0.0033 |
  | `sol-002` | Bloqueo RC1 | 1 | 3 | 15.993 | 357 | $0.0018 |
  | `sol-003` | Bloqueos RC2 y RC3 | 1 | 3 | 16.191 | 642 | $0.0019 |
  | `sol-004` | Confirmación RC5 y creada | 2 | 6 | 38.095 | 1.592 | $0.0046 |
  | `sol-005` | Confirmación RC8 y creada (retroactiva) | 2 | 6 | 37.659 | 1.422 | $0.0045 |
  | `sol-006` | Confirmación RC6 y creada | 2 | 6 | 37.714 | 1.562 | $0.0046 |
  | **Total de los 6 casos** | | | | **174.430** | **6.445** | **$0.0207** |
  | `sol-999` (caso inexistente) | Error explicado | 1 | 2 | 9.327 | 207 | $0.0010 |

  - **Precios usados**: $0.10 por millón de tokens de entrada y $0.50 por millón de salida, los de Haiku 5.5 en la [documentación oficial](https://docs.claude.com/en/docs/about-claude/models/overview) al 26 de noviembre de 2026 (la página los publica como "desde"). Deben contrastarse con **Gastos y uso** de la consola de Anthropic. Se pueden cambiar con `PRECIO_ENTRADA_MTOK` y `PRECIO_SALIDA_MTOK`.
  - **Rango**: de $0.0018 (caso bloqueado, que no llega a construir el payload) a $0.0046 (caso con confirmación, que requiere dos turnos y reenvía el historial). Proyección con el promedio: 100 casos cuestan unos $0.34 y 1.000 casos unos $3.44.
  - **Qué pesa**: más del 96 % de los tokens son de entrada. Cada llamada reenvía el system prompt, el conocimiento y los esquemas de las herramientas (unos 4.600 tokens) más el historial del turno. No se usa caché de prompts.
  - **Con Sonnet 5.5** ($2 y $10 por millón), los mismos tokens costarían unos $0.069 por caso, unas 20 veces más.
  - **Costo mensual total**: el servicio de Lightsail (potencia `nano`, escala 1) cuesta $7 al mes aunque no se procese ningún caso, y se suma al costo del modelo. Con el promedio de $0.0034 por caso:

    | Casos al mes | Modelo (Haiku 5.5) | Lightsail nano | Total mensual |
    |---|---|---|---|
    | 100 | $0.34 | $7.00 | **$7.34** |
    | 1.000 | $3.44 | $7.00 | **$10.44** |
    | 5.000 | $17.22 | $7.00 | **$24.22** |

    Para el reto, el gasto del modelo está acotado además por el límite mensual de $10 de la cuenta de Anthropic. Si 512 MB de memoria no alcanzaran, la potencia `micro` (1 GB) cuesta $10 al mes en lugar de $7. Si el servicio se borra después de la defensa, solo se paga el tiempo que estuvo activo.
  - **Variabilidad**: el modelo no es determinista y el número de llamadas por caso puede variar entre ejecuciones. Las cifras son de una sola corrida.
  - **Cómo bajarlo** (no aplicado): activar la caché de prompts del system prompt y de las herramientas, que es lo que más se repite, y recortar el conocimiento cargado en cada llamada.

## 5. Matriz de controles

Todas las reglas están en `src/tools/lib/validar.ts`, se evalúan de forma independiente y son deterministas.

| Regla | Tipo | Implementación | Verificada con |
|---|---|---|---|
| RC1 | Bloqueo | Busca por NIT normalizado (sin puntos ni dígito de verificación) o, si no hay NIT, por nombre normalizado (sin acentos, mayúsculas ni "S.A.S."). Exige `activo` | `sol-002`, `x-proveedor-inactivo`, `x-proveedor-nit-inexistente`, `x-proveedor-por-nombre` |
| RC2 | Bloqueo | Exige aprobación, la palabra "Aprobado" (con límites de palabra y negación) y que el remitente figure entre los aprobadores del centro de la solicitud | `sol-003`, `x-sin-aprobacion`, `x-aprobacion-negada`, `x-aprobacion-desaprobada`, `x-aprobador-otro-centro` |
| RC3 | Bloqueo | `valor_total` contra el tope del aprobador en ese centro. Si el aprobador no es del centro, informa además el tope máximo del centro | `sol-003`, `x-rc3-sobre-tope` |
| RC4 | Bloqueo | La subárea pertenece al centro; el centro existe | `x-rc4-subarea`, `x-centro-inexistente` |
| RC5 | Confirmación | Diferencia relativa de la cotización contra la solicitud mayor a 2 %, o falta de cotización | `sol-004`, `x-sin-cotizacion` |
| RC6 | Confirmación y derivado | Indicador de IVA ausente: se deriva del proveedor | `sol-006` |
| RC7 | Derivado | Condiciones de pago ausentes: se derivan del proveedor | `sol-006` |
| RC8 | Confirmación | Factura con fecha anterior a `fecha_solicitud`: `retroactiva = true`, queda en `control.csv` | `sol-005` |
| RC9 | Confirmación | Aprobación anterior a la fecha de la solicitud, por día de calendario | `x-rc9-aprobacion-anterior` |
| RC10 | Bloqueo | `cantidad × valor_unitario` contra `valor_total` con tolerancia de 1 | `x-rc10-total-no-cuadra` |

**La más difícil: RC2 y RC3 juntas.** `fvargas` figura en el maestro como aprobador (de CC-3030, tope 80 M), así que una búsqueda global del aprobador deja pasar a `sol-003`. Hay que buscarlo solo dentro del centro de la solicitud. Y cuando no figura en el centro, comparar con "su" tope no tiene sentido: se informa el tope máximo del centro para que la acción sugerida (escalar o reasignar) sea útil. La detección de "Aprobado" también tuvo trampa: un `includes` simple acepta "desaprobado".

## 6. Diseño del adaptador SAP real

### Opción elegida

**OData `API_PURCHASEORDER_PROCESS_SRV`** (S/4HANA) detrás de **SAP Integration Suite**, con una creación profunda (cabecera, posiciones y asignación de cuenta en una sola petición). Razones, dada una viabilidad no confirmada:

- Una sola llamada deja la OC completa o no la crea, lo que simplifica los errores parciales.
- Integration Suite aísla al agente de la red y de la autenticación de SAP y permite publicar solo esta operación.
- `BAPI_PO_CREATE1` por RFC es la alternativa si el sistema es ECC: exige conectividad RFC y un conector, pero el mapeo es equivalente. La carga por archivo es el plan B (abajo).

La interfaz `SapAdapter` no cambia: se agrega `src/sap/odata.ts` y se elige con una variable de entorno.

### Mapeo del payload (a validar con un consultor funcional de SAP)

| Payload | OData (`A_PurchaseOrder`) |
|---|---|
| `sociedad` | `CompanyCode` |
| `organizacion_compras` | `PurchasingOrganization` |
| `proveedor.codigo_sap` | `Supplier` |
| `moneda` | `DocumentCurrency` |
| `condiciones_pago` | `PaymentTerms` |
| `referencia.solicitud_id` | Campo de referencia de cabecera (por definir), clave de idempotencia |
| `posiciones[].numero` | `PurchaseOrderItem` |
| `posiciones[].descripcion` | `PurchaseOrderItemText` (40 caracteres) |
| `posiciones[].cantidad` | `OrderQuantity` |
| `posiciones[].unidad` | `PurchaseOrderQuantityUnit` (UN, H y MES a las unidades de medida de SAP) |
| `posiciones[].precio_unitario` | `NetPriceAmount` |
| `posiciones[].indicador_iva` | `TaxCode` |
| `posiciones[].centro_costo` | Asignación de cuenta `CostCenter` |
| `posiciones[].subarea` | Por definir (área funcional u orden interna) |
| `aprobador` y evidencia | Adjunto a la OC (servicio de adjuntos) más texto de cabecera |

Puntos abiertos: el grupo de compras y el tipo de documento no están en el payload y deben salir de configuración; y `NetPriceAmount` es neto de impuesto, mientras que hoy los montos incluyen IVA (supuesto 9.1).

### Autenticación y credenciales

OAuth 2.0 con credenciales de cliente (o usuario técnico de comunicación) contra Integration Suite. Las credenciales viven en un gestor de secretos del entorno de despliegue (por ejemplo AWS Secrets Manager) y se inyectan como variables de entorno del adaptador. No pasan por el agente, el prompt ni los logs, y el usuario técnico tiene permiso solo para crear OC.

### Idempotencia y errores parciales

- Antes de crear, `buscarOrdenPorReferencia` consulta SAP por la referencia de la solicitud. Un reintento tras un timeout encuentra la OC y no crea otra.
- La creación profunda es atómica: si SAP responde con error, no hay OC parcial. Con `BAPI_PO_CREATE1` se revisa la tabla `RETURN` y se hace `BAPI_TRANSACTION_ROLLBACK` si hay errores.
- Si la OC se crea y falla el adjunto de evidencia, la OC existe: se registra `creada_sin_evidencia` en el control, se reintenta solo el adjunto y se alerta a la analista.
- Reintentos con espera creciente solo ante errores transitorios (red, 5xx), nunca ante errores de validación de SAP.

### Plan B si la conexión no es viable

El agente igual elimina la digitación y las validaciones: genera por caso un archivo de carga masiva (CSV o Excel con las columnas de la OC en el orden de la transacción de carga que use administración) y el PDF de evidencia, y la analista solo los carga. `control.csv` y `trazabilidad.json` se mantienen. Es una implementación alternativa de `SapAdapter` que escribe el archivo y devuelve una referencia en lugar de un número de OC.

## 7. Lectura del proceso

Para la dirección: el agente no mide cuántas OC son retroactivas hoy, sino cuántas lo son entre las que llegan con la factura adjunta. Una OC retroactiva se detecta cuando la factura es anterior a la fecha de la solicitud, así que lo que se ve es un mínimo. En `sol-005` la cotización existía (5 de agosto), la factura llegó el 10 y la solicitud se formalizó el 27: la compra se hizo antes de pedir la OC, no se saltó la cotización.

Lo que el dato permite decir: qué porcentaje de las compras se formalizan tarde, en qué centros de costo y con qué proveedores, y cuántos días pasan entre la factura y la solicitud. Todo está en `out/control.csv`, una fila por intento con `retroactiva`.

Cambio de proceso que propondría, en este orden:
1. **Medir dos o tres meses sin rechazar nada**, para conocer el tamaño real del problema y quién lo origina.
2. **Fijar la regla "sin OC no se radica la factura"** en Cuentas por Pagar. Hoy `sol-005` muestra lo contrario: la OC se crea para poder radicar la factura.
3. **Permitir la OC retroactiva solo como excepción aprobada**, con motivo y aprobador, y reportarla mensualmente a los líderes de cada centro.
4. **Acortar el camino legítimo**: con este agente una compra normal queda lista en minutos, lo que quita la excusa de la demora.

La política (tolerar con marca o rechazar) es una decisión de la dirección. El agente solo la hace medible.

## 8. Decisiones y trade-offs

| Decisión | Alternativa descartada | Por qué |
|---|---|---|
| Las herramientas releen el caso y comparan lo que envía el modelo | Confiar en los argumentos `paquete` y `payload` del contrato | El contrato los pasa por el modelo, que podría alterar un monto o poner `confirmado: true`. Se mantiene la firma del contrato, pero los argumentos se verifican y son opcionales |
| Comparación parcial del paquete (solo los campos que envía el modelo) | Comparar el paquete completo | Un modelo que resume el texto de la cotización rompería la comparación sin que haya manipulación de montos |
| Confirmación controlada por la sesión del servidor | Dejar que el modelo decida si el usuario confirmó | El modelo podría interpretar mal un mensaje ambiguo. Con el estado en el servidor, CA3 se cumple por diseño |
| Hash sobre un texto canónico (encabezados y cuerpo) | Hash del PDF | El PDF incluye fechas y no es determinista, y el payload necesita el hash antes de generar la evidencia |
| `node:http` y `fetch`, sin Express ni SDK | Express y SDK de Anthropic | Una sola dependencia de producción (`zod`) y un adaptador corto de explicar |
| `modulo/` generado por script | Copias a mano o symlinks | Las piezas no pueden divergir, y los symlinks fallan en Windows y en un zip |
| Despliegue previsto como contenedor en un servicio de larga vida | Vercel u otro serverless | La idempotencia y las sesiones dependen de archivos y memoria del proceso |

## 9. Supuestos

1. Los montos de solicitud y cotización incluyen IVA. El payload usa el valor de la solicitud tal cual (H3).
2. Los topes de los maestros están en COP. El payload solo admite `COP` y `USD`; otra moneda produce un error legible (H10).
3. `confirmado_por` no tiene autenticación detrás: se registra `analista (<sessionId>)`.
4. Se crea una posición por solicitud, aunque la cotización traiga más ítems (los fixtures traen uno).
5. La unidad de medida se deriva del inicio del texto del ítem de la cotización ("Hora de…" es `H`, "Mes…" es `MES`, el resto `UN`) y se registra como derivado.
6. La descripción se trunca a 40 caracteres (5 de los 6 casos lo necesitan) y el truncamiento queda en la trazabilidad.
7. Las fechas se comparan por día de calendario, no por timestamp, y la vigencia de la cotización no se valida contra el reloj del sistema.
8. El correo de aprobación es evidencia suficiente. Auditoría podría exigir firma digital.
9. En los fixtures, la carpeta `sol-00N` corresponde al `solicitud_id` `SOL-2026-00N`.
10. No se implementa la correlación entre el asunto de la aprobación y la solicitud (H14); queda como riesgo.
11. Si el formato de `modulo/` es el de una plataforma concreta (parece el de OpenCode), no está verificado contra ella (H13).

## 10. Cobertura

| Historia | Estado | Notas |
|---|---|---|
| HU-1 Leer el paquete | Hecho | Adjunto ausente como `null` con el nombre en `faltantes` |
| HU-2 Validar | Hecho | RC1 a RC10. Verificado con los 6 casos y 17 casos extra |
| HU-3 Payload | Hecho | Esquema zod y `trazabilidad.json` por caso |
| HU-4 Evidencia | Parcial | P0 (`aprobacion.txt` con sha256) hecho. P1 (`aprobacion.pdf`) no hecho |
| HU-5 Crear en SAP simulado | Hecho | Consecutivo desde `4500000001`, idempotencia, `control.csv` |
| HU-6 Errores | Hecho | `{ ok: false, error }` legible. Verificado con casos malformados |
| Agente, API y front | Hecho | Verificado con un modelo simulado (`verify:agente`) y con el modelo real en los 6 casos y un caso inexistente (`medir:costo`) |
| `oc_leer_excel` (P1) y streaming | No hecho | Opcionales |
| Módulo `modulo/` (bonus) | Hecho | Generado y verificado con `npm run build:modulo` |
| Despliegue y link | Hecho | Lightsail Container Service (nano, escala 1), URL en el README. `/api/health` responde con la clave configurada |
| Imagen de contenedor | Hecho | Construida en AWS CloudShell; `docker build` y arranque verificados |
| `docker compose up` | **[pendiente de verificar]** | Archivo creado; Docker no estaba instalado en el equipo de desarrollo |

**Qué falta para producción**: adaptador SAP real y su mapeo validado; autenticación de usuarios y registro real de quién confirma; persistencia de sesiones y de `out/` (hoy en memoria y archivos); firma digital de la evidencia si Auditoría la exige; lectura de Excel y PDF reales; pruebas automáticas dentro de una canalización de integración; observabilidad (métricas de costo y latencia); y una política de retención de datos.

## 11. Uso de IA

- **Asistente**: Kiro (agente dentro del IDE, con un modelo Claude de Anthropic) para analizar el PRD y los fixtures, escribir los requisitos, el diseño y el plan de tareas, implementar el código, los fixtures extra y los scripts de verificación, y redactar el README y este documento. Las decisiones de alcance (Anthropic, Node, HTML plano, fixtures extra, despliegue) las tomó el candidato.
- **Modelo del agente en producción**: Claude Haiku 5.5 vía API de Anthropic (sección 4).
- **Qué se descartó de lo que se propuso**:
  - Una comparación completa del paquete contra el caso, por frágil (sección 8).
  - Reescribir con un script de PowerShell los textos con acentos: corrompió la codificación y se corrigió con un script de Node. Se revisó el resultado con una búsqueda de caracteres corruptos.
  - Validar la vigencia de la cotización contra la fecha de hoy: todas aparecerían vencidas.
  - Vercel como destino, por el estado en memoria y en archivos.
- **Qué se verificó a mano**: los resultados esperados de los 6 casos se recalcularon contra los maestros antes de implementar. Cada línea entregada debe poder explicarse en la defensa.

> Nota: este apartado debe revisarse y completarse por quien entrega el reto, con las herramientas que realmente usó.

## 12. Riesgos

| Riesgo | Mitigación |
|---|---|
| El modelo ignora el prompt y llama a `oc_crear` sin confirmación | La sesión lo rechaza en el servidor (verificado con un modelo simulado) |
| Inyección de instrucciones desde el texto de correos o cotizaciones | El prompt los trata como datos, y las decisiones están en las herramientas. No hay herramienta que ejecute comandos |
| Gasto no acotado con un link público | Topes de iteraciones, de tokens por sesión y de salida, límite de peticiones por IP y tamaño de mensaje. Falta fijar un límite de gasto mensual en la consola del proveedor |
| Fuga de la clave | Solo en el backend; los errores del proveedor se sanean; no aparece en el front ni en los logs |
| Cambio de comportamiento del proveedor o de la versión de la API | Versión y modelo configurables; el adaptador es el único punto de contacto |
| `out/` y las sesiones se pierden con un reinicio o un nuevo despliegue | Aceptado para el reto; en producción, almacenamiento persistente |
| La OC se crea con un valor distinto de la factura posterior (por ejemplo `sol-004`) | RC5 exige confirmación con ambos valores y el payload mantiene el valor aprobado |
| Detección de retroactividad incompleta (solo con factura en el paquete) | Se documenta; el proceso debe incluir la factura en todos los paquetes para medirlo bien |
| Mapeo SAP incorrecto al pasar a producción | Validarlo con un consultor funcional y probar en un ambiente de calidad antes de habilitar la creación real |
