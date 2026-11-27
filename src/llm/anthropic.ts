import { z } from "zod"
import {
  ErrorLlm,
  type AdaptadorLlm,
  type HerramientaLlm,
  type LlamadaHerramienta,
  type Mensaje,
  type RespuestaLlm,
} from "./adapter"

const URL_MENSAJES = "https://api.anthropic.com/v1/messages"

export interface OpcionesAnthropic {
  apiKey: string | undefined
  modelo: string
  timeoutMs: number
  maxTokensSalida: number
  anthropicVersion: string
  /** Nivel de esfuerzo opcional (output_config.effort). Si no se define, no se envia. */
  effort?: string | undefined
}

const RespuestaSchema = z.object({
  content: z.array(z.unknown()),
  stop_reason: z.string().nullable().optional(),
  usage: z
    .object({
      input_tokens: z.number().optional(),
      output_tokens: z.number().optional(),
      cache_creation_input_tokens: z.number().nullable().optional(),
      cache_read_input_tokens: z.number().nullable().optional(),
    })
    .optional(),
})

const BloqueSchema = z.object({ type: z.string() }).passthrough()
const BloqueTextoSchema = z.object({ type: z.literal("text"), text: z.string() })
const BloqueUsoSchema = z.object({
  type: z.literal("tool_use"),
  id: z.string(),
  name: z.string(),
  input: z.record(z.string(), z.unknown()).default({}),
})
const ErrorApiSchema = z.object({ error: z.object({ message: z.string().optional() }).optional() })

/** Quita cualquier rastro de la clave de un texto antes de mostrarlo o registrarlo. */
export function sanitizar(texto: string, apiKey: string | undefined): string {
  let limpio = texto
  if (apiKey) limpio = limpio.split(apiKey).join("[clave]")
  return limpio.replace(/sk-ant-[A-Za-z0-9_-]+/g, "[clave]")
}

function aBloquesAnthropic(mensaje: Extract<Mensaje, { rol: "assistant" }>): unknown[] {
  if (Array.isArray(mensaje.crudo)) return mensaje.crudo
  const bloques: unknown[] = []
  if (mensaje.texto.trim() !== "") bloques.push({ type: "text", text: mensaje.texto })
  for (const l of mensaje.llamadas) bloques.push({ type: "tool_use", id: l.id, name: l.nombre, input: l.argumentos })
  return bloques
}

/** Adaptador para la API de mensajes de Anthropic, con fetch directo y sin SDK. */
export class AnthropicLlm implements AdaptadorLlm {
  readonly proveedor = "anthropic"
  readonly modelo: string

  constructor(private readonly opciones: OpcionesAnthropic) {
    this.modelo = opciones.modelo
  }

  private convertir(mensajes: Mensaje[]): { system: string; messages: unknown[] } {
    const system: string[] = []
    const messages: unknown[] = []
    for (const m of mensajes) {
      if (m.rol === "system") system.push(m.texto)
      else if (m.rol === "user") messages.push({ role: "user", content: m.texto })
      else if (m.rol === "assistant") {
        const bloques = aBloquesAnthropic(m)
        if (bloques.length > 0) messages.push({ role: "assistant", content: bloques })
      } else {
        messages.push({
          role: "user",
          content: m.resultados.map((r) => ({
            type: "tool_result",
            tool_use_id: r.id,
            content: r.contenido,
            ...(r.esError ? { is_error: true } : {}),
          })),
        })
      }
    }
    return { system: system.join("\n\n"), messages }
  }

