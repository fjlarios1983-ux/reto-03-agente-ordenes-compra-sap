import { z } from "zod"
import type { HerramientaLlm } from "../llm/adapter"
import { fallo, type HerramientaGenerica, type ToolContext } from "./lib/contrato"
import * as oc from "./oc"

/**
 * Registro de herramientas para el agente. Recorre los exports de oc.ts y las expone como
 * <archivo>_<export> (oc_leer_paquete, ...). Valida los argumentos con zod antes de ejecutar.
 */
const ARCHIVO = "oc"

const entradas: Array<[string, HerramientaGenerica]> = Object.entries(oc)
const registro = new Map<string, HerramientaGenerica>()
for (const [exportado, herramienta] of entradas) {
  const nombre = `${ARCHIVO}_${exportado}`
  if (herramienta.nombre !== nombre) {
    throw new Error(`La herramienta exportada como "${exportado}" declara el nombre "${herramienta.nombre}" y deberia ser "${nombre}".`)
  }
  registro.set(nombre, herramienta)
}

function esquemaJson(args: z.ZodRawShape): Record<string, unknown> {
  const { $schema: _ignorado, ...resto } = z.toJSONSchema(z.object(args)) as Record<string, unknown>
  return resto
}

export function listarHerramientas(): HerramientaLlm[] {
  return [...registro.values()].map((h) => ({
    nombre: h.nombre,
    descripcion: h.description,
    esquema: esquemaJson(h.args),
  }))
}

export function existeHerramienta(nombre: string): boolean {
  return registro.has(nombre)
}

/** Valida los argumentos y ejecuta la herramienta. Devuelve siempre el string JSON { ok, ... }. */
export async function ejecutarHerramienta(nombre: string, argumentos: unknown, ctx: ToolContext): Promise<string> {
  const herramienta = registro.get(nombre)
  if (!herramienta) return JSON.stringify(fallo(`La herramienta "${nombre}" no existe.`))

  const analizado = z.object(herramienta.args).safeParse(argumentos ?? {})
  if (!analizado.success) {
    const problema = analizado.error.issues[0]
    const campo = problema?.path.join(".") || "(raiz)"
    return JSON.stringify(fallo(`Argumentos inválidos para ${nombre}: el campo "${campo}" ${problema?.message ?? "no es válido"}.`))
  }
  return herramienta.execute(analizado.data as never, ctx)
}
