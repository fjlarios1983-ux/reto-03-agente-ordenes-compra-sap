# Análisis y requerimientos — Reto técnico 03: Agente conversacional "Órdenes de Compra SAP"

| Elemento | Valor |
|---|---|
| Fuente | `PRD-03-agente-ordenes-compra-sap.md` (Versión 2.0 · 2026-09-03) |
| Fixtures analizados | `fixtures/reto-03/` (4 maestros y 6 casos `sol-001` a `sol-006`) |
| Fecha de este documento | 2026-11-26 |
| Estado | Documento de análisis previo a la implementación. Decisiones D1 a D16 registradas (sección 15). Las rutas de las secciones 15 y 16 son las del equipo de desarrollo; el diseño está en `diseno.md` y el estado final de la solución en `../SOLUCION.md` |

## Cómo leer este documento

| Secciones | Contenido | ¿Se puede modificar? |
|---|---|---|
| 1 a 10 | Requerimientos del PRD, reproducidos sin cambios de alcance, reglas, nombres ni valores. | No. Cualquier cambio debe salir del PRD. |
| 11 a 14 | Análisis propio: resultado esperado por caso, huecos del PRD, cobertura de los fixtures y riesgos. **No modifican los requerimientos.** Las propuestas quedan marcadas como pendientes de decisión. | Sí, con revisión. |
| 15 y 16 | Decisiones tomadas por el usuario y puntos pendientes de confirmar. | Sí, solo por el usuario. |

---

## 1. Ficha del reto

| Elemento | Definición |
|---|---|
| Duración | Se comunica al inicio de la sesión. |
| Reto | Construir un **agente conversacional completo e independiente** que automatice la preparación y creación de órdenes de compra en SAP: interfaz de chat, backend con el ciclo del agente y sus herramientas, y conexión a un modelo de lenguaje. Debe poder probarse desde un link. |
| Lenguaje | TypeScript (Bun o Node 20+) en backend y herramientas. Front libre: React, Svelte, Vue o HTML plano. |
| Modelo de lenguaje | El que elijas (Anthropic, OpenAI, Google, Azure, Mistral, local). La clave es tuya. Se lee de variable de entorno y **nunca** aparece en el repositorio, el front ni los logs. |
| IA permitida | Cualquier asistente de IA para construir. Debes **declarar cuáles usaste y para qué** en `SOLUCION.md`. Debes poder explicar cada línea que entregas. |
| Lo que NO se recibe | Código ni acceso a ningún producto de Periferia. El reto se resuelve con los fixtures adjuntos y el PRD. |
| Entregable | Repositorio con la aplicación, link para probarla, `demo.ts` que ejecuta las herramientas sin modelo, y `SOLUCION.md` con el planteamiento de la solución. |

## 2. Resumen ejecutivo, contexto y problema

Cada compra llega a administración por correo con tres piezas: un Excel de solicitud, la cotización del proveedor y el correo de aprobación del líder. La analista digita a mano en SAP proveedor, descripción, centro de costos y subárea, valor, indicador de IVA, aprobador y condiciones de pago, y adjunta el correo de aprobación convertido a PDF. Se repite por cada factura que entra a la compañía.

El agente debe **leer el paquete, validarlo contra los maestros** (proveedores, centros de costo, matriz de aprobación, indicadores de IVA, condiciones de pago), **construir el payload de la OC, generar el PDF de evidencia de aprobación y crear la OC en un SAP simulado**. Las excepciones no se resuelven a la fuerza: se clasifican y se devuelven al humano con una recomendación.

Muchas OC se crean **después** de que llega la factura, saltándose la cotización. El agente debe detectar ese caso y marcarlo, porque la dirección quiere medirlo.

### 2.1 Situación actual (as-is)

| Dimensión | Hoy |
|---|---|
| Entrada | Correo con `solicitud.xlsx` + `cotizacion.pdf` + correo de aprobación del líder. |
| Digitación | Proveedor, descripción, centro de costos, subárea, valor, indicador IVA, aprobador, condiciones de pago. Manual, en SAP GUI. |
| Evidencia | El correo de aprobación se imprime a PDF y se adjunta a la OC. |
| Frecuencia | Una por factura que ingresa. |
| Desvío de proceso | La OC se crea con frecuencia después de recibir la factura. La cotización se salta. |
| Integración | La viabilidad de conectarse a SAP no está confirmada. |

### 2.2 Dolor que se resuelve

1. **Tiempo**: digitación repetitiva con alto costo de error (un centro de costo mal digitado se corrige en cierre contable).
2. **Control**: la validación de que quien aprueba puede aprobar ese monto en ese centro es mental, no sistemática.
3. **Medición**: nadie sabe qué porcentaje de OC son retroactivas.

### 2.3 Lo que este reto NO resuelve

- Conexión real a SAP (RFC, OData, IDoc). Se diseña, no se implementa.
- Lectura de Excel y PDF binarios: los fixtures traen la solicitud como JSON y la cotización como texto. Leer `.xlsx` real es P1 opcional.
- Recepción de mercancía, registro de factura o pago.

## 3. Objetivos y no-objetivos

### 3.1 Objetivos

