# Agente conversacional "Órdenes de Compra SAP"

Reto técnico 03 (Perxia 2.0). El agente lee el paquete de una compra (correo, solicitud, cotización, aprobación y, a veces, factura), lo valida contra los maestros, construye la orden de compra (OC), genera la evidencia de aprobación y crea la OC en un SAP simulado. Las excepciones se clasifican en bloqueos y confirmaciones y se devuelven a la analista con una recomendación. Las OC retroactivas (factura anterior a la solicitud) quedan marcadas en `out/control.csv`.

- Backend: Node 20+ con TypeScript (`tsx`), `node:http` sin Express. Única dependencia de producción: `zod`.
- Front: HTML plano en `web/`, servido por el mismo backend.
- Modelo: Anthropic, configurable por variables de entorno (por defecto `claude-haiku-5-5`).

## Link de prueba

**https://agente-oc.d6kjy24mpct92.us-east-1.cs.amazonlightsail.com/**

Desplegado en Amazon Lightsail Container Service (potencia `nano`, una instancia, HTTPS incluido). No tiene clave de acceso: cualquiera con el link puede usar el agente, y el gasto del modelo está acotado por los topes del backend y por el límite mensual de la cuenta de Anthropic. El estado y las sesiones viven en memoria y en `out/` dentro del contenedor, por lo que se pierden en cada nuevo despliegue.

Para volver a desplegar o borrar el servicio, ver `despliegue/lightsail.md`.

## Levantar en local

Requisitos: Node 20 o superior.

```bash
npm install
cp .env.example .env      # en PowerShell: Copy-Item .env.example .env
# edite .env y complete ANTHROPIC_API_KEY
npm run dev
```

Abra http://localhost:3000. Sin clave el servidor arranca igual: el chat avisa que falta configurarla, y las herramientas se pueden verificar con `npm run demo`.

### Con Docker

```bash
cp .env.example .env      # complete ANTHROPIC_API_KEY
docker compose up
```

La imagen no contiene `.env`: las variables se leen en tiempo de ejecución. `out/` dentro del contenedor es efímero.

## Variables de entorno

Todas son opcionales salvo `ANTHROPIC_API_KEY`. Están en `.env.example`.

| Variable | Por defecto | Uso |
|---|---|---|
| `LLM_PROVIDER` | `anthropic` | Proveedor del modelo. Agregar otro solo requiere una implementación en `src/llm/` y un caso en `src/llm/index.ts` |
| `LLM_MODEL` | `claude-haiku-5-5` | Modelo. Por ejemplo `claude-sonnet-5-5` |
| `ANTHROPIC_API_KEY` | (sin valor) | Clave. Solo vive en el backend |
| `LLM_TIMEOUT_MS` | `60000` | Timeout de cada llamada al modelo |
| `MAX_ITERATIONS` | `25` | Tope de iteraciones herramienta → modelo por turno |
| `MAX_TOKENS_PER_SESSION` | `200000` | Tope de tokens (entrada + salida) por sesión |
| `LLM_MAX_OUTPUT_TOKENS` | `4096` | Tokens máximos de salida por llamada (incluye el razonamiento del modelo) |
| `LLM_EFFORT` | (sin valor) | Nivel de esfuerzo opcional del modelo |
| `ANTHROPIC_VERSION` | `2026-10-21` | Versión de la API de Anthropic |
| `PORT` | `3000` | Puerto HTTP |
| `MAX_MESSAGE_CHARS` | `2000` | Largo máximo de un mensaje del usuario |
| `RATE_LIMIT_PER_MINUTE` | `30` | Peticiones al chat por IP y por minuto |

## Verificación sin modelo

```bash
npm run demo            # procesa los 6 casos llamando a las herramientas, sin clave ni red
npm run verify:extra    # reglas que los 6 casos no cubren (fixtures-extra/) y salvaguardas
npm run verify:agente   # ciclo del agente, confirmación humana y API con un modelo simulado
npm run typecheck
npm run medir:costo     # usa el modelo REAL y consume saldo (unos $0.02): mide tokens y costo por caso
```

`demo.ts` limpia `out/`, procesa `sol-001` a `sol-006`, ejecuta `sol-001` dos veces para mostrar la idempotencia y, para los casos con confirmaciones, muestra primero el intento sin confirmar y luego la creación con confirmación explícita. Resultado esperado:

