import type { Mensaje } from "../llm/adapter"

export interface LlamadaRegistrada {
  id: string
  nombre: string
  argumentos: Record<string, unknown>
  ok: boolean
  /** Resultado resumido para mostrar en el chat. */
  resumen: string
}

export interface EntradaHistorial {
  rol: "user" | "assistant"
  texto: string
  ts: string
  llamadas?: LlamadaRegistrada[]
  /** true cuando el texto es un aviso de error en lenguaje claro y no una respuesta del modelo. */
  error?: boolean
  needsConfirmation?: boolean
}

export type EstadoConfirmacion = "pendiente" | "confirmada"

/** Estado en memoria de una conversacion. */
export class Sesion {
  /** Contexto enviado al modelo (sin el system prompt). */
  readonly mensajes: Mensaje[] = []
  /** Historial visible en el chat. */
  readonly historial: EntradaHistorial[] = []
  tokensEntrada = 0
  tokensSalida = 0
  /**
   * Confirmacion_Pendiente por caso: "pendiente" cuando el agente pregunto y espera respuesta,
   * "confirmada" cuando el siguiente mensaje del usuario la confirmo.
   */
  readonly confirmaciones = new Map<string, EstadoConfirmacion>()
  ultimoUso: number = Date.now()

  constructor(readonly id: string) {}

  get tokensTotales(): number {
    return this.tokensEntrada + this.tokensSalida
  }

  hayPendientes(): boolean {
    return [...this.confirmaciones.values()].includes("pendiente")
  }

  /** Verificador inyectado a las herramientas: solo una confirmacion ya dada por el usuario habilita crear. */
  verificarConfirmacion = (caso: string): boolean => this.confirmaciones.get(caso) === "confirmada"
}

/** Almacen de sesiones en memoria con tope de cantidad (se descarta la menos usada). */
export class AlmacenSesiones {
  private readonly sesiones = new Map<string, Sesion>()

  constructor(private readonly maxSesiones = 200) {}

  obtener(id: string): Sesion | undefined {
    return this.sesiones.get(id)
  }

  obtenerOCrear(id: string): Sesion {
    const existente = this.sesiones.get(id)
    if (existente) {
      existente.ultimoUso = Date.now()
      return existente
    }
    if (this.sesiones.size >= this.maxSesiones) {
      const masAntigua = [...this.sesiones.values()].sort((a, b) => a.ultimoUso - b.ultimoUso)[0]
      if (masAntigua) this.sesiones.delete(masAntigua.id)
    }
    const nueva = new Sesion(id)
    this.sesiones.set(id, nueva)
    return nueva
  }
}

const PATRON_CONFIRMA = /\b(confirmo|confirmado|confirmada|si|ok|dale|adelante|procede|proceda|de acuerdo|apruebo|crea(la)?|hazlo|listo)\b/
const PATRON_NIEGA = /\b(no|cancela|cancelar|detente|detener|espera|esperar|aun no|todavia no)\b/

/** Interpreta si el mensaje del usuario confirma una pregunta pendiente (CA3). */
export function esConfirmacion(mensaje: string): boolean {
  const limpio = mensaje
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim()
  if (limpio === "" || limpio.length > 120) return false
  if (PATRON_NIEGA.test(limpio)) return false
  return PATRON_CONFIRMA.test(limpio)
}