| # | Objetivo | Métrica de éxito en el reto |
|---|---|---|
| O1 | Eliminar la digitación en el flujo normal. | El caso `sol-001` termina con OC creada en el SAP simulado sin intervención humana. |
| O2 | Bloquear lo que no cumple control. | `sol-002` (proveedor inexistente) y `sol-003` (aprobador sin autoridad) **no** crean OC y devuelven la razón y la acción sugerida. |
| O3 | Convertir dudas en confirmaciones, no en errores silenciosos. | `sol-004` (cotización ≠ solicitud) y `sol-006` (IVA no informado) piden confirmación antes de crear. |
| O4 | Medir el desvío de proceso. | `sol-005` (factura anterior a la solicitud) se crea solo con confirmación y queda marcada `retroactiva = true` en el log de control. |

### 3.2 No-objetivos

- Autenticación de usuarios, roles o multiusuario.
- Persistencia en base de datos. El SAP simulado escribe en archivos.
- Workflow de aprobación (el líder ya aprobó por correo; el agente verifica, no solicita).

## 4. Usuarios y actores

| Actor | Rol en el flujo | Interacción con el agente |
|---|---|---|
| Solicitante | Necesita comprar algo. | Envía el paquete por correo. No usa el agente. |
| Líder aprobador | Aprueba el gasto. | Responde el correo con "Aprobado". No usa el agente. |
| Analista administrativa (usuaria principal) | Crea la OC en SAP. | Conversa con el agente en el chat: "procesa la solicitud X". Confirma excepciones. |
| Contabilidad / Auditoría | Controla el gasto. | Consume el log de control (`out/control.csv`). |
| SAP | Sistema de registro. | Simulado por el adaptador local. |

## 5. Historias de usuario y criterios de aceptación

### HU-1 · Leer el paquete
**Como** analista, **quiero** que el agente lea el correo, la solicitud, la cotización y la aprobación, **para** tener los datos en un solo lugar.

Criterios de aceptación:
- `oc_leer_paquete` devuelve `{ correo, solicitud, cotizacion, aprobacion, factura? }` normalizados según la sección 8.1.
- Un adjunto ausente se reporta como `null` con el nombre de lo que falta; no se lanza excepción.

### HU-2 · Validar contra maestros y controles
**Como** analista, **quiero** que el agente verifique todo lo que hoy verifico de memoria, **para** no crear OC inválidas.

Criterios de aceptación:
- `oc_validar` aplica todas las reglas de la sección 6 y devuelve `{ apta: boolean, bloqueos[], confirmaciones[], derivados{} }`.
- `bloqueos` impiden crear la OC. `confirmaciones` la permiten solo con `confirmado = true`. `derivados` son valores que el agente completó desde maestros (por ejemplo, condiciones de pago del proveedor) y debe informar.

### HU-3 · Construir el payload
**Como** analista, **quiero** ver la OC exactamente como quedaría en SAP antes de crearla, **para** revisar en un vistazo.

Criterios de aceptación:
- `oc_construir_payload` produce el objeto de la sección 8.2, válido contra su esquema `zod`.
- Todo valor del payload es trazable a una fuente: `solicitud`, `cotizacion`, `maestro.<nombre>` o `derivado`. La trazabilidad se guarda en `out/<caso>/trazabilidad.json`.

### HU-4 · Generar la evidencia de aprobación
**Como** auditoría, **quiero** el correo de aprobación como PDF adjunto a la OC, **para** sustentar el gasto.

Criterios de aceptación:
- **P0**: `out/<caso>/aprobacion.txt` con encabezados (de, para, fecha, asunto), cuerpo y `sha256` del contenido.
- **P1**: `out/<caso>/aprobacion.pdf` con el mismo contenido (`pdf-lib` o similar).

### HU-5 · Crear la OC en SAP simulado
**Como** analista, **quiero** que el agente cree la OC y me devuelva el número, **para** cerrar el caso.

Criterios de aceptación:
- `oc_crear` solo se ejecuta si `apta = true` y (`confirmaciones` vacío **o** `confirmado = true`).
- El adaptador simulado asigna número secuencial desde `4500000001`, escribe en `out/sap/ordenes.jsonl` y devuelve `{ numero_oc, fecha }`.
- Crear dos veces el mismo `solicitud_id` devuelve el número existente (idempotencia), no una segunda OC.
- Cada intento (exitoso, bloqueado o pendiente) agrega una fila a `out/control.csv`: `solicitud_id, resultado, numero_oc, retroactiva, bloqueos, confirmaciones, ts`.

### HU-6 · Manejo de errores
- Paquete incompleto, JSON malformado, monto no numérico: `{ ok: false, error }` legible. El agente informa y sugiere qué pedir al solicitante.

## 6. Reglas de control

| # | Regla | Tipo |
|---|---|---|
| RC1 | El proveedor debe existir en `proveedores.json` (por NIT; si no hay NIT, por nombre normalizado) y estar `activo`. | **Bloqueo** |
| RC2 | La aprobación debe existir, contener "Aprobado" y venir de un correo listado como aprobador del `centro_costo`. | **Bloqueo** |
| RC3 | `valor_total` ≤ `tope` del aprobador para ese centro. | **Bloqueo** |
| RC4 | `subarea` debe pertenecer al `centro_costo`. | **Bloqueo** |
| RC5 | `abs(cotizacion.total − solicitud.valor_total) / solicitud.valor_total` ≤ 2 %. Si excede: confirmación con ambos valores. Si no hay cotización: confirmación. | Confirmación |
| RC6 | `indicador_iva` ausente → se deriva del proveedor (`indicador_iva_default`) y se pide confirmación. | Confirmación + derivado |
| RC7 | `condiciones_pago` ausente → se deriva del proveedor. Solo se informa. | Derivado |
| RC8 | Existe `factura` con `fecha` < `fecha_solicitud` → `retroactiva = true`. Confirmación. Se registra en control. | Confirmación |
| RC9 | La fecha de aprobación debe ser ≥ `fecha_solicitud`. Si no: confirmación. | Confirmación |
| RC10 | `cantidad × valor_unitario` debe igualar `valor_total` (± 1 unidad monetaria). Si no: bloqueo. | **Bloqueo** |

