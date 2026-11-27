import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import { OrdenCompraSchema, type OrdenCompra } from "../../sap/orden-compra"
import { ErrorDeNegocio, type ToolContext } from "./contrato"
import { hashEvidencia } from "./evidencia"
import { cargarMaestros } from "./maestros"
import { leerPaquete, type Paquete } from "./paquete"
import { dirSalida, validarCaso } from "./rutas"
import { evaluar, type Evaluacion, type Hallazgo } from "./validar"


const MAX_DESCRIPCION = 40

export type FuenteDato = "solicitud" | "cotizacion" | "correo" | "aprobacion" | "maestro.proveedores" | "derivado"

export interface EntradaTraza {
  campo: string
  valor: unknown
  fuente: FuenteDato
  /** Detalle del origen cuando la fuente es "derivado" o hay una transformacion. */
  origen?: string
}

export interface Trazabilidad {
  caso: string
  solicitud_id: string
  campos: EntradaTraza[]
  notas: string[]
}

export interface OrdenConstruida {
  payload: OrdenCompra
  evaluacion: Evaluacion
  paquete: Paquete
  trazabilidad: Trazabilidad
}

export function describirHallazgos(hallazgos: Hallazgo[]): string {
  return hallazgos.map((h) => `${h.codigo}: ${h.detalle}`).join(" | ")
}

/**
 * Deriva la unidad de medida de forma determinista a partir del texto del primer item de la
 * cotizacion (o de la descripcion de la solicitud si no hay cotizacion). Solo se considera el
 * inicio del texto: "Hora de..." es H, "Mes de..." es MES y todo lo demas es UN.
 */
export function derivarUnidad(paquete: Paquete): { unidad: "UN" | "H" | "MES"; origen: string } {
  const texto = paquete.cotizacion?.items[0]?.descripcion ?? paquete.solicitud.descripcion
  const fuente = paquete.cotizacion?.items[0] ? "cotizacion.txt (item 1)" : "solicitud.json (descripcion)"
  const inicio = texto.trim().toLowerCase()
  if (/^horas?\b/.test(inicio)) return { unidad: "H", origen: `${fuente}: "${texto}" empieza por "hora"` }
  if (/^(mes|meses|mensualidad)\b/.test(inicio)) return { unidad: "MES", origen: `${fuente}: "${texto}" empieza por "mes"` }
  return { unidad: "UN", origen: `${fuente}: sin indicio de hora o mes, se usa UN` }
}

/**
 * Relee el caso, valida y construye el payload validado contra el esquema zod.
 * Devuelve ErrorDeNegocio si el caso no es apto.
 */
export async function prepararCaso(ctx: ToolContext, caso: string): Promise<CasoPreparado> {
  validarCaso(caso)
  const { paquete, faltantes } = await leerPaquete(ctx, caso)
  const maestros = await cargarMaestros(ctx)
  return { paquete, faltantes, evaluacion: evaluar(paquete, maestros) }
}

export interface CasoPreparado {
  paquete: Paquete
  faltantes: string[]
  evaluacion: Evaluacion
}

