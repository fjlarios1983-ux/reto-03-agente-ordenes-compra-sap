# Diseño: agente conversacional "Órdenes de Compra SAP"

## Resumen

Diseño de alto nivel del agente. Este documento contiene solo el diagrama de componentes general y un diagrama de secuencia por cada historia de usuario (HU-1 a HU-6). Se deriva de los requerimientos y de las decisiones del análisis (`analisis-y-requerimientos.md`, en esta misma carpeta).

Decisiones que sustentan el diseño: runtime Node 20+ con TypeScript, front en HTML plano, backend con `node:http`, proveedor LLM Anthropic con el modelo por defecto `claude-haiku-5-5` (variable `LLM_MODEL`), y herramientas separadas del servidor para que `demo.ts` las ejecute sin modelo. El detalle de interfaces, estructuras de datos y algoritmos queda para una fase posterior.

## Diagrama de componentes

```mermaid
flowchart LR
    subgraph Cliente["Navegador"]
        Web["Front_Chat<br/>HTML plano (web/)"]
    end

    subgraph Backend["Backend Node 20 (src/server.ts)"]
        API["API HTTP<br/>POST /api/chat<br/>GET /api/sessions/:id<br/>GET /api/health"]
        Limites["Limites<br/>tamaño de mensaje<br/>tasa por IP<br/>tokens por sesión"]
        Ciclo["Ciclo_Agente<br/>tope de iteraciones"]
        Sesion["Sesion<br/>historial y<br/>Confirmacion_Pendiente"]
        LLM["Adaptador_LLM<br/>src/llm/adapter.ts"]
        Anthropic["Implementación Anthropic<br/>src/llm/anthropic.ts (fetch)"]
    end

    subgraph Comportamiento["Comportamiento y conocimiento"]
        Prompt["agent/prompt.md<br/>system prompt"]
        Conocimiento["src/knowledge/<br/>ordenes-compra.md"]
    end

    subgraph Herramientas["Herramientas zod (src/tools/oc.ts)"]
        T1["oc_leer_paquete"]
        T2["oc_validar"]
        T3["oc_construir_payload"]
        T4["oc_generar_evidencia"]
        T5["oc_crear"]
        T6["oc_leer_excel (P1)"]
    end

    subgraph SAP["Adaptador_SAP"]
        SapIf["SapAdapter<br/>src/sap/adapter.ts"]
        SapMock["Implementación simulada<br/>src/sap/mock.ts"]
    end

    subgraph Datos["Archivos"]
        Fixtures[("fixtures/reto-03/<br/>solicitudes y maestros<br/>solo lectura")]
        Extra[("fixtures-extra/<br/>casos adicionales")]
        Out[("out/<br/>sap/ordenes.jsonl<br/>control.csv<br/>log.jsonl<br/>caso/trazabilidad.json<br/>caso/aprobacion.txt")]
    end

    Externo["API de Anthropic"]
    Demo["demo.ts<br/>verificación sin modelo"]
    Verif["Script de verificación<br/>fixtures-extra"]
    Modulo["modulo/ (bonus)<br/>generado desde las fuentes"]

    Web -->|"HTTP"| API
    API --> Limites
    Limites --> Ciclo
    Ciclo <--> Sesion
    Ciclo --> Prompt
    Ciclo --> Conocimiento
    Ciclo --> LLM
    LLM --> Anthropic
    Anthropic -->|"HTTPS"| Externo
    Ciclo -->|"ejecuta herramienta"| Herramientas

    T1 --> Fixtures
    T2 --> Fixtures
    T3 --> Out
    T4 --> Out
    T5 --> SapIf
    T5 --> Out
    T6 --> Fixtures
    SapIf --> SapMock
    SapMock --> Out
    T5 -.->|"consulta confirmación"| Sesion

    Demo -->|"llama directo"| Herramientas
    Verif -->|"llama directo"| Herramientas
    Verif --> Extra
    Herramientas -.-> Extra
    Prompt -.->|"fuente"| Modulo
    Conocimiento -.->|"fuente"| Modulo
    Herramientas -.->|"fuente"| Modulo
```

## Diagrama de secuencia: HU-1 Leer el paquete

La analista pide procesar un caso. El modelo decide llamar `oc_leer_paquete` y la herramienta normaliza los archivos del caso.

