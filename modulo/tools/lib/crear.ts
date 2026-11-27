import { SapMock } from "../../sap/mock"
import type { SapAdapter } from "../../sap/adapter"
import type { OrdenCompra } from "../../sap/orden-compra"
import { fallo, ok, type Resultado, type ToolContext } from "./contrato"
import { registrarControl, type ResultadoControl } from "./control"
import { construirOrden, describirHallazgos, prepararCaso } from "./payload"
import { dirMaestros } from "./rutas"
import { sonIguales, type Hallazgo } from "./validar"

export interface OcCreada {
  numero_oc: string
  /** null cuando la OC ya existia: el adaptador solo devuelve el numero. */
  fecha: string | null
  idempotente: boolean
}

function obtenerSap(ctx: ToolContext): SapAdapter {
  return ctx.sap ?? new SapMock(ctx.directory, dirMaestros(ctx))
}

/** Los payloads se comparan sin el campo confirmado_por: lo asigna oc_crear al confirmar. */
function sinConfirmadoPor(orden: unknown): unknown {
  if (orden === null || typeof orden !== "object") return orden
  const copia = JSON.parse(JSON.stringify(orden)) as { excepciones?: Array<Record<string, unknown>> }
  if (Array.isArray(copia.excepciones)) {
    copia.excepciones = copia.excepciones.map((e) => ({ ...e, confirmado_por: null }))
  }
  return copia
}

function camposDistintos(recibido: unknown, calculado: OrdenCompra): string[] {
  if (recibido === null || typeof recibido !== "object" || Array.isArray(recibido)) return ["payload"]
  const a = sinConfirmadoPor(recibido) as Record<string, unknown>
  const b = sinConfirmadoPor(calculado) as Record<string, unknown>
  const claves = new Set([...Object.keys(a), ...Object.keys(b)])
  return [...claves].filter((k) => !sonIguales(a[k], b[k]))
}

/**
 * Crea la OC en el SAP simulado (HU-5). Recalcula la validacion y el payload desde fixtures,
 * exige confirmacion cuando hay excepciones, es idempotente por solicitud_id y registra
 * cada intento en out/control.csv.
 */
export async function crearOrdenCompra(
  ctx: ToolContext,
  caso: string,
  payloadRecibido: unknown,
  confirmado: boolean,
): Promise<Resultado<OcCreada>> {
  const preparado = await prepararCaso(ctx, caso)
  const { evaluacion, paquete } = preparado
  const solicitudId = paquete.solicitud.solicitud_id
  const codigos = (hallazgos: Hallazgo[]): string[] => hallazgos.map((h) => h.codigo)

  const registrar = async (resultado: ResultadoControl, numeroOc: string): Promise<void> => {
    await registrarControl(ctx, {
      solicitud_id: solicitudId,
      resultado,
      numero_oc: numeroOc,
      retroactiva: evaluacion.retroactiva,
      bloqueos: codigos(evaluacion.bloqueos),
      confirmaciones: codigos(evaluacion.confirmaciones),
    })
  }

  if (!evaluacion.apta) {
    await registrar("bloqueada", "")
    return fallo(`No se crea la OC: el caso tiene bloqueos. ${describirHallazgos(evaluacion.bloqueos)}`)
  }

  const { payload } = await construirOrden(ctx, caso, preparado)
  if (payloadRecibido !== undefined) {
    const distintos = camposDistintos(payloadRecibido, payload)
    if (distintos.length > 0) {
      return fallo(
        `El payload recibido no coincide con el recalculado desde el caso (campos: ${distintos.join(", ")}). No se crea la OC. Use el payload devuelto por oc_construir_payload.`,
      )
    }
  }

  const sap = obtenerSap(ctx)
  const existente = await sap.buscarOrdenPorReferencia(solicitudId)
  if (existente) {
    await registrar("idempotente", existente.numero_oc)
    return ok({ numero_oc: existente.numero_oc, fecha: null, idempotente: true })
  }

  if (evaluacion.confirmaciones.length > 0) {
    if (!confirmado) {
      await registrar("pendiente_confirmacion", "")
      return fallo(
        `Falta confirmación del usuario. Confirmaciones pendientes: ${describirHallazgos(evaluacion.confirmaciones)}`,
      )
    }
    if (ctx.verificarConfirmacion && !ctx.verificarConfirmacion(caso)) {
      await registrar("pendiente_confirmacion", "")
      return fallo(
        "No hay una confirmación del usuario registrada para este caso en la sesión. Pregunte al usuario y espere su respuesta antes de crear la OC.",
      )
    }
  }

  const quien = `analista (${ctx.sessionId})`
  const orden: OrdenCompra = {
    ...payload,
    excepciones: payload.excepciones.map((e) => ({ ...e, confirmado_por: quien })),
  }
  const creada = await sap.crearOrden(orden)
  await registrar("creada", creada.numero_oc)
  return ok({ numero_oc: creada.numero_oc, fecha: creada.fecha, idempotente: false })
}