export async function construirOrden(
  ctx: ToolContext,
  caso: string,
  preparado?: CasoPreparado,
): Promise<OrdenConstruida> {
  const { paquete, evaluacion } = preparado ?? (await prepararCaso(ctx, caso))
  if (!evaluacion.apta) {
    throw new ErrorDeNegocio(`El caso ${caso} no es apto para crear la OC. Bloqueos: ${describirHallazgos(evaluacion.bloqueos)}`)
  }
  const { proveedor } = evaluacion
  const { aprobacion } = paquete
  if (!proveedor || !aprobacion) {
    throw new ErrorDeNegocio(`El caso ${caso} no tiene proveedor o aprobación válidos.`)
  }

  const s = paquete.solicitud
  const traza: EntradaTraza[] = []
  const notas: string[] = []
  const registrar = (campo: string, valor: unknown, fuente: FuenteDato, origen?: string): void => {
    traza.push(origen === undefined ? { campo, valor, fuente } : { campo, valor, fuente, origen })
  }

  const condiciones = s.condiciones_pago?.trim() ? s.condiciones_pago : evaluacion.derivados.condiciones_pago
  const indicadorIva = s.indicador_iva?.trim() ? s.indicador_iva : evaluacion.derivados.indicador_iva
  if (!condiciones || !indicadorIva) {
    throw new ErrorDeNegocio("No se pudo determinar el indicador de IVA o las condiciones de pago.")
  }

  const evidencia = hashEvidencia(aprobacion)
  const { unidad, origen: origenUnidad } = derivarUnidad(paquete)
  const descripcion =
    s.descripcion.length > MAX_DESCRIPCION ? s.descripcion.slice(0, MAX_DESCRIPCION).trimEnd() : s.descripcion
  if (descripcion !== s.descripcion) {
    notas.push(`descripción truncada de ${s.descripcion.length} a ${descripcion.length} caracteres (límite SAP de ${MAX_DESCRIPCION}).`)
  }
  notas.push("precio_unitario y montos se toman de la solicitud tal cual, con IVA incluido (supuesto H3).")

  const candidato = {
    referencia: {
      solicitud_id: s.solicitud_id,
      correo_id: paquete.correo.id,
      cotizacion_ref: paquete.cotizacion?.referencia ?? null,
    },
    sociedad: "1000",
    organizacion_compras: "1000",
    proveedor: { codigo_sap: proveedor.codigo_sap, nit: proveedor.nit, nombre: proveedor.nombre },
    moneda: s.moneda,
    condiciones_pago: condiciones,
    aprobador: { email: aprobacion.de, fecha_aprobacion: aprobacion.fecha, evidencia_sha256: evidencia },
    posiciones: [
      {
        numero: 10,
        descripcion,
        cantidad: s.cantidad,
        unidad,
        precio_unitario: s.valor_unitario,
        centro_costo: s.centro_costo,
        subarea: s.subarea,
        indicador_iva: indicadorIva,
      },
    ],
    excepciones: evaluacion.confirmaciones.map((c) => ({
      codigo: c.codigo,
      detalle: c.detalle,
      confirmado_por: null,
    })),
  }

  const validado = OrdenCompraSchema.safeParse(candidato)
  if (!validado.success) {
    const problema = validado.error.issues[0]
    const campo = problema?.path.join(".") ?? "(raiz)"
    if (campo === "moneda") {
      throw new ErrorDeNegocio(`Moneda no soportada: "${s.moneda}". Solo se admiten COP y USD.`)
    }
    throw new ErrorDeNegocio(`El payload no cumple el esquema en "${campo}": ${problema?.message ?? "error"}`)
  }
  const payload = validado.data

  registrar("referencia.solicitud_id", s.solicitud_id, "solicitud")
  registrar("referencia.correo_id", paquete.correo.id, "correo")
  registrar("referencia.cotizacion_ref", payload.referencia.cotizacion_ref, "cotizacion")
  registrar("sociedad", "1000", "derivado", "constante definida por el PRD")
  registrar("organizacion_compras", "1000", "derivado", "constante definida por el PRD")
  registrar("proveedor.codigo_sap", proveedor.codigo_sap, "maestro.proveedores")
  registrar("proveedor.nit", proveedor.nit, "maestro.proveedores")
  registrar("proveedor.nombre", proveedor.nombre, "maestro.proveedores")
  registrar("moneda", s.moneda, "solicitud")
  if (s.condiciones_pago?.trim()) registrar("condiciones_pago", condiciones, "solicitud")
  else registrar("condiciones_pago", condiciones, "derivado", "maestro.proveedores.condiciones_pago_default")
  registrar("aprobador.email", aprobacion.de, "aprobacion")
  registrar("aprobador.fecha_aprobacion", aprobacion.fecha, "aprobacion")
  registrar("aprobador.evidencia_sha256", evidencia, "derivado", "sha256 del texto canónico de la aprobación")
  registrar("posiciones[0].numero", 10, "derivado", "una posición por solicitud")
  registrar(
    "posiciones[0].descripcion",
    descripcion,
    "solicitud",
    descripcion !== s.descripcion ? "truncada a 40 caracteres" : undefined,
  )
  registrar("posiciones[0].cantidad", s.cantidad, "solicitud")
  registrar("posiciones[0].unidad", unidad, "derivado", origenUnidad)
  registrar("posiciones[0].precio_unitario", s.valor_unitario, "solicitud")
  registrar("posiciones[0].centro_costo", s.centro_costo, "solicitud")
  registrar("posiciones[0].subarea", s.subarea, "solicitud")
  if (s.indicador_iva?.trim()) registrar("posiciones[0].indicador_iva", indicadorIva, "solicitud")
  else registrar("posiciones[0].indicador_iva", indicadorIva, "derivado", "maestro.proveedores.indicador_iva_default")
  payload.excepciones.forEach((e, i) => {
    registrar(`excepciones[${i}]`, e.codigo, "derivado", "confirmación detectada por oc_validar")
  })

  return {
    payload,
    evaluacion,
    paquete,
    trazabilidad: { caso, solicitud_id: s.solicitud_id, campos: traza, notas },
  }
}

/** Escribe out/<caso>/trazabilidad.json y devuelve su ruta relativa. */
export async function escribirTrazabilidad(ctx: ToolContext, caso: string, t: Trazabilidad): Promise<string> {
  const destino = path.join(dirSalida(ctx, caso), "trazabilidad.json")
  await mkdir(path.dirname(destino), { recursive: true })
  await writeFile(destino, JSON.stringify(t, null, 2) + "\n", "utf8")
  return `out/${caso}/trazabilidad.json`
}
