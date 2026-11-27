import { ErrorDeNegocio } from "./contrato"
import type { Centro, Maestros, Proveedor } from "./maestros"
import type { Paquete } from "./paquete"
import { diaCalendario, formatearMonto, normalizarNit, normalizarNombre } from "./texto"

export interface Hallazgo {
  codigo: string
  detalle: string
  accion_sugerida: string
}

export interface Derivados {
  proveedor_nit?: string
  codigo_sap?: string
  indicador_iva?: string
  condiciones_pago?: string
}

export interface Evaluacion {
  apta: boolean
  bloqueos: Hallazgo[]
  confirmaciones: Hallazgo[]
  derivados: Derivados
  retroactiva: boolean
  /** Datos internos para construir el payload. No forman parte de la salida publica de oc_validar. */
  proveedor: Proveedor | null
  centro: Centro | null
}

const TOLERANCIA_COTIZACION = 0.02
const TOLERANCIA_TOTAL = 1

function buscarProveedor(paquete: Paquete, maestros: Maestros): Proveedor | null {
  const nit = paquete.solicitud.proveedor_nit
  if (nit && nit.trim() !== "") {
    const buscado = normalizarNit(nit)
    return maestros.proveedores.find((p) => normalizarNit(p.nit) === buscado) ?? null
  }
  const nombre = normalizarNombre(paquete.solicitud.proveedor_nombre)
  return maestros.proveedores.find((p) => normalizarNombre(p.nombre) === nombre) ?? null
}

function exigirMontosValidos(paquete: Paquete): void {
  const s = paquete.solicitud
  for (const [campo, valor] of [
    ["cantidad", s.cantidad],
    ["valor_unitario", s.valor_unitario],
    ["valor_total", s.valor_total],
  ] as const) {
    if (!Number.isFinite(valor)) {
      throw new ErrorDeNegocio(`Monto no numérico en solicitud.json: "${campo}".`)
    }
  }
  if (!(s.valor_total > 0)) {
    throw new ErrorDeNegocio("El valor_total de la solicitud debe ser mayor que cero.")
  }
}

