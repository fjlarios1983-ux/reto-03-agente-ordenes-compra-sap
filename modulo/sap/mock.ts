import { appendFile, mkdir, readFile } from "node:fs/promises"
import path from "node:path"
import { enSerie } from "../util/serie"
import type { SapAdapter } from "./adapter"
import type { OrdenCompra } from "./orden-compra"

const PRIMER_NUMERO = 4500000001

interface RegistroOrden {
  numero_oc: string
  fecha: string
  solicitud_id: string
  orden: OrdenCompra
}

async function leerRegistros(archivo: string): Promise<RegistroOrden[]> {
  let contenido: string
  try {
    contenido = await readFile(archivo, "utf8")
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return []
    throw error
  }
  const registros: RegistroOrden[] = []
  for (const linea of contenido.split("\n")) {
    if (linea.trim() === "") continue
    registros.push(JSON.parse(linea) as RegistroOrden)
  }
  return registros
}

/**
 * SAP simulado sobre archivos: escribe en out/sap/ordenes.jsonl y consulta proveedores
 * en los maestros de fixtures. Asigna numeros secuenciales desde 4500000001.
 */
export class SapMock implements SapAdapter {
  private readonly archivoOrdenes: string
  private readonly archivoProveedores: string

  constructor(directory: string, maestrosDir: string) {
    this.archivoOrdenes = path.join(directory, "out", "sap", "ordenes.jsonl")
    this.archivoProveedores = path.join(maestrosDir, "proveedores.json")
  }

  async consultarProveedor(nit: string): Promise<{ codigo_sap: string; activo: boolean } | null> {
    const texto = await readFile(this.archivoProveedores, "utf8")
    const lista = JSON.parse(texto) as Array<{ nit: string; codigo_sap: string; activo: boolean }>
    const encontrado = lista.find((p) => p.nit === nit)
    return encontrado ? { codigo_sap: encontrado.codigo_sap, activo: encontrado.activo } : null
  }

  async buscarOrdenPorReferencia(solicitud_id: string): Promise<{ numero_oc: string } | null> {
    const registros = await leerRegistros(this.archivoOrdenes)
    const existente = registros.find((r) => r.solicitud_id === solicitud_id)
    return existente ? { numero_oc: existente.numero_oc } : null
  }

  async crearOrden(orden: OrdenCompra): Promise<{ numero_oc: string; fecha: string }> {
    return enSerie(this.archivoOrdenes, async () => {
      const registros = await leerRegistros(this.archivoOrdenes)
      const existente = registros.find((r) => r.solicitud_id === orden.referencia.solicitud_id)
      if (existente) return { numero_oc: existente.numero_oc, fecha: existente.fecha }

      const ultimo = registros.reduce((max, r) => Math.max(max, Number(r.numero_oc)), PRIMER_NUMERO - 1)
      const numero_oc = String(ultimo + 1)
      const fecha = new Date().toISOString()
      const registro: RegistroOrden = {
        numero_oc,
        fecha,
        solicitud_id: orden.referencia.solicitud_id,
        orden,
      }
      await mkdir(path.dirname(this.archivoOrdenes), { recursive: true })
      await appendFile(this.archivoOrdenes, JSON.stringify(registro) + "\n", "utf8")
      return { numero_oc, fecha }
    })
  }
}