## 7. Arquitectura requerida

Se construye un agente conversacional de extremo a extremo. Hay libertad de framework, pero no de forma: los componentes y el contrato de herramientas son obligatorios, porque son lo que se evalúa.

### 7.1 Componentes

```
┌──────────────┐  HTTP / WS   ┌─────────────────────────────────────────┐
│  Front: chat │ ───────────▶ │  Backend                                │
│  - historial │ ◀─────────── │  - ciclo del agente (prompt → modelo →  │
│  - tool calls│              │    llamadas a herramientas → respuesta) │
│  - confirmar │              │  - herramientas tipadas (zod)           │
└──────────────┘              │  - adaptador de proveedor LLM           │
                              │  - sesiones en memoria o archivo        │
                              └───────┬─────────────────────┬───────────┘
                                      │                     │
                               fixtures/ (solo lectura)   out/ (escritura)
```

| Componente | Obligatorio | Detalle |
|---|---|---|
| Front de chat | Sí | Historial de la conversación, campo de entrada, indicador de "pensando". Debe **mostrar cada llamada a herramienta** (nombre, argumentos, resultado resumido) y **resaltar cuando el agente pide confirmación**. Streaming opcional. |
| Backend | Sí | Expone la API del chat. Ejecuta el ciclo del agente con tope de iteraciones. Mantiene la sesión (memoria o archivo). |
| Herramientas | Sí | Funciones tipadas con `zod`, separadas del servidor HTTP e importables desde `demo.ts`. Son la **única** fuente de valores que el agente puede afirmar. |
| Adaptador LLM | Sí | Una interfaz propia (`enviar(mensajes, herramientas) → respuesta`) con una implementación para el proveedor elegido. Cambiar de proveedor no debe tocar el ciclo del agente. |
| System prompt | Sí | En un archivo Markdown aparte (`agent/prompt.md`), no embebido en código. |
| Persistencia | No | Memoria o archivos en `out/` bastan. Sin base de datos. |
| Autenticación | No | El link puede ser público. Si se protege, la clave de acceso va en el README. |

### 7.2 Contrato de herramientas

Cada herramienta es un objeto con tres miembros. El nombre que ve el modelo es `<archivo>_<export>`.

```ts
// src/tools/oc.ts
import { z } from "zod"

export const leer_paquete = {
  description: "…una frase: es lo único que el modelo lee para decidir cuándo llamarla",
  args: {
    caso: z.string().describe("Nombre de la carpeta del caso en fixtures/reto-03/solicitudes/")
  },
  async execute(args: { caso: string }, ctx: { directory: string; sessionId: string }) {
    // ctx.directory = raíz del proyecto; resuelve rutas desde aquí, nunca absolutas
    return JSON.stringify({ ok: true, data: { /* ... */ } })
  },
}
```

| Miembro | Regla |
|---|---|
| `description` | Una frase precisa. |
| `args` | Objeto de esquemas `zod` con `.describe()` en cada campo. El backend valida antes de ejecutar y devuelve el error al modelo si no cumple. |
| `execute(args, ctx)` | Devuelve **string** (JSON serializado) con `{ ok: true, data }` o `{ ok: false, error }`. **Nunca lanza.** |

Contrato mínimo:

| Herramienta | Entrada | Salida (`data`) | Prioridad |
|---|---|---|---|
| `oc_leer_paquete` | `{ caso }` | Paquete normalizado (8.1) | P0 |
| `oc_validar` | `{ caso, paquete }` | `{ apta, bloqueos[], confirmaciones[], derivados, retroactiva }` | P0 |
| `oc_construir_payload` | `{ caso, paquete, derivados }` | `OrdenCompra` (8.2) + ruta de trazabilidad | P0 |
| `oc_generar_evidencia` | `{ caso }` | `{ ruta, sha256 }` | P0 txt · P1 pdf |
| `oc_crear` | `{ caso, payload, confirmado?: boolean }` | `{ numero_oc, fecha, idempotente: boolean }` o `{ ok: false, error }` | P0 |
| `oc_leer_excel` | `{ ruta }` | `{ filas[] }` | P1 opcional |

### 7.3 Reglas del ciclo del agente

| # | Regla |
|---|---|
| CA1 | Tope de iteraciones herramienta → modelo por turno (sugerido 25). Al alcanzarlo, el agente responde con lo que tiene y lo que falta. |
| CA2 | El modelo **no puede afirmar un valor** que no haya salido de una herramienta. El prompt lo prohíbe; el diseño lo hace innecesario. |
| CA3 | **Confirmación humana**: cuando una acción la requiere, el agente termina el turno con una pregunta explícita. Solo procede si el siguiente mensaje del usuario confirma. El front resalta ese estado. |
| CA4 | Toda llamada a herramienta queda en el historial visible del chat y en `out/log.jsonl`. |
| CA5 | Un error de herramienta o del proveedor LLM se muestra en el chat en lenguaje claro. La sesión no muere. |