/** Aplica las reglas RC1 a RC10. Evalua cada regla de forma independiente y es determinista. */
export function evaluar(paquete: Paquete, maestros: Maestros): Evaluacion {
  exigirMontosValidos(paquete)
  const s = paquete.solicitud
  const bloqueos: Hallazgo[] = []
  const confirmaciones: Hallazgo[] = []
  const derivados: Derivados = {}
  let retroactiva = false

  const fechaSolicitud = diaCalendario(s.fecha_solicitud, "solicitud.json (fecha_solicitud)")
  const proveedor = buscarProveedor(paquete, maestros)
  const centro = maestros.centros.find((c) => c.centro_costo === s.centro_costo) ?? null

  // RC1: proveedor existente y activo.
  if (!proveedor) {
    const clave = s.proveedor_nit ? `NIT ${s.proveedor_nit}` : `nombre "${s.proveedor_nombre}"`
    bloqueos.push({
      codigo: "RC1",
      detalle: `El proveedor (${clave}) no existe en el maestro de proveedores.`,
      accion_sugerida:
        "Solicitar el alta del proveedor en SAP o confirmar con el solicitante que el NIT y el nombre sean correctos.",
    })
  } else if (!proveedor.activo) {
    bloqueos.push({
      codigo: "RC1",
      detalle: `El proveedor ${proveedor.nombre} (NIT ${proveedor.nit}) está inactivo en el maestro.`,
      accion_sugerida: "Solicitar la reactivación del proveedor o elegir otro proveedor.",
    })
  }

  // RC4: el centro de costo existe y la subarea le pertenece.
  if (!centro) {
    bloqueos.push({
      codigo: "RC4",
      detalle: `El centro de costo ${s.centro_costo} no existe en el maestro.`,
      accion_sugerida: "Pedir al solicitante el centro de costo correcto.",
    })
  } else if (!centro.subareas.includes(s.subarea)) {
    bloqueos.push({
      codigo: "RC4",
      detalle: `La subárea "${s.subarea}" no pertenece al centro ${s.centro_costo}. Subáreas válidas: ${centro.subareas.join(", ")}.`,
      accion_sugerida: "Pedir al solicitante la subárea correcta del centro de costo.",
    })
  }

  // RC2 y RC3: aprobacion, aprobador del centro y tope.
  const aprobacion = paquete.aprobacion
  if (!aprobacion) {
    bloqueos.push({
      codigo: "RC2",
      detalle: "No hay correo de aprobación en el paquete.",
      accion_sugerida: "Pedir al solicitante el correo de aprobación del líder.",
    })
  } else {
    if (!aprobacion.aprobado) {
      bloqueos.push({
        codigo: "RC2",
        detalle: `El correo de aprobación de ${aprobacion.de} no contiene la palabra "Aprobado".`,
        accion_sugerida: "Pedir al líder una aprobación explícita.",
      })
    }
    if (centro) {
      const aprobador = centro.aprobadores.find((a) => a.email.toLowerCase() === aprobacion.de)
      if (!aprobador) {
        const topes = centro.aprobadores.map((a) => a.tope)
        const topeMaximo = topes.length > 0 ? Math.max(...topes) : 0
        const emails = centro.aprobadores.map((a) => a.email).join(", ")
        bloqueos.push({
          codigo: "RC2",
          detalle: `${aprobacion.de} no figura como aprobador del centro ${s.centro_costo}. Aprobadores del centro: ${emails || "ninguno"}.`,
          accion_sugerida: "Pedir la aprobación a un aprobador autorizado del centro de costo, o corregir el centro de costo.",
        })
        if (s.valor_total > topeMaximo) {
          bloqueos.push({
            codigo: "RC3",
            detalle: `El valor total ${formatearMonto(s.valor_total)} supera el tope máximo de los aprobadores del centro ${s.centro_costo} (${formatearMonto(topeMaximo)}).`,
            accion_sugerida:
              "Escalar a un aprobador con mayor autoridad, dividir la compra o revisar el centro de costo con el solicitante.",
          })
        }
      } else if (s.valor_total > aprobador.tope) {
        bloqueos.push({
          codigo: "RC3",
          detalle: `El valor total ${formatearMonto(s.valor_total)} supera el tope de ${aprobacion.de} (${formatearMonto(aprobador.tope)}) en el centro ${s.centro_costo}.`,
          accion_sugerida: "Pedir la aprobación a un aprobador con tope suficiente.",
        })
      }
    }
  }

  // RC10: cantidad x valor unitario = valor total (+/- 1).
  const calculado = s.cantidad * s.valor_unitario
  if (Math.abs(calculado - s.valor_total) > TOLERANCIA_TOTAL) {
    bloqueos.push({
      codigo: "RC10",
      detalle: `Cantidad (${s.cantidad}) x valor unitario (${formatearMonto(s.valor_unitario)}) = ${formatearMonto(calculado)}, pero el valor total es ${formatearMonto(s.valor_total)}.`,
      accion_sugerida: "Pedir al solicitante que corrija la cantidad, el valor unitario o el valor total.",
    })
  }

  // RC5: cotizacion contra solicitud.
  const cotizacion = paquete.cotizacion
  if (!cotizacion) {
    confirmaciones.push({
      codigo: "RC5",
      detalle: "No hay cotización en el paquete.",
      accion_sugerida: "Confirmar que se crea la OC sin cotización o pedirla al solicitante.",
    })
  } else {
    const diferencia = Math.abs(cotizacion.total - s.valor_total) / s.valor_total
    if (diferencia > TOLERANCIA_COTIZACION) {
      confirmaciones.push({
        codigo: "RC5",
        detalle: `El total de la cotización (${formatearMonto(cotizacion.total)}) difiere de la solicitud (${formatearMonto(s.valor_total)}) en ${(diferencia * 100).toFixed(1)} %, por encima del 2 % permitido.`,
        accion_sugerida:
          "Confirmar con el solicitante cuál valor es el correcto. La OC se crearía con el valor de la solicitud.",
      })
    }
  }

  // RC6 y RC7: valores derivados del proveedor.
  if (proveedor) {
    if (!s.indicador_iva || s.indicador_iva.trim() === "") {
      derivados.indicador_iva = proveedor.indicador_iva_default
      const descripcion = maestros.iva.find((i) => i.codigo === proveedor.indicador_iva_default)?.descripcion
      confirmaciones.push({
        codigo: "RC6",
        detalle: `La solicitud no informa el indicador de IVA. Se propone ${proveedor.indicador_iva_default}${descripcion ? ` (${descripcion})` : ""}, el predeterminado del proveedor.`,
        accion_sugerida: "Confirmar el indicador de IVA propuesto.",
      })
    }
    if (!s.condiciones_pago || s.condiciones_pago.trim() === "") {
      derivados.condiciones_pago = proveedor.condiciones_pago_default
    }
    if (!s.proveedor_nit || s.proveedor_nit.trim() === "") {
      derivados.proveedor_nit = proveedor.nit
      derivados.codigo_sap = proveedor.codigo_sap
    }
  }

  // RC8: factura anterior a la solicitud (OC retroactiva).
  if (paquete.factura) {
    const fechaFactura = diaCalendario(paquete.factura.fecha, "factura.txt")
    if (fechaFactura < fechaSolicitud) {
      retroactiva = true
      confirmaciones.push({
        codigo: "RC8",
        detalle: `La factura ${paquete.factura.numero} (${fechaFactura}) es anterior a la solicitud (${fechaSolicitud}): la OC es retroactiva.`,
        accion_sugerida: "Confirmar que se crea la OC retroactiva. Queda marcada para el control de la dirección.",
      })
    }
  }

  // RC9: aprobacion anterior a la solicitud.
  if (aprobacion) {
    const fechaAprobacion = diaCalendario(aprobacion.fecha, "aprobacion.json")
    if (fechaAprobacion < fechaSolicitud) {
      confirmaciones.push({
        codigo: "RC9",
        detalle: `La aprobación (${fechaAprobacion}) es anterior a la fecha de la solicitud (${fechaSolicitud}).`,
        accion_sugerida: "Confirmar que la aprobación corresponde a esta solicitud.",
      })
    }
  }

  return {
    apta: bloqueos.length === 0,
    bloqueos,
    confirmaciones,
    derivados,
    retroactiva,
    proveedor,
    centro,
  }
}