  async enviar(mensajes: Mensaje[], herramientas: HerramientaLlm[]): Promise<RespuestaLlm> {
    const { apiKey } = this.opciones
    if (!apiKey) {
      throw new ErrorLlm("configuracion", "Falta la clave del proveedor LLM. Defina ANTHROPIC_API_KEY en el entorno del backend.")
    }

    const { system, messages } = this.convertir(mensajes)
    const cuerpo: Record<string, unknown> = {
      model: this.opciones.modelo,
      max_tokens: this.opciones.maxTokensSalida,
      messages,
    }
    if (system !== "") cuerpo["system"] = system
    if (herramientas.length > 0) {
      cuerpo["tools"] = herramientas.map((h) => ({ name: h.nombre, description: h.descripcion, input_schema: h.esquema }))
    }
    if (this.opciones.effort) cuerpo["output_config"] = { effort: this.opciones.effort }

    const controlador = new AbortController()
    const temporizador = setTimeout(() => controlador.abort(), this.opciones.timeoutMs)
    let respuesta: Response
    try {
      respuesta = await fetch(URL_MENSAJES, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": this.opciones.anthropicVersion,
        },
        body: JSON.stringify(cuerpo),
        signal: controlador.signal,
      })
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        throw new ErrorLlm("timeout", `El proveedor LLM no respondió en ${Math.round(this.opciones.timeoutMs / 1000)} segundos. Intente de nuevo.`)
      }
      throw new ErrorLlm("red", "No se pudo conectar con el proveedor LLM. Revise la conexión a internet.")
    } finally {
      clearTimeout(temporizador)
    }

    const crudo = await respuesta.text()
    if (!respuesta.ok) throw this.errorHttp(respuesta.status, crudo)

    let json: unknown
    try {
      json = JSON.parse(crudo)
    } catch {
      throw new ErrorLlm("respuesta", "El proveedor LLM devolvió una respuesta que no es JSON válido.")
    }
    const analizada = RespuestaSchema.safeParse(json)
    if (!analizada.success) throw new ErrorLlm("respuesta", "El proveedor LLM devolvió una respuesta con un formato inesperado.")
    return this.aRespuesta(analizada.data)
  }

  private aRespuesta(r: z.infer<typeof RespuestaSchema>): RespuestaLlm {
    const textos: string[] = []
    const llamadas: LlamadaHerramienta[] = []
    for (const bloque of r.content) {
      const tipo = BloqueSchema.safeParse(bloque)
      if (!tipo.success) continue
      const texto = BloqueTextoSchema.safeParse(bloque)
      if (texto.success) {
        textos.push(texto.data.text)
        continue
      }
      const uso = BloqueUsoSchema.safeParse(bloque)
      if (uso.success) llamadas.push({ id: uso.data.id, nombre: uso.data.name, argumentos: uso.data.input })
    }
    const u = r.usage
    const entrada = (u?.input_tokens ?? 0) + (u?.cache_creation_input_tokens ?? 0) + (u?.cache_read_input_tokens ?? 0)
    const motivo = r.stop_reason
    return {
      texto: textos.join("\n").trim(),
      llamadas,
      crudo: r.content,
      motivoFin:
        motivo === "tool_use" ? "herramientas" : motivo === "end_turn" ? "fin" : motivo === "max_tokens" ? "limite" : "otro",
      uso: { entrada, salida: u?.output_tokens ?? 0 },
    }
  }

  private errorHttp(estado: number, cuerpo: string): ErrorLlm {
    let detalle = ""
    try {
      const analizado = ErrorApiSchema.safeParse(JSON.parse(cuerpo))
      detalle = analizado.success ? (analizado.data.error?.message ?? "") : ""
    } catch {
      detalle = ""
    }
    const limpio = sanitizar(detalle, this.opciones.apiKey).slice(0, 300)
    if (estado === 401 || estado === 403) {
      return new ErrorLlm("autenticacion", "El proveedor LLM rechazó la clave. Revise ANTHROPIC_API_KEY.")
    }
    if (estado === 429) {
      return new ErrorLlm("limite", "El proveedor LLM limitó las peticiones (429). Espere unos segundos e intente de nuevo.")
    }
    if (estado === 404) {
      return new ErrorLlm("solicitud", `El proveedor LLM no encontró el modelo "${this.opciones.modelo}". Revise LLM_MODEL.`)
    }
    if (estado >= 500) {
      return new ErrorLlm("proveedor", "El proveedor LLM no está disponible temporalmente. Intente de nuevo en un momento.")
    }
    return new ErrorLlm("solicitud", `El proveedor LLM rechazó la petición (${estado})${limpio ? `: ${limpio}` : "."}`)
  }
}