| Caso | Resultado |
|---|---|
| `sol-001` | OC creada sin intervención (`4500000001`) |
| `sol-002` | Bloqueo RC1: el proveedor no existe |
| `sol-003` | Bloqueos RC2 y RC3: el aprobador no es del centro y el valor excede el tope |
| `sol-004` | Confirmación RC5: cotización 26.500.000 contra solicitud 25.000.000 |
| `sol-005` | Confirmación RC8: OC retroactiva, `retroactiva = true` en `out/control.csv` |
| `sol-006` | Confirmación RC6: IVA derivado del proveedor, más condiciones de pago, NIT y código SAP derivados |

## API

| Método | Ruta | Cuerpo / respuesta |
|---|---|---|
| `POST` | `/api/chat` | `{ sessionId, message, confirm? }` → `{ reply, toolCalls[], needsConfirmation, error, tokens }`. `confirm: true` equivale al botón "Confirmar" del front |
| `GET` | `/api/sessions/:id` | `{ sessionId, historial[], pendientes[], tokens }` |
| `GET` | `/api/health` | `{ ok, provider, model, llmConfigurado }`. Nunca devuelve claves |

`sessionId` admite letras, números, guion y guion bajo (máximo 64). Cada elemento de `toolCalls` trae `nombre`, `argumentos`, `ok` y `resumen`.

## Estructura

```
agent/prompt.md              comportamiento del agente (system prompt)
src/knowledge/               conocimiento del proceso, cargado junto al prompt
src/tools/oc.ts              herramientas oc_* (contrato: description, args zod, execute)
src/tools/lib/               lógica de negocio de las herramientas
src/sap/                     interfaz SapAdapter y SAP simulado sobre archivos
src/llm/                     interfaz del proveedor y adaptador de Anthropic (fetch)
src/agent/                   ciclo del agente, sesiones y confirmación humana
src/app.ts, src/server.ts    API HTTP y arranque
web/                         front de chat
fixtures/reto-03/            fixtures entregados (solo lectura)
fixtures-extra/              casos adicionales para reglas no cubiertas
docs/                        análisis de requerimientos y diseño (diagramas de componentes y de secuencia)
despliegue/                  guía de despliegue en Amazon Lightsail
out/                         generado en ejecución: control.csv, log.jsonl, usage.jsonl, sap/, <caso>/
demo.ts, scripts/            verificación y generación del módulo
modulo/                      módulo reutilizable generado (npm run build:modulo)
```

## Archivos generados en `out/`

| Archivo | Contenido |
|---|---|
| `control.csv` | Una fila por intento de creación: `solicitud_id, resultado, numero_oc, retroactiva, bloqueos, confirmaciones, ts` |
| `sap/ordenes.jsonl` | OC creadas en el SAP simulado |
| `<caso>/trazabilidad.json` | Fuente de cada valor del payload |
| `<caso>/aprobacion.txt` | Evidencia de aprobación con su `sha256` |
| `log.jsonl` | Llamadas a herramientas |
| `usage.jsonl` | Tokens de cada llamada al modelo (sirve para estimar el costo por caso) |

El servidor no limpia `out/` al arrancar: para empezar de cero, borre la carpeta. `demo.ts` y los scripts `verify:*` sí la limpian.

## Seguridad

- La clave del modelo se lee solo de la variable de entorno del backend. No aparece en el front, el repositorio, los logs ni las respuestas de la API, y los errores del proveedor se sanean antes de mostrarse.
- Las herramientas son la única fuente de valores del agente. Releen el caso desde `fixtures/` y rechazan paquetes o payloads alterados por el modelo.
- `oc_crear` con `confirmado = true` solo funciona si el usuario confirmó en su mensaje inmediatamente posterior a la pregunta (o con el botón Confirmar).
- El nombre del caso se valida con una lista blanca y toda ruta queda confinada al proyecto. Las herramientas no ejecutan comandos de shell.
- Límites: iteraciones por turno, tokens por sesión, tamaño de mensaje y peticiones por IP.

## Módulo reutilizable (bonus)

`npm run build:modulo` genera `modulo/` (`agent.md`, `tools/oc.ts`, `skill/ordenes-compra/SKILL.md`) a partir de las mismas fuentes que usa la aplicación y verifica que coinciden. Ver `modulo/LEEME.md`.