### 7.4 API mínima

Diseño libre, pero documentado en el README. Referencia:

| Método | Ruta | Cuerpo / respuesta |
|---|---|---|
| `POST` | `/api/chat` | `{ sessionId, message }` → `{ reply, toolCalls[], needsConfirmation }` (o stream de eventos) |
| `GET` | `/api/sessions/:id` | Historial completo de la sesión |
| `GET` | `/api/health` | `{ ok: true, provider, model }` sin exponer claves |

### 7.5 Estructura sugerida del repositorio

```
reto-03/
├── agent/
│   └── prompt.md                        # system prompt del agente
├── src/
│   ├── server.ts                        # API HTTP y ciclo del agente
│   ├── llm/
│   │   ├── adapter.ts                   # interfaz del proveedor
│   │   └── <proveedor>.ts               # implementación elegida
│   ├── tools/
│   │   └── oc.ts                        # herramientas (cada export → oc_<export>)
│   └── sap/
│       ├── adapter.ts                   # interfaz SapAdapter (dada en 8.2)
│       └── mock.ts                      # implementación con archivos
│   └── knowledge/
│       └── ordenes-compra.md            # conocimiento del proceso que el agente consulta
├── web/                                 # front de chat
├── fixtures/                            # entregados por Periferia (no modificar)
├── out/                                 # generado en ejecución
├── demo.ts                              # herramientas sin modelo
├── .env.example                         # variables requeridas, sin valores
├── package.json
├── README.md
└── SOLUCION.md
```

Separación que se evalúa: **comportamiento** en `agent/prompt.md`, **conocimiento** en `src/knowledge/`, **ejecución** en `src/tools/`. Un cambio de reglas de negocio no debería tocar el servidor.

### 7.6 `demo.ts` (verificación sin modelo)

Procesa los 6 casos de `fixtures/reto-03/solicitudes/` llamando directamente a las herramientas. Imprime por caso: `apta`, bloqueos, confirmaciones, `retroactiva`, número de OC o motivo. Debe mostrar la idempotencia ejecutando `sol-001` dos veces y una confirmación explícita para `sol-004`. Debe correr sin clave de ningún proveedor:

```bash
bun install && bun run demo.ts
```

## 8. Requisitos funcionales detallados

### 8.1 Fixtures y paquete normalizado

| Ruta | Contenido |
|---|---|
| `fixtures/reto-03/solicitudes/<caso>/correo.json` | `{ id, de, asunto, fecha, cuerpo, adjuntos[] }`. |
| `.../solicitud.json` | Excel de solicitud normalizado: `{ solicitud_id, solicitante, proveedor_nombre, proveedor_nit?, descripcion, centro_costo, subarea, cantidad, valor_unitario, valor_total, moneda, indicador_iva?, condiciones_pago?, fecha_solicitud }`. Campos con `?` pueden faltar. |
| `.../cotizacion.txt` | Texto de la cotización: proveedor, NIT, ítems, subtotal, IVA, total, validez. |
| `.../aprobacion.json` | `{ de, para, fecha, asunto, cuerpo }`. El cuerpo contiene o no la palabra "Aprobado". |
| `.../factura.txt` | Solo en el caso retroactivo: factura con fecha anterior a `fecha_solicitud`. |
| `fixtures/reto-03/maestros/proveedores.json` | `{ codigo_sap, nit, nombre, condiciones_pago_default, indicador_iva_default, activo }[]`. |
| `fixtures/reto-03/maestros/centros-costo.json` | `{ centro_costo, subareas[], aprobadores: [{ email, tope }] }[]`. |
| `fixtures/reto-03/maestros/indicadores-iva.json` | `{ codigo, descripcion, tasa }[]`. |
| `fixtures/reto-03/maestros/condiciones-pago.json` | `{ codigo, descripcion, dias }[]`. |

Paquete normalizado:

```ts
type Paquete = {
  correo: { id: string; de: string; asunto: string; fecha: string }
  solicitud: Solicitud                 // ver tabla de fixtures
  cotizacion: { proveedor: string; nit: string | null; total: number; moneda: string; validez_hasta: string | null; texto: string } | null
  aprobacion: { de: string; fecha: string; aprobado: boolean; texto: string } | null
  factura: { numero: string; fecha: string; total: number } | null
}
```

### 8.2 Payload de la OC y adaptador SAP

Esquema simplificado inspirado en la API de órdenes de compra de SAP. Debe validarse con `zod`:

```ts
type OrdenCompra = {
  referencia: { solicitud_id: string; correo_id: string; cotizacion_ref: string | null }
  sociedad: "1000"
  organizacion_compras: "1000"
  proveedor: { codigo_sap: string; nit: string; nombre: string }
  moneda: "COP" | "USD"
  condiciones_pago: string             // código, ej. "Z030"
  aprobador: { email: string; fecha_aprobacion: string; evidencia_sha256: string }
  posiciones: Array<{
    numero: number                     // 10, 20, 30...
    descripcion: string                // máx. 40 caracteres (límite SAP en texto breve)
    cantidad: number
    unidad: "UN" | "H" | "MES"
    precio_unitario: number
    centro_costo: string
    subarea: string
    indicador_iva: string              // código, ej. "C1"
  }>
  excepciones: Array<{ codigo: string; detalle: string; confirmado_por: string | null }>
}
```

