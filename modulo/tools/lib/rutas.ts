import { readFile } from "node:fs/promises"
import path from "node:path"
import { ErrorDeNegocio, type ToolContext } from "./contrato"

const PATRON_CASO = /^[a-z0-9-]+$/

/** Lista blanca del nombre de un caso: evita recorridos de ruta desde argumentos del modelo (H16). */
export function validarCaso(caso: string): string {
  if (!PATRON_CASO.test(caso)) {
    throw new ErrorDeNegocio(
      `Nombre de caso inválido: "${caso}". Use solo minúsculas, números y guiones (por ejemplo sol-001).`,
    )
  }
  return caso
}

/** Resuelve una ruta desde la raiz del proyecto y garantiza que queda dentro de ella. */
export function resolverDentro(directory: string, ...partes: string[]): string {
  const base = path.resolve(directory)
  for (const parte of partes) {
    if (path.isAbsolute(parte)) throw new ErrorDeNegocio("No se permiten rutas absolutas.")
  }
  const destino = path.resolve(base, ...partes)
  const relativa = path.relative(base, destino)
  if (relativa === ".." || relativa.startsWith(".." + path.sep) || path.isAbsolute(relativa)) {
    throw new ErrorDeNegocio("La ruta queda fuera del directorio del proyecto.")
  }
  return destino
}

export function dirFixtures(ctx: ToolContext): string {
  return resolverDentro(ctx.directory, ctx.fixturesDir ?? "fixtures/reto-03")
}

export function dirMaestros(ctx: ToolContext): string {
  return resolverDentro(dirFixtures(ctx), "maestros")
}

export function dirCaso(ctx: ToolContext, caso: string): string {
  const raizCasos = ctx.casosDir
    ? resolverDentro(ctx.directory, ctx.casosDir)
    : resolverDentro(dirFixtures(ctx), "solicitudes")
  return resolverDentro(raizCasos, validarCaso(caso))
}

export function dirSalida(ctx: ToolContext, ...partes: string[]): string {
  return resolverDentro(ctx.directory, "out", ...partes)
}

function esNoEncontrado(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === "ENOENT"
}

/** Lee un JSON obligatorio con mensajes de error claros (inexistente o malformado). */
export async function leerJson(ruta: string, etiqueta: string): Promise<unknown> {
  let texto: string
  try {
    texto = await readFile(ruta, "utf8")
  } catch (error) {
    if (esNoEncontrado(error)) throw new ErrorDeNegocio(`No existe ${etiqueta}.`)
    throw new ErrorDeNegocio(`No se pudo leer ${etiqueta}.`)
  }
  try {
    return JSON.parse(texto.replace(/^\uFEFF/, "")) as unknown
  } catch {
    throw new ErrorDeNegocio(`El archivo ${etiqueta} está malformado (JSON inválido).`)
  }
}

/** Lee un JSON opcional: devuelve null si el archivo no existe. */
export async function leerJsonOpcional(ruta: string, etiqueta: string): Promise<unknown | null> {
  try {
    await readFile(ruta)
  } catch (error) {
    if (esNoEncontrado(error)) return null
    throw new ErrorDeNegocio(`No se pudo leer ${etiqueta}.`)
  }
  return leerJson(ruta, etiqueta)
}

/** Lee un texto opcional: devuelve null si el archivo no existe. */
export async function leerTextoOpcional(ruta: string, etiqueta: string): Promise<string | null> {
  try {
    const texto = await readFile(ruta, "utf8")
    return texto.replace(/^\uFEFF/, "").replaceAll("\r\n", "\n")
  } catch (error) {
    if (esNoEncontrado(error)) return null
    throw new ErrorDeNegocio(`No se pudo leer ${etiqueta}.`)
  }
}