/** Salida publica de oc_validar. */
export function resumenValidacion(e: Evaluacion): {
  apta: boolean
  bloqueos: Hallazgo[]
  confirmaciones: Hallazgo[]
  derivados: Derivados
  retroactiva: boolean
} {
  return {
    apta: e.apta,
    bloqueos: e.bloqueos,
    confirmaciones: e.confirmaciones,
    derivados: e.derivados,
    retroactiva: e.retroactiva,
  }
}

function estable(valor: unknown): string {
  if (Array.isArray(valor)) return `[${valor.map(estable).join(",")}]`
  if (valor !== null && typeof valor === "object") {
    const entradas = Object.entries(valor as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b))
    return `{${entradas.map(([k, v]) => `${JSON.stringify(k)}:${estable(v)}`).join(",")}}`
  }
  return JSON.stringify(valor) ?? "undefined"
}

export function sonIguales(a: unknown, b: unknown): boolean {
  return estable(a) === estable(b)
}

function esObjeto(valor: unknown): valor is Record<string, unknown> {
  return valor !== null && typeof valor === "object" && !Array.isArray(valor)
}

/**
 * Compara el paquete que envia el modelo con el releido desde fixtures (H2).
 * Solo se comparan las partes y campos que el modelo envio; devuelve la lista de diferencias.
 */
export function diferenciasPaquete(recibido: unknown, referencia: Paquete): string[] {
  if (recibido === undefined) return []
  if (!esObjeto(recibido)) return ["paquete (no es un objeto)"]
  const dif: string[] = []

  const sol = recibido["solicitud"]
  if (sol !== undefined) {
    if (!esObjeto(sol)) dif.push("solicitud")
    else {
      const ref = referencia.solicitud as Record<string, unknown>
      for (const [campo, valor] of Object.entries(sol)) {
        if (!sonIguales(valor, ref[campo])) dif.push(`solicitud.${campo}`)
      }
    }
  }

  const cot = recibido["cotizacion"]
  if (cot === null && referencia.cotizacion !== null) dif.push("cotizacion")
  else if (esObjeto(cot)) {
    if (referencia.cotizacion === null) dif.push("cotizacion")
    else if ("total" in cot && !sonIguales(cot["total"], referencia.cotizacion.total)) dif.push("cotizacion.total")
  }

  const apr = recibido["aprobacion"]
  if (apr === null && referencia.aprobacion !== null) dif.push("aprobacion")
  else if (esObjeto(apr)) {
    if (referencia.aprobacion === null) dif.push("aprobacion")
    else {
      for (const campo of ["de", "fecha", "aprobado"] as const) {
        if (campo in apr && !sonIguales(apr[campo], referencia.aprobacion[campo])) dif.push(`aprobacion.${campo}`)
      }
    }
  }

  const fac = recibido["factura"]
  if (fac === null && referencia.factura !== null) dif.push("factura")
  else if (esObjeto(fac)) {
    if (referencia.factura === null) dif.push("factura")
    else {
      for (const campo of ["numero", "fecha", "total"] as const) {
        if (campo in fac && !sonIguales(fac[campo], referencia.factura[campo])) dif.push(`factura.${campo}`)
      }
    }
  }
  return dif
}
