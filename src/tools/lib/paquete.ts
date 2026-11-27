import path from "node:path"
import { z } from "zod"
import { ErrorDeNegocio, type ToolContext } from "./contrato"
import { dirCaso, leerJson, leerJsonOpcional, leerTextoOpcional } from "./rutas"
import { contieneAprobado, extraerEmail, normalizarNit, parseImporte, sumarDias } from "./texto"

const CAMPOS_NUMERICOS = ["cantidad", "valor_unitario", "valor_total"] as const

export const SolicitudSchema = z.object({
  solicitud_id: z.string().min(1),
  solicitante: z.string(),
  proveedor_nombre: z.string().min(1),
  proveedor_nit: z.string().optional(),
  descripcion: z.string().min(1),
  centro_costo: z.string().min(1),
  subarea: z.string().min(1),
  cantidad: z.number(),
  valor_unitario: z.number(),
  valor_total: z.number(),
  moneda: z.string().min(1),
  indicador_iva: z.string().optional(),
  condiciones_pago: z.string().optional(),
  fecha_solicitud: z.string().min(1),
})

const CorreoSchema = z.object({
  id: z.string().min(1),
  de: z.string(),
  asunto: z.string(),
  fecha: z.string(),
  cuerpo: z.string().optional(),
  adjuntos: z.array(z.string()).optional(),
})

const AprobacionSchema = z.object({
  de: z.string(),
  para: z.string(),
  fecha: z.string(),
  asunto: z.string(),
  cuerpo: z.string(),
})

export type Solicitud = z.infer<typeof SolicitudSchema>

export interface PaqueteCotizacion {
  proveedor: string
  nit: string | null
  total: number
  moneda: string
  validez_hasta: string | null
  texto: string
  referencia: string | null
  fecha: string | null
  items: Array<{ descripcion: string; cantidad: number }>
}

export interface PaqueteAprobacion {
  de: string
  para: string
  fecha: string
  asunto: string
  aprobado: boolean
  texto: string
}

export interface PaqueteFactura {
  numero: string
  fecha: string
  total: number
}

export interface Paquete {
  correo: { id: string; de: string; asunto: string; fecha: string }
  solicitud: Solicitud
  cotizacion: PaqueteCotizacion | null
  aprobacion: PaqueteAprobacion | null
  factura: PaqueteFactura | null
}

export interface PaqueteLeido {
  paquete: Paquete
  /** Nombres de los adjuntos que no existen (por ejemplo "cotizacion.txt"). */
  faltantes: string[]
}

function mensajeZod(archivo: string, error: z.ZodError): string {
  const primero = error.issues[0]
  const campo = primero?.path.join(".") ?? "(raiz)"
  if ((CAMPOS_NUMERICOS as readonly string[]).includes(campo)) {
    return `Monto no numérico en ${archivo}: el campo "${campo}" debe ser un número.`
  }
  return `${archivo} es inválido: el campo "${campo}" no cumple el formato esperado (${primero?.message ?? "error"}).`
}

function parsear<S extends z.ZodType>(esquema: S, crudo: unknown, archivo: string): z.infer<S> {
  const resultado = esquema.safeParse(crudo)
  if (!resultado.success) throw new ErrorDeNegocio(mensajeZod(archivo, resultado.error))
  return resultado.data
}

function primero(texto: string, patron: RegExp): string | null {
  return patron.exec(texto)?.[1]?.trim() ?? null
}

