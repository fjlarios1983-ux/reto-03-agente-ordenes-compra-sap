/**
 * Interfaz propia del proveedor LLM. El ciclo del agente solo conoce estos tipos:
 * cambiar de proveedor no obliga a tocarlo.
 */

export interface HerramientaLlm {
  nombre: string
  descripcion: string
  /** JSON Schema del objeto de argumentos. */
  esquema: Record<string, unknown>
}

export interface LlamadaHerramienta {
  id: string
  nombre: string
  argumentos: Record<string, unknown>
}

export interface ResultadoHerramienta {
  id: string
  nombre: string
  /** Resultado de la herramienta: el string JSON { ok, data | error }. */
  contenido: string
  esError: boolean
}

export type Mensaje =
  | { rol: "system"; texto: string }
  | { rol: "user"; texto: string }
  | {
      rol: "assistant"
      texto: string
      llamadas: LlamadaHerramienta[]
      /** Contenido original del proveedor (opaco). Se reenvia sin modificar para conservar su razonamiento. */
      crudo?: unknown
    }
  | { rol: "tool"; resultados: ResultadoHerramienta[] }

export interface UsoTokens {
  entrada: number
  salida: number
}

export interface RespuestaLlm {
  texto: string
  llamadas: LlamadaHerramienta[]
  crudo?: unknown
  motivoFin: "fin" | "herramientas" | "limite" | "otro"
  uso: UsoTokens
}

export interface AdaptadorLlm {
  readonly proveedor: string
  readonly modelo: string
  enviar(mensajes: Mensaje[], herramientas: HerramientaLlm[]): Promise<RespuestaLlm>
}

export type CodigoErrorLlm = "configuracion" | "autenticacion" | "limite" | "timeout" | "red" | "solicitud" | "respuesta" | "proveedor"

/** Error del proveedor con un mensaje legible y sin secretos, apto para mostrarse en el chat. */
export class ErrorLlm extends Error {
  constructor(
    readonly codigo: CodigoErrorLlm,
    mensaje: string,
  ) {
    super(mensaje)
    this.name = "ErrorLlm"
  }
}
