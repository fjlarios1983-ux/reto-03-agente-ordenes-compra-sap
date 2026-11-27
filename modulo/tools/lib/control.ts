import { appendFile, mkdir, stat } from "node:fs/promises"
import path from "node:path"
import { enSerie } from "../../util/serie"
import type { ToolContext } from "./contrato"
import { dirSalida } from "./rutas"

export type ResultadoControl = "creada" | "idempotente" | "bloqueada" | "pendiente_confirmacion"

export interface FilaControl {
  solicitud_id: string
  resultado: ResultadoControl
  numero_oc: string
  retroactiva: boolean
  bloqueos: string[]
  confirmaciones: string[]
}

const ENCABEZADO = "solicitud_id,resultado,numero_oc,retroactiva,bloqueos,confirmaciones,ts"

function celda(valor: string): string {
  return /[",\n\r]/.test(valor) ? `"${valor.replaceAll('"', '""')}"` : valor
}

async function existe(archivo: string): Promise<boolean> {
  try {
    await stat(archivo)
    return true
  } catch {
    return false
  }
}

/** Agrega una fila a out/control.csv por cada intento de creacion (HU-5). */
export async function registrarControl(ctx: ToolContext, fila: FilaControl): Promise<void> {
  const archivo = path.join(dirSalida(ctx), "control.csv")
  await enSerie(archivo, async () => {
    await mkdir(path.dirname(archivo), { recursive: true })
    const linea = [
      fila.solicitud_id,
      fila.resultado,
      fila.numero_oc,
      String(fila.retroactiva),
      fila.bloqueos.join(";"),
      fila.confirmaciones.join(";"),
      new Date().toISOString(),
    ]
      .map(celda)
      .join(",")
    const prefijo = (await existe(archivo)) ? "" : ENCABEZADO + "\n"
    await appendFile(archivo, prefijo + linea + "\n", "utf8")
  })
}
