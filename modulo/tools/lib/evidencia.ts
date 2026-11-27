import { createHash } from "node:crypto"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import { ErrorDeNegocio, ok, type Resultado, type ToolContext } from "./contrato"
import { leerPaquete, type PaqueteAprobacion } from "./paquete"
import { dirSalida, validarCaso } from "./rutas"

/**
 * Texto canonico de la aprobacion: encabezados (de, para, fecha, asunto) y cuerpo.
 * El mismo contenido produce siempre el mismo texto, y por tanto el mismo hash (H1).
 */
export function textoCanonico(a: Pick<PaqueteAprobacion, "de" | "para" | "fecha" | "asunto" | "texto">): string {
  const cuerpo = a.texto.replaceAll("\r\n", "\n").trimEnd()
  return `De: ${a.de}\nPara: ${a.para}\nFecha: ${a.fecha}\nAsunto: ${a.asunto}\n\n${cuerpo}\n`
}

export function sha256(texto: string): string {
  return createHash("sha256").update(texto, "utf8").digest("hex")
}

/** Hash de la evidencia de una aprobacion. Lo usan oc_construir_payload y oc_generar_evidencia. */
export function hashEvidencia(a: Pick<PaqueteAprobacion, "de" | "para" | "fecha" | "asunto" | "texto">): string {
  return sha256(textoCanonico(a))
}

/** Escribe out/<caso>/aprobacion.txt con el contenido canonico y su sha256. */
export async function generarEvidenciaTxt(
  ctx: ToolContext,
  caso: string,
): Promise<Resultado<{ ruta: string; sha256: string }>> {
  validarCaso(caso)
  const { paquete } = await leerPaquete(ctx, caso)
  if (!paquete.aprobacion) {
    throw new ErrorDeNegocio(`El caso ${caso} no tiene correo de aprobación (aprobacion.json): no hay evidencia que generar.`)
  }
  const contenido = textoCanonico(paquete.aprobacion)
  const hash = sha256(contenido)
  const destino = path.join(dirSalida(ctx, caso), "aprobacion.txt")
  await mkdir(path.dirname(destino), { recursive: true })
  await writeFile(destino, `${contenido}\nsha256: ${hash}\n`, "utf8")
  return ok({ ruta: `out/${caso}/aprobacion.txt`, sha256: hash })
}