Interfaz del adaptador (obligatoria en `src/sap/adapter.ts`):

```ts
export interface SapAdapter {
  consultarProveedor(nit: string): Promise<{ codigo_sap: string; activo: boolean } | null>
  crearOrden(orden: OrdenCompra): Promise<{ numero_oc: string; fecha: string }>
  buscarOrdenPorReferencia(solicitud_id: string): Promise<{ numero_oc: string } | null>
}
```

`src/sap/mock.ts` la implementa sobre `out/sap/`. En `SOLUCION.md` se diseña la implementación real (sección 8.3).

### 8.3 Diseño requerido (solo documentación): adaptador SAP real

En `SOLUCION.md` se describe:
- Qué opción de integración se elegiría (OData `API_PURCHASEORDER_PROCESS_SRV`, RFC/BAPI `BAPI_PO_CREATE1`, SAP Integration Suite, o carga por archivo) y por qué, dada una viabilidad no confirmada.
- Cómo se mapea el payload de 8.2 a la estructura real elegida.
- Autenticación y dónde viven las credenciales (nunca en el agente ni en el prompt).
- Idempotencia frente a reintentos y qué se hace si SAP responde con error parcial.
- Plan B si la conexión no es viable: cómo el agente igual ahorra tiempo (por ejemplo, generando la OC lista para pegar o un archivo de carga masiva).

## 9. Requisitos no funcionales

| Categoría | Requisito |
|---|---|
| Arranque | Un comando levanta front y backend en local (`bun run dev` o `docker compose up`). Menos de 2 minutos en máquina limpia con las variables de `.env.example`. |
| Determinismo | `demo.ts` produce el mismo resultado en ejecuciones consecutivas (salvo timestamps). `out/` se limpia al inicio. |
| Seguridad | Clave del modelo solo en variable de entorno del backend. Nunca en el front, el repositorio, los logs ni las respuestas de la API. Sin credenciales ni datos personales reales. Las herramientas no ejecutan comandos de shell. |
| Costo | Tope de iteraciones por turno y tope de tokens por sesión configurables. Un usuario no puede gastar la clave sin límite. |
| Robustez | Errores tipados `{ ok: false, error }`. Timeout al proveedor LLM con mensaje claro. Un caso malo no impide el siguiente. |
| Legibilidad | TypeScript sin `any`, funciones cortas, nombres consistentes. |
| Dependencias | Las que se necesiten, justificadas en `SOLUCION.md`. `zod` obligatorio para los argumentos de herramientas. |

## 10. Entregables y documentación

### 10.1 `SOLUCION.md`: estructura obligatoria

1. **Problema en una frase** y a quién le duele.
2. **Arquitectura**: diagrama front → backend → herramientas → archivos, y dónde vive el prompt, el conocimiento y la ejecución.
3. **Ciclo del agente**: cómo se implementó el bucle, el tope de iteraciones y la confirmación humana.
4. **Elección del modelo**: proveedor, modelo, por qué, y costo estimado por caso procesado.
5. **Matriz de controles**: cómo se implementó RC1–RC10 y cuál fue la más difícil.
6. **Diseño del adaptador SAP real** (sección 8.3).
7. **Lectura del proceso**: en media página, qué se le diría a la dirección sobre las OC retroactivas y qué cambio de proceso se propondría.
8. **Decisiones y trade-offs**: mínimo 3, con la alternativa descartada y por qué.
9. **Supuestos** tomados al interpretar el PRD.
10. **Cobertura**: tabla de historias de usuario con estado (hecho / parcial / no hecho) y qué falta para producción.
11. **Uso de IA**: qué asistentes se usaron para construir, para qué tareas, qué se descartó de lo que propusieron y por qué.
12. **Riesgos** de llevar esto a producción y cómo se mitigarían.

### 10.2 `README.md`

Cómo levantar en local (un comando), variables de entorno requeridas, cómo correr `demo.ts`, el link de prueba y, si aplica, la clave de acceso al link.

### 10.3 Link para probar

URL pública donde el agente responde (Vercel, Render, Fly.io, Railway, Azure, un túnel estable, o el proveedor preferido). Debe estar activo durante la defensa. Si el despliegue no fue posible, se acepta correrlo en local durante la defensa con penalización de `-10`.

### 10.4 Bonus: módulo reutilizable

Carpeta `modulo/` con el agente empaquetado para integrarse a otras plataformas de agentes, sin depender del servidor propio:

```
modulo/
├── agent.md            # frontmatter: description, mode: primary, permission {edit: deny, bash: deny}; cuerpo: el system prompt
├── tools/oc.ts     # las mismas herramientas, importables sin el servidor
└── skill/ordenes-compra/SKILL.md   # frontmatter: name, description; cuerpo: el conocimiento del proceso
```

Se evalúa que las tres piezas sean las mismas que usa la aplicación (no copias divergentes).

### 10.5 Forma de entrega

Repositorio Git con historial de commits, o `reto-03-<apellido>.zip`. Sin `node_modules/`, sin `out/`, sin `.env`.

