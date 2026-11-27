/**
 * Herramientas del agente "Ordenes de Compra SAP". Cada export se expone al modelo como
 * oc_<export> (oc_leer_paquete, oc_validar, ...). Este archivo solo exporta herramientas:
 * la logica vive en ./lib y no debe exportarse desde aqui.
 */
import { z } from "zod"
import { definirHerramienta, fallo, ok } from "./lib/contrato"
import { crearOrdenCompra } from "./lib/crear"
import { generarEvidenciaTxt } from "./lib/evidencia"
import { construirOrden, escribirTrazabilidad, prepararCaso } from "./lib/payload"
import { diferenciasPaquete, resumenValidacion, sonIguales } from "./lib/validar"
import { leerPaquete } from "./lib/paquete"

const caso = z.string().describe("Nombre de la carpeta del caso en fixtures/reto-03/solicitudes/, por ejemplo sol-001")

const paqueteOpcional = z
  .record(z.string(), z.unknown())
  .optional()
  .describe(
    "Opcional. Paquete devuelto por oc_leer_paquete. Si se envia, debe coincidir con el caso; el sistema siempre relee el caso.",
  )

export const leer_paquete = definirHerramienta({
  nombre: "oc_leer_paquete",
  description:
    "Lee y normaliza el paquete de una compra (correo, solicitud, cotización, aprobación y factura) de un caso; un adjunto ausente se reporta como null.",
  args: { caso },
  async run({ caso }, ctx) {
    const { paquete, faltantes } = await leerPaquete(ctx, caso)
    return ok({ ...paquete, faltantes })
  },
})

export const validar = definirHerramienta({
  nombre: "oc_validar",
  description:
    "Valida un caso contra los maestros y las reglas RC1 a RC10 y devuelve apta, bloqueos, confirmaciones, derivados y retroactiva.",
  args: { caso, paquete: paqueteOpcional },
  async run({ caso, paquete }, ctx) {
    const { paquete: referencia, evaluacion } = await prepararCaso(ctx, caso)
    const diferencias = diferenciasPaquete(paquete, referencia)
    if (diferencias.length > 0) {
      return fallo(
        `El paquete recibido no coincide con el caso ${caso} (${diferencias.join(", ")}). No se valida. Use el paquete devuelto por oc_leer_paquete.`,
      )
    }
    return ok(resumenValidacion(evaluacion))
  },
})

export const construir_payload = definirHerramienta({
  nombre: "oc_construir_payload",
  description:
    "Construye la orden de compra tal como quedaria en SAP, valida su esquema y guarda la trazabilidad de cada valor; solo funciona si el caso es apto.",
  args: {
    caso,
    paquete: paqueteOpcional,
    derivados: z
      .record(z.string(), z.unknown())
      .optional()
      .describe("Opcional. Derivados devueltos por oc_validar. Si se envian, deben coincidir con los recalculados."),
  },
  async run({ caso, paquete, derivados }, ctx) {
    const preparado = await prepararCaso(ctx, caso)
    const diferencias = diferenciasPaquete(paquete, preparado.paquete)
    if (diferencias.length > 0) {
      return fallo(`El paquete recibido no coincide con el caso ${caso} (${diferencias.join(", ")}).`)
    }
    if (derivados !== undefined) {
      const calculados = preparado.evaluacion.derivados as Record<string, unknown>
      const distintos = Object.entries(derivados).filter(([k, v]) => !sonIguales(v, calculados[k]))
      if (distintos.length > 0) {
        return fallo(
          `Los derivados recibidos no coinciden con los recalculados (${distintos.map(([k]) => k).join(", ")}).`,
        )
      }
    }
    const construida = await construirOrden(ctx, caso, preparado)
    const trazabilidad = await escribirTrazabilidad(ctx, caso, construida.trazabilidad)
    return ok({ payload: construida.payload, trazabilidad })
  },
})

export const generar_evidencia = definirHerramienta({
  nombre: "oc_generar_evidencia",
  description:
    "Genera la evidencia de aprobación del caso (out/<caso>/aprobacion.txt con encabezados, cuerpo y sha256) y devuelve su ruta y hash.",
  args: { caso },
  async run({ caso }, ctx) {
    return generarEvidenciaTxt(ctx, caso)
  },
})

export const crear = definirHerramienta({
  nombre: "oc_crear",
  description:
    "Crea la OC en el SAP simulado si el caso es apto y, cuando hay confirmaciones, el usuario ya las confirmó; es idempotente por solicitud.",
  args: {
    caso,
    payload: z
      .record(z.string(), z.unknown())
      .optional()
      .describe("Opcional. Payload devuelto por oc_construir_payload. Si se envia, debe coincidir con el recalculado."),
    confirmado: z
      .boolean()
      .optional()
      .describe("true solo si el usuario confirmó explícitamente las confirmaciones pendientes en su último mensaje."),
  },
  async run({ caso, payload, confirmado }, ctx) {
    return crearOrdenCompra(ctx, caso, payload, confirmado === true)
  },
})