```mermaid
sequenceDiagram
    actor U as Analista
    participant F as Front_Chat
    participant B as Backend
    participant C as Ciclo_Agente
    participant L as Adaptador_LLM
    participant T as oc_leer_paquete
    participant FX as fixtures

    U->>F: Procesa la solicitud sol-001
    F->>B: POST /api/chat (sessionId, message)
    B->>C: nuevo turno
    C->>L: enviar(mensajes, herramientas)
    L-->>C: llamada a oc_leer_paquete (caso)
    C->>T: execute(caso, ctx)
    T->>T: validar caso contra lista blanca
    T->>FX: leer correo, solicitud, cotización, aprobación y factura
    FX-->>T: archivos del caso
    T->>T: normalizar NIT y extraer datos de la cotización
    T->>T: calcular aprobado con límites de palabra y negación
    alt falta un adjunto
        T-->>C: ok true, elemento null y nombre de lo que falta
    else falta correo o solicitud
        T-->>C: ok false, error legible
    else paquete completo
        T-->>C: ok true, Paquete normalizado
    end
    C->>C: registrar llamada en out/log.jsonl
    C->>L: enviar(mensajes con resultado)
    L-->>C: texto con el resumen del paquete
    C-->>B: respuesta y llamadas a herramientas
    B-->>F: reply, toolCalls, needsConfirmation false
    F-->>U: resumen y llamada a herramienta visible
```

## Diagrama de secuencia: HU-2 Validar contra maestros y controles

`oc_validar` vuelve a leer el caso desde los fixtures para que el modelo no pueda alterar el paquete. Si hay confirmaciones, el turno termina con una pregunta y la sesión queda con una confirmación pendiente.

```mermaid
sequenceDiagram
    actor U as Analista
    participant F as Front_Chat
    participant C as Ciclo_Agente
    participant L as Adaptador_LLM
    participant T as oc_validar
    participant FX as fixtures
    participant S as Sesion

    C->>L: enviar(mensajes, herramientas)
    L-->>C: llamada a oc_validar (caso, paquete)
    C->>T: execute(caso, paquete, ctx)
    T->>FX: releer el caso y los maestros
    FX-->>T: paquete de referencia y maestros
    T->>T: comparar paquete recibido con el releído
    alt el paquete difiere
        T-->>C: ok false, el paquete no coincide con el caso
    else el paquete coincide
        T->>T: bloqueos RC1 a RC4 y RC10
        T->>T: confirmaciones RC5, RC6, RC8 y RC9
        T->>T: derivados RC6 y RC7, retroactiva RC8
        T-->>C: ok true, apta, bloqueos, confirmaciones, derivados, retroactiva
    end
    C->>L: enviar(mensajes con resultado)
    L-->>C: informe de validación
    alt hay bloqueos
        C-->>F: razón y acción sugerida, sin crear
        F-->>U: bloqueos explicados
    else hay confirmaciones
        C->>S: registrar Confirmacion_Pendiente del caso
        C-->>F: informe y pregunta explícita, needsConfirmation true
        F-->>U: confirmación resaltada
    else sin hallazgos
        C-->>F: informe de validación
        F-->>U: caso apto
    end
```

## Diagrama de secuencia: HU-3 Construir el payload

El payload sale solo de la herramienta, con cada valor trazado a su fuente. El hash de la evidencia se calcula con la misma función pura que usa `oc_generar_evidencia`.

```mermaid
sequenceDiagram
    participant C as Ciclo_Agente
    participant L as Adaptador_LLM
    participant T as oc_construir_payload
    participant FX as fixtures
    participant H as Hash canónico
    participant O as out

    C->>L: enviar(mensajes, herramientas)
    L-->>C: llamada a oc_construir_payload (caso, paquete, derivados)
    C->>T: execute(caso, paquete, derivados, ctx)
    T->>FX: releer el caso y los maestros
    T->>T: recalcular la validación
    alt el caso no es apto
        T-->>C: ok false, error con los bloqueos
    else el caso es apto
        T->>H: texto canónico de la aprobación
        H-->>T: sha256
        T->>T: armar posición única con montos de la solicitud
        T->>T: derivar unidad y truncar descripción a 40 caracteres
        T->>T: poblar excepciones con confirmado_por null
        T->>T: validar el objeto contra el esquema zod
        T->>O: escribir out/caso/trazabilidad.json
        T-->>C: ok true, OrdenCompra y ruta de trazabilidad
    end
    C->>L: enviar(mensajes con resultado)
    L-->>C: OC resumida en tabla con fuentes
```

## Diagrama de secuencia: HU-4 Generar la evidencia de aprobación

```mermaid
sequenceDiagram
    participant C as Ciclo_Agente
    participant L as Adaptador_LLM
    participant T as oc_generar_evidencia
    participant FX as fixtures
    participant H as Hash canónico
    participant O as out

    C->>L: enviar(mensajes, herramientas)
    L-->>C: llamada a oc_generar_evidencia (caso)
    C->>T: execute(caso, ctx)
    T->>FX: leer aprobacion.json
    alt no hay aprobación
        T-->>C: ok false, error legible
    else hay aprobación
        T->>H: texto canónico con encabezados y cuerpo
        H-->>T: sha256
        T->>O: escribir out/caso/aprobacion.txt con el sha256 (P0)
        opt formato PDF (P1)
            T->>O: escribir out/caso/aprobacion.pdf con el mismo contenido
        end
        T-->>C: ok true, ruta y sha256
    end
    C->>L: enviar(mensajes con resultado)
    L-->>C: ruta de la evidencia y hash
```