### 10.6 Riesgos, supuestos y preguntas abiertas declarados en el PRD

| Tipo | Contenido |
|---|---|
| Supuesto | Los maestros de los fixtures son completos. En producción se consultan en SAP en tiempo real. |
| Supuesto | El correo de aprobación es evidencia suficiente. Auditoría puede exigir firma digital. |
| Riesgo | La conexión a SAP no sea viable en el corto plazo. Mitigación: Plan B de la sección 8.3. |
| Riesgo | El modelo "arregle" un monto para que cuadre con la cotización. Mitigación: los montos salen de las herramientas; el modelo no puede alterar el payload validado. |
| Pregunta abierta | ¿Quién decide la política sobre OC retroactivas: tolerarlas con marca, o rechazarlas? Fuera del alcance del reto; el agente las mide. |

### 10.7 Prompt de ejemplo para la demo

En el chat, sesión nueva:

```
Procesa la solicitud "sol-004". Muéstrame la OC como quedaría en SAP, qué
validaciones pasó y cuáles no, y no la crees hasta que yo lo confirme.
```

Resultado esperado: payload resumido en tabla, lista de confirmaciones con los dos valores (solicitud vs cotización), llamadas a herramientas visibles, y una pregunta cerrando el turno. Tras "confirmo", número de OC y ruta de la evidencia.

---

# Parte B. Análisis (no modifica los requerimientos)

## 11. Resultado esperado por caso

