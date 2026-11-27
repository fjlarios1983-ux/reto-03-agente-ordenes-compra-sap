import type { Config } from "../config"
import { ErrorLlm, type AdaptadorLlm, type HerramientaLlm, type Mensaje, type RespuestaLlm } from "./adapter"
import { AnthropicLlm } from "./anthropic"

/** Adaptador de reemplazo para un proveedor no soportado: el servidor arranca y el chat explica el problema. */
class ProveedorNoSoportado implements AdaptadorLlm {
  readonly modelo: string

  constructor(
    readonly proveedor: string,
    modelo: string,
  ) {
    this.modelo = modelo
  }

  async enviar(_mensajes: Mensaje[], _herramientas: HerramientaLlm[]): Promise<RespuestaLlm> {
    throw new ErrorLlm("configuracion", `El proveedor LLM "${this.proveedor}" no está soportado. Use LLM_PROVIDER=anthropic.`)
  }
}

/** Crea el adaptador segun LLM_PROVIDER. Agregar un proveedor solo requiere un caso nuevo aqui. */
export function crearAdaptador(config: Config): AdaptadorLlm {
  switch (config.provider) {
    case "anthropic":
      return new AnthropicLlm({
        apiKey: config.apiKey,
        modelo: config.model,
        timeoutMs: config.timeoutMs,
        maxTokensSalida: config.maxTokensSalida,
        anthropicVersion: config.anthropicVersion,
        effort: config.effort,
      })
    default:
      return new ProveedorNoSoportado(config.provider, config.model)
  }
}