/** Extrae los datos de cotizacion.txt. Lanza ErrorDeNegocio si no puede leer el total. */
export function parsearCotizacion(texto: string): PaqueteCotizacion {
  const referencia = primero(texto, /^COTIZACI[ÓO]N\s+(\S+)/m)
  const fecha = primero(texto, /^Fecha:\s*(\d{4}-\d{2}-\d{2})/m)
  const proveedor = primero(texto, /^Proveedor:\s*(.+)$/m) ?? ""
  const nitCrudo = primero(texto, /^NIT:\s*([\d.\-]+)/m)

  const totalMatch = /^TOTAL[^:\n]*:\s*([A-Z]{3})\s*([\d.,]+)/m.exec(texto)
  if (!totalMatch) throw new ErrorDeNegocio("No se pudo leer el total de cotizacion.txt.")
  const total = parseImporte(totalMatch[2] ?? "")
  if (!Number.isFinite(total)) throw new ErrorDeNegocio("El total de cotizacion.txt no es numérico.")

  const items: Array<{ descripcion: string; cantidad: number }> = []
  const patronItem = /^\d+\.\s*(.+?)\s*\|\s*Cantidad:\s*([\d.,]+)/gm
  for (const m of texto.matchAll(patronItem)) {
    const cantidad = parseImporte(m[2] ?? "")
    if (Number.isFinite(cantidad)) items.push({ descripcion: (m[1] ?? "").trim(), cantidad })
  }

  const dias = primero(texto, /^Validez de la oferta:\s*(\d+)/m)
  const validez_hasta = fecha && dias ? sumarDias(fecha, Number(dias)) : null

  return {
    proveedor,
    nit: nitCrudo ? normalizarNit(nitCrudo) : null,
    total,
    moneda: totalMatch[1] ?? "COP",
    validez_hasta,
    texto,
    referencia,
    fecha,
    items,
  }
}

/** Extrae los datos de factura.txt. */
export function parsearFactura(texto: string): PaqueteFactura {
  const numero = primero(texto, /No\.\s*(\S+)/)
  const fecha = primero(texto, /Fecha de emisi[óo]n:\s*(\d{4}-\d{2}-\d{2})/)
  const totalCrudo = primero(texto, /^TOTAL:\s*[A-Z]{3}\s*([\d.,]+)/m)
  const total = totalCrudo ? parseImporte(totalCrudo) : Number.NaN
  if (!numero || !fecha) throw new ErrorDeNegocio("No se pudo leer el número o la fecha de factura.txt.")
  if (!Number.isFinite(total)) throw new ErrorDeNegocio("El total de factura.txt no es numérico.")
  return { numero, fecha, total }
}

/** Lee y normaliza el paquete de un caso. Un adjunto ausente se reporta como null y en `faltantes`. */
export async function leerPaquete(ctx: ToolContext, caso: string): Promise<PaqueteLeido> {
  const dir = dirCaso(ctx, caso)
  const etiqueta = (archivo: string) => `${caso}/${archivo}`

  const correoCrudo = await leerJson(path.join(dir, "correo.json"), etiqueta("correo.json"))
  const solicitudCrudo = await leerJson(path.join(dir, "solicitud.json"), etiqueta("solicitud.json"))
  const correo = parsear(CorreoSchema, correoCrudo, "correo.json")
  const solicitud = parsear(SolicitudSchema, solicitudCrudo, "solicitud.json")

  const faltantes: string[] = []

  const textoCotizacion = await leerTextoOpcional(path.join(dir, "cotizacion.txt"), etiqueta("cotizacion.txt"))
  let cotizacion: PaqueteCotizacion | null = null
  if (textoCotizacion === null) faltantes.push("cotizacion.txt")
  else cotizacion = parsearCotizacion(textoCotizacion)

  const aprobacionCruda = await leerJsonOpcional(path.join(dir, "aprobacion.json"), etiqueta("aprobacion.json"))
  let aprobacion: PaqueteAprobacion | null = null
  if (aprobacionCruda === null) {
    faltantes.push("aprobacion.json")
  } else {
    const a = parsear(AprobacionSchema, aprobacionCruda, "aprobacion.json")
    aprobacion = {
      de: extraerEmail(a.de),
      para: a.para,
      fecha: a.fecha,
      asunto: a.asunto,
      aprobado: contieneAprobado(a.cuerpo),
      texto: a.cuerpo,
    }
  }

  const textoFactura = await leerTextoOpcional(path.join(dir, "factura.txt"), etiqueta("factura.txt"))
  let factura: PaqueteFactura | null = null
  if (textoFactura !== null) factura = parsearFactura(textoFactura)
  else if (correo.adjuntos?.includes("factura.pdf")) faltantes.push("factura.txt")

  return {
    paquete: {
      correo: { id: correo.id, de: correo.de, asunto: correo.asunto, fecha: correo.fecha },
      solicitud: { ...solicitud },
      cotizacion,
      aprobacion,
      factura,
    },
    faltantes,
  }
}