Verificado leyendo los 29 archivos de `Practica_03\reto-03\reto-03\` contra los maestros.

| Caso | Datos clave | Resultado esperado | Reglas |
|---|---|---|---|
| `sol-001` | TecnoSuministros, 11.400.000, aprueba mlopez (tope 50 M), CC-1010 / Infraestructura | OC creada sin intervención (`4500000001` si es la primera) | Ninguna |
| `sol-002` | NIT `901999000` (Soluciones Digitales del Norte) no está en `proveedores.json` | Bloqueo | RC1 |
| `sol-003` | CC-2020, 74.000.000, aprueba fvargas | Bloqueo | RC2 y RC3 |
| `sol-004` | Solicitud 25.000.000, cotización 26.500.000 (+6 %) | Pendiente de confirmación | RC5 |
| `sol-005` | Factura del 2026-08-10, solicitud del 2026-08-27 | Confirmación, `retroactiva = true` | RC8 |
| `sol-006` | Sin NIT, sin `indicador_iva` y sin `condiciones_pago` en la solicitud | Confirmación, con derivados | RC6 y RC7 |

Detalles que no son evidentes:

- **sol-003**: fvargas existe en el maestro, pero solo como aprobador de CC-3030 (tope 80 M). CC-2020 tiene como único aprobador a rtorres (tope 30 M). Si el código busca al aprobador en todos los centros, el caso pasa por error. La búsqueda debe hacerse solo dentro del centro de la solicitud. Conviene reportar RC2 y RC3 juntos, con la acción sugerida de escalar o reasignar.
- **sol-004**: la aprobación dice "por 25 millones". El payload debe salir de la solicitud (25 M) y el agente no puede cambiarlo a 26,5 M. La confirmación debe mostrar ambos valores. Conviene advertir que la aprobación cubre 25 M. Esta advertencia es una propuesta (ver sección 12) y no una regla del PRD.
- **sol-005**: la cotización existe (fecha 2026-08-05) y es anterior a la factura. Lo retroactivo es la solicitud respecto de la factura, no una cotización saltada.
- **sol-006**: el proveedor se busca por nombre normalizado (acentos, mayúsculas, "S.A.S."). El NIT de la cotización (`900.555.111-2`) se normaliza quitando puntos y dígito de verificación. Derivados: NIT `900555111`, código SAP `100234`, IVA `C1` (RC6) y condiciones `Z030` (RC7).
- **Fechas de aprobación (RC9)**: en los 6 casos la aprobación es igual o posterior a `fecha_solicitud`. Tres casos aprueban el mismo día.
- **Vigencia de cotizaciones**: ninguna vence respecto de `fecha_solicitud`. El PRD no define una regla de vigencia.

### Trazabilidad HU → herramientas → reglas

| HU | Herramienta | Reglas / objetivos relacionados |
|---|---|---|
| HU-1 | `oc_leer_paquete` | Sección 8.1 |
| HU-2 | `oc_validar` | RC1 a RC10 · O2 · O3 · O4 |
| HU-3 | `oc_construir_payload` | Sección 8.2 · trazabilidad |
| HU-4 | `oc_generar_evidencia` | `evidencia_sha256` del payload |
| HU-5 | `oc_crear` | Idempotencia · `control.csv` · O1 |
| HU-6 | Todas | `{ ok: false, error }` |

## 12. Huecos y contradicciones del PRD

Cada punto es una propuesta de tratamiento. Ninguno cambia lo que pide el PRD. La decisión sobre cuáles se adoptan está en la sección 15 (D13).

| # | Hallazgo | Propuesta de tratamiento |
|---|---|---|
| H1 | `OrdenCompra.aprobador.evidencia_sha256` se necesita al construir el payload, pero `oc_generar_evidencia` va después en el flujo. | Calcular el hash sobre un texto canónico (encabezados + cuerpo) con una función pura que usen ambas herramientas. No hashear los bytes del PDF, porque `pdf-lib` incluye fechas y rompe el determinismo. |
| H2 | `paquete`, `payload` y `confirmado` los pasa el modelo como argumentos. Podría alterar un monto o poner `confirmado: true` sin que el usuario haya confirmado, lo que contradice CA2 y CA3. | Mantener las firmas del contrato. `oc_validar` y `oc_crear` releen el caso desde `fixtures/` y comparan por hash. El servidor guarda por `sessionId` las confirmaciones pendientes y solo las habilita un mensaje posterior del usuario o un botón "Confirmar" del front. |
| H3 | Los valores de solicitud y cotización incluyen IVA ("Precio unitario (IVA incl.)"), y el payload tiene `precio_unitario` más `indicador_iva`. SAP podría calcular el IVA otra vez. | Mantener el valor de la solicitud, por trazabilidad, y documentarlo como supuesto. |
| H4 | El payload exige `unidad` (`UN`, `H`, `MES`), pero la solicitud no trae unidad. | Derivarla de forma determinista desde la cotización (por ejemplo, "Hora de..." da `H`) y registrarla como `derivado`. No la decide el modelo. |
| H5 | `descripcion` admite máximo 40 caracteres. 5 de las 6 solicitudes lo exceden (la de `sol-001` tiene 73). | Truncar y dejar el truncamiento en `trazabilidad.json`. |
| H6 | La llave de idempotencia es `solicitud_id` (`SOL-2026-001`), no el nombre de carpeta (`sol-001`). Un segundo intento también debe agregar fila a `control.csv`. | Usar `solicitud_id` como llave. Definir un resultado para el reintento (por ejemplo, `idempotente`) y un candado en proceso para el consecutivo del mock. |
| H7 | `excepciones[].confirmado_por` no tiene autenticación detrás. | Asumir un valor, como el `sessionId` o "analista (chat)". |
| H8 | Un `includes("aprobado")` simple da falso positivo con "No aprobado" o "desaprobado". | Usar límites de palabra y una detección básica de negación. |
| H9 | Comparación de fechas. Tres casos aprueban el mismo día de la solicitud. | Comparar fecha de calendario (primeros 10 caracteres), no timestamps. No validar la vigencia de la cotización contra el reloj del sistema. |
| H10 | Los topes de los maestros no declaran moneda y el payload admite `COP` o `USD`. | Asumir COP y tratar USD como confirmación o error explícito. |
| H11 | `ordenes-compra.md` se describe como conocimiento que "el agente consulta", sin decir cómo. | Cargarlo en el contexto al iniciar, o exponerlo como herramienta. Decisión pendiente. |
| H12 | El bonus exige que las tres piezas de `modulo/` sean las mismas que usa la app, no copias. | Generar `modulo/` con un script a partir de las fuentes. Evitar symlinks, frágiles en Windows y en zip. |
| H13 | El formato de `modulo/` (`agent.md`, `tools/oc.ts`, `SKILL.md`) parece seguir el de OpenCode. Es una inferencia, no está dicho en el PRD. | Confirmar con quien entrega el reto. No bloquea el P0. |
| H14 | Correlación entre aprobación y solicitud: el asunto de la aprobación usa `SOL-001` y el `solicitud_id` es `SOL-2026-001`. El PRD no exige verificarlo. | Control opcional. No se implementa salvo decisión explícita. |
| H15 | El PRD no define si en `demo.ts` los casos `sol-004`, `sol-005` y `sol-006` se crean (con confirmación) o solo se muestran como pendientes. Para ver `retroactiva = true` en `control.csv` (O4), `sol-005` debe crearse. | Mostrar cada caso primero sin confirmar y luego con confirmación explícita. |
| H16 | Las firmas del contrato (7.2) usan `ctx.sessionId`. Las rutas de `caso` y `ruta` llegan desde el modelo. | Validar `caso` con lista blanca (`^[a-z0-9-]+$`) y confinar toda ruta a `ctx.directory`, incluida `oc_leer_excel`. |

## 13. Cobertura de reglas por los fixtures

Los 6 casos ejercitan RC1, RC2, RC3, RC5, RC6, RC7 y RC8. **No ejercitan**:

| Regla o escenario | Qué falta |
|---|---|
| RC4 (subárea que no pertenece al centro) | Ningún caso. |
| RC9 (aprobación anterior a la solicitud) | Ningún caso. |
| RC10 (cantidad × unitario ≠ total) | Ningún caso. |
| RC1, parte "activo" | `Consultores Ágiles S.A.S.` (`901777888`) está inactivo en el maestro, pero ningún caso lo usa. |
| RC2, aprobación ausente o sin "Aprobado" | Ningún caso. |
| RC5, "no hay cotización" | Ningún caso. |
| Moneda USD | Ningún caso. |
| HU-6 | JSON malformado, monto no numérico y caso inexistente. |

Decisión (D14): crear una carpeta aparte de fixtures extra, porque `fixtures/` no se debe modificar, y un script de pruebas que la recorra.

## 14. Riesgos de seguridad y robustez detectados

| Riesgo | Mitigación propuesta |
|---|---|
| Ruta del caso: `caso` llega desde el modelo y forma una ruta (path traversal). | Lista blanca y confinamiento a `ctx.directory` (H16). |
| Inyección de prompt: el cuerpo de correos y cotizaciones es texto no confiable que entra al contexto del modelo. | El prompt trata ese texto como dato. Las decisiones viven en las herramientas, no en el modelo. |
| Clave del LLM filtrada en logs o en mensajes de error del proveedor. | Sanitizar errores y no registrar cabeceras. La clave solo existe en el backend. |
| Gasto no acotado con un link público. | Tope de iteraciones, tope de tokens por sesión, límite por IP, tamaño máximo de mensaje y límite de gasto en la consola del proveedor. |
| El estado de `out/` y las sesiones en memoria no sobreviven a un redeploy. | Documentarlo en `SOLUCION.md`. Es coherente con el PRD (sin base de datos, `out/` se limpia al inicio). |
| Las herramientas no deben ejecutar comandos de shell. | Requisito del PRD. No usar `child_process` en `src/tools/`. |

---

# Parte C. Decisiones del usuario y pendientes

## 15. Decisiones tomadas (sesión del 2026-11-26)

| # | Decisión | Estado |
|---|---|---|
| D1 | Proveedor LLM: **Anthropic**. | Decidida por el usuario |
| D2 | Modelo por defecto: **`claude-haiku-5-5`**. El usuario pidió inicialmente el más económico y mencionó "Claude Sonnet". La [documentación oficial de Anthropic](https://docs.claude.com/en/docs/about-claude/models/overview) indica que el más económico es Claude Haiku 5.5 (desde $0.10 de entrada y $0.50 de salida por millón de tokens). Sonnet 5.5 (`claude-sonnet-5-5`) cuesta $2 y $10. Se puede cambiar con `LLM_MODEL`. | Decidida por el usuario |
| D3 | Proveedor y modelo se definen en **variables de entorno** para poder cambiarlos a futuro. | Decidida por el usuario |
| D4 | Lenguaje: **Node 20+** con TypeScript. Node 20 no ejecuta TypeScript de forma nativa, por lo que se usará `tsx` como dependencia de desarrollo. | Decidida (Node). `tsx` es propuesta |
| D5 | Front en **HTML plano**, para no generar muchas dependencias. | Decidida por el usuario |
| D6 | Backend con `node:http` (sin Express) y adaptador Anthropic por `fetch` directo (sin SDK). Dependencias: `zod` en producción; `typescript`, `tsx` y `@types/node` en desarrollo. | Propuesta, no objetada |
| D7 | Variables de entorno propuestas: `LLM_PROVIDER`, `LLM_MODEL`, `ANTHROPIC_API_KEY`, `LLM_TIMEOUT_MS`, `MAX_ITERATIONS` (25), `MAX_TOKENS_PER_SESSION`, `PORT`. Todas en `.env.example` sin valores. | Propuesta |
| D8 | Arranque local con dos comandos: `npm run dev` y `docker compose up`, con el mismo `Dockerfile`. El PRD acepta cualquiera de los dos (sección 9, "Arranque"). | Decidida: se ofrece `docker compose up`. El otro comando es propuesta |
| D9 | Primera fase: **todo en local**. El despliegue se define después. | Decidida por el usuario |
| D10 | Despliegue futuro previsto: **Amazon Lightsail Container Service**, escala 1, URL pública con HTTPS sin dominio propio, clave de Anthropic como variable de entorno del servicio. `out/` es efímero en ese servicio. | Intención del usuario. Se detalla después |
| D11 | Orden de trabajo: primero este documento, luego el **spec** en `.kiro/specs/`, luego la construcción. | Decidida por el usuario |
| D12 | Ubicación del proyecto: **`Practica_03\reto-03\`**, con los fixtures copiados a `fixtures/reto-03/`. Los fixtures originales (`Practica_03\reto-03\reto-03\`, ruta ajustada por el usuario) no se modifican. | Decidida por el usuario (P1) |
| D13 | Hallazgos del análisis (sección 12), implementados de la manera correcta técnicamente. Se aplica la recomendación: **adoptar** H1, H2, H4, H5, H6, H7, H8, H9, H11, H15 y H16; **solo documentar** en `SOLUCION.md` H3, H10, H12 y H13; **no implementar** H14 (queda como riesgo de producción). H12 (bonus `modulo/`) se aborda al final. | Decidida por el usuario (P3), con la interpretación indicada |
| D14 | Fixtures extra para las reglas no cubiertas (sección 13): se crean en una **carpeta nueva**, `fixtures-extra/`, con la misma estructura que `fixtures/reto-03/solicitudes/`. `fixtures/` no se modifica. Los maestros se reutilizan. Cubre RC4, RC9, RC10, proveedor inactivo, aprobación ausente o sin "Aprobado", cotización ausente y los errores de HU-6. | Decidida por el usuario (P4). El nombre de la carpeta es propuesta |
| D15 | La estimación de costo por caso (`SOLUCION.md`, punto 4) se hace **después de las pruebas**, con el uso real de tokens y los precios vigentes. | Decidida por el usuario (P5) |
| D16 | La duración del reto no se considera para el alcance. Se omite ese punto. | Decidida por el usuario (P6) |

## 16. Pendientes por confirmar

| # | Pendiente |
|---|---|
Sin pendientes. P7 (nombre `fixtures-extra/`, D14) y P8 (interpretación de D13) fueron confirmados por el usuario el 2026-11-26. El spec está en `.kiro/specs/agente-ordenes-compra-sap/`.