## Diagrama de secuencia: HU-5 Crear la OC en el SAP simulado

La creación ocurre en dos turnos cuando hay confirmaciones: primero la pregunta y luego, tras la confirmación del usuario, la llamada a `oc_crear`. El backend solo acepta `confirmado = true` si la sesión tiene una confirmación pendiente que el usuario confirmó.

```mermaid
sequenceDiagram
    actor U as Analista
    participant F as Front_Chat
    participant B as Backend
    participant C as Ciclo_Agente
    participant L as Adaptador_LLM
    participant S as Sesion
    participant T as oc_crear
    participant A as SapAdapter simulado
    participant O as out

    Note over U,O: Turno 1: el caso tiene confirmaciones y el agente pregunta
    C-->>F: pregunta explícita, needsConfirmation true
    F-->>U: confirmación resaltada

    Note over U,O: Turno 2: el usuario confirma
    U->>F: Confirmo o botón Confirmar
    F->>B: POST /api/chat (sessionId, confirmación)
    B->>S: marcar Confirmacion_Pendiente como confirmada
    B->>C: nuevo turno
    C->>L: enviar(mensajes, herramientas)
    L-->>C: llamada a oc_crear (caso, payload, confirmado true)
    C->>T: execute(caso, payload, confirmado, ctx)
    T->>S: consultar confirmación de la sesión para el caso
    alt confirmado true sin confirmación registrada
        T->>O: fila pendiente_confirmacion en control.csv
        T-->>C: ok false, falta confirmación del usuario
    else confirmación válida o sin confirmaciones
        T->>T: recalcular validación y payload y comparar con el recibido
        alt el payload difiere o el caso no es apto
            T->>O: fila bloqueada en control.csv
            T-->>C: ok false, error con los bloqueos
        else el payload coincide y el caso es apto
            T->>A: buscarOrdenPorReferencia(solicitud_id)
            alt ya existe una OC
                A-->>T: numero_oc existente
                T->>O: fila idempotente en control.csv
                T-->>C: ok true, numero_oc, idempotente true
            else no existe
                T->>T: registrar confirmado_por en las excepciones
                T->>A: crearOrden(payload)
                A->>A: asignar consecutivo con candado desde 4500000001
                A->>O: agregar a sap/ordenes.jsonl
                A-->>T: numero_oc y fecha
                T->>O: fila creada en control.csv con retroactiva
                T-->>C: ok true, numero_oc, fecha, idempotente false
            end
        end
    end
    C->>L: enviar(mensajes con resultado)
    L-->>C: número de OC y ruta de la evidencia
    C-->>B: respuesta
    B-->>F: reply, toolCalls, needsConfirmation false
    F-->>U: OC creada
```

## Diagrama de secuencia: HU-6 Manejo de errores

Un error de herramienta, del proveedor LLM o de límites se muestra en el chat en lenguaje claro y la sesión sigue activa para procesar el siguiente caso.

```mermaid
sequenceDiagram
    actor U as Analista
    participant F as Front_Chat
    participant B as Backend
    participant C as Ciclo_Agente
    participant L as Adaptador_LLM
    participant T as Herramienta
    participant S as Sesion

    U->>F: Procesa la solicitud sol-999
    F->>B: POST /api/chat
    B->>B: validar tamaño del mensaje y tasa por IP
    alt mensaje inválido o tasa excedida
        B-->>F: error HTTP con mensaje legible
        F-->>U: error en lenguaje claro
    else petición válida
        B->>C: nuevo turno
        C->>S: verificar tope de tokens de la sesión
        alt se superó el tope de tokens
            C-->>F: aviso de límite alcanzado
        else dentro del tope
            C->>L: enviar(mensajes, herramientas)
            alt timeout o error del proveedor
                L-->>C: error sanitizado sin clave
                C-->>F: mensaje claro, la sesión sigue activa
            else respuesta con llamada a herramienta
                L-->>C: llamada a herramienta
                C->>T: execute(args, ctx)
                alt caso inexistente, JSON malformado o monto no numérico
                    T-->>C: ok false, error legible
                    C->>L: enviar(mensajes con el error)
                    L-->>C: explicación y qué pedir al solicitante
                else resultado correcto
                    T-->>C: ok true, data
                end
            end
            opt se alcanza el tope de iteraciones
                C-->>F: respuesta con lo obtenido y lo que falta
            end
        end
        C-->>B: respuesta y llamadas a herramientas
        B-->>F: reply, toolCalls
        F-->>U: error o respuesta visible
    end
    Note over U,S: La Sesion conserva el historial y puede procesar el siguiente caso
```
