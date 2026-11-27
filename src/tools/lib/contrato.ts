import path from "node:path"
import { z } from "zod"
import type { SapAdapter } from "../../sap/adapter"
import { registrarLlamada } from "./log"

export type Resultado<T> = { ok: true; data: T } | { ok: false; error: string }

export function ok<T>(data: T): Resultado<T> {
  return { ok: true, data }
}

export function fallo(error: string): { ok: false; error: string } {
  return { ok: false, error }
}

/** Error esperado de negocio o de datos: su mensaje es legible y se devuelve tal cual al usuario. */
export class ErrorDeNegocio extends Error {
  constructor(mensaje: string) {
    super(mensaje)
    this.name = "ErrorDeNegocio"
  }
}

/** Contexto que recibe cada herramienta. Los campos opcionales los inyecta quien la invoca. */
export interface ToolContext {
  /** Raiz del proyecto. Toda ruta se resuelve desde aqui. */
  directory: string
  sessionId: string
  /** Carpeta de fixtures (maestros incluidos), relativa a directory. Por defecto fixtures/reto-03. */
  fixturesDir?: string
  /** Carpeta con los casos, relativa a directory. Por defecto <fixturesDir>/solicitudes. */
  casosDir?: string
  /** Adaptador SAP. Por defecto el simulado sobre out/sap/. */
  sap?: SapAdapter
  /**
   * Verificador de confirmacion humana, inyectado por el servidor. Devuelve true solo si la sesion
   * tiene una confirmacion pendiente ya confirmada por el usuario para ese caso.
   * Sin verificador (demo.ts, verificacion) se usa el argumento confirmado tal cual.
   */
  verificarConfirmacion?: (caso: string) => boolean
}

export interface Herramienta<A extends z.ZodRawShape> {
  nombre: string
  description: string
  args: A
  execute(args: z.infer<z.ZodObject<A>>, ctx: ToolContext): Promise<string>
}

/** Forma comun para recorrer herramientas sin conocer sus argumentos concretos. */
export interface HerramientaGenerica {
  nombre: string
  description: string
  args: z.ZodRawShape
  execute(args: never, ctx: ToolContext): Promise<string>
}

function mensajeSeguro(error: unknown, ctx: ToolContext): string {
  const crudo = error instanceof Error ? error.message : String(error)
  const base = path.resolve(ctx.directory)
  const variantes = [base, base.replaceAll("\\", "/")]
  let limpio = crudo
  for (const v of variantes) limpio = limpio.split(v).join("<proyecto>")
  return error instanceof ErrorDeNegocio ? limpio : `Error interno: ${limpio}`
}

/**
 * Crea una herramienta cuyo execute devuelve siempre un string JSON { ok, data | error }
 * y nunca lanza. Registra cada llamada en out/log.jsonl.
 */
export function definirHerramienta<A extends z.ZodRawShape>(def: {
  /** Nombre que ve el modelo, <archivo>_<export> (por ejemplo oc_leer_paquete). Se usa en el log. */
  nombre: string
  description: string
  args: A
  run: (args: z.infer<z.ZodObject<A>>, ctx: ToolContext) => Promise<Resultado<unknown>> | Resultado<unknown>
}): Herramienta<A> {
  return {
    nombre: def.nombre,
    description: def.description,
    args: def.args,
    async execute(args, ctx) {
      let resultado: Resultado<unknown>
      try {
        resultado = await def.run(args, ctx)
      } catch (error) {
        resultado = fallo(mensajeSeguro(error, ctx))
      }
      await registrarLlamada(ctx, def.nombre, args, resultado)
      return JSON.stringify(resultado)
    },
  }
}
