import { appendFile, mkdir } from "node:fs/promises"
import path from "node:path"
import type { Resultado, ToolContext } from "./contrato"

const MAX_ARGS = 500

/** Resumen corto del resultado para el log: sin datos completos ni secretos. */
function resumir(resultado: Resultado<unknown>): string {
  if (!resultado.ok) return resultado.error.slice(0, 300)
  const data = resultado.data
  if (data !== null && typeof data === "object") {
    return `claves: ${Object.keys(data as Record<string, unknown>).join(",")}`.slice(0, 300)
  }
  return String(data).slice(0, 300)
}

/**
 * Agrega una linea a out/log.jsonl por cada llamada a herramienta (CA4).
 * Nunca lanza: un fallo de escritura del log no debe romper la herramienta.
 */
export async function registrarLlamada(
  ctx: ToolContext,
  herramienta: string,
  args: unknown,
  resultado: Resultado<unknown>,
): Promise<void> {
  try {
    const archivo = path.join(path.resolve(ctx.directory), "out", "log.jsonl")
    await mkdir(path.dirname(archivo), { recursive: true })
    const linea = {
      ts: new Date().toISOString(),
      sessionId: ctx.sessionId,
      herramienta,
      args: JSON.stringify(args ?? {}).slice(0, MAX_ARGS),
      ok: resultado.ok,
      resumen: resumir(resultado),
    }
    await appendFile(archivo, JSON.stringify(linea) + "\n", "utf8")
  } catch {
    // El log es auxiliar.
  }
}
