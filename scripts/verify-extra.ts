/**
 * Verifica las reglas que los 6 fixtures entregados no ejercitan, recorriendo fixtures-extra/
 * y comparando con fixtures-extra/esperados.json. Tambien comprueba las salvaguardas de las
 * herramientas (rutas, integridad del payload, confirmacion del servidor).
 * Limpia out/ al inicio. Termina con codigo distinto de cero si algun caso no coincide.
 *
 *   npm run verify:extra
 */
import { readFile, rm } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import type { z } from "zod"
import * as oc from "../src/tools/oc"
import type { Herramienta, Resultado, ToolContext } from "../src/tools/lib/contrato"

const directory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const ctxExtra: ToolContext = { directory, sessionId: "verify", casosDir: "fixtures-extra/solicitudes" }
const ctxBase: ToolContext = { directory, sessionId: "verify" }

type Json = Record<string, unknown>
interface Validacion {
  apta: boolean
  bloqueos: Array<{ codigo: string }>
  confirmaciones: Array<{ codigo: string }>
  derivados: Json
}
interface Esperado {
  descripcion: string
  leer?: { error: string }
  faltantes?: string[]
  validar?: { apta?: boolean; bloqueos?: string[]; confirmaciones?: string[]; derivados?: string[]; error?: string }
  payload?: "ok" | { error: string }
  crear?: "bloqueada" | "pendiente" | "creada"
}

let total = 0
let fallos = 0

function verificar(condicion: boolean, mensaje: string): void {
  total += 1
  if (!condicion) {
    fallos += 1
    console.log(`  FALLA: ${mensaje}`)
  }
}

async function llamar<A extends z.ZodRawShape, T = Json>(
  herramienta: Herramienta<A>,
  args: z.infer<z.ZodObject<A>>,
  ctx: ToolContext,
): Promise<Resultado<T>> {
  return JSON.parse(await herramienta.execute(args, ctx)) as Resultado<T>
}

function mismosElementos(real: string[], esperado: string[]): boolean {
  return JSON.stringify([...real].sort()) === JSON.stringify([...esperado].sort())
}

function errorContiene(r: Resultado<unknown>, texto: string): boolean {
  return !r.ok && r.error.toLowerCase().includes(texto.toLowerCase())
}

async function verificarCaso(caso: string, esperado: Esperado): Promise<void> {
  console.log(`- ${caso}: ${esperado.descripcion}`)

  const leido = await llamar<typeof oc.leer_paquete.args, { faltantes: string[] }>(oc.leer_paquete, { caso }, ctxExtra)
  if (esperado.leer) {
    verificar(errorContiene(leido, esperado.leer.error), `leer_paquete debia fallar con "${esperado.leer.error}" y dio ${JSON.stringify(leido)}`)
    return
  }
  if (!leido.ok) {
    verificar(false, `leer_paquete fallo: ${leido.error}`)
    return
  }
  if (esperado.faltantes) {
    verificar(mismosElementos(leido.data.faltantes, esperado.faltantes), `faltantes ${JSON.stringify(leido.data.faltantes)}`)
  }

  const validacion = await llamar<typeof oc.validar.args, Validacion>(oc.validar, { caso }, ctxExtra)
  const ev = esperado.validar
  if (ev?.error) {
    verificar(errorContiene(validacion, ev.error), `validar debia fallar con "${ev.error}" y dio ${JSON.stringify(validacion)}`)
    return
  }
  if (!validacion.ok) {
    verificar(false, `validar fallo: ${validacion.error}`)
    return
  }
  if (ev) {
    const v = validacion.data
    if (ev.apta !== undefined) verificar(v.apta === ev.apta, `apta=${v.apta}, se esperaba ${ev.apta}`)
    if (ev.bloqueos) {
      verificar(mismosElementos(v.bloqueos.map((b) => b.codigo), ev.bloqueos), `bloqueos ${JSON.stringify(v.bloqueos.map((b) => b.codigo))}`)
    }
    if (ev.confirmaciones) {
      verificar(
        mismosElementos(v.confirmaciones.map((c) => c.codigo), ev.confirmaciones),
        `confirmaciones ${JSON.stringify(v.confirmaciones.map((c) => c.codigo))}`,
      )
    }
    if (ev.derivados) verificar(mismosElementos(Object.keys(v.derivados), ev.derivados), `derivados ${JSON.stringify(Object.keys(v.derivados))}`)
  }

  if (esperado.payload) {
    const payload = await llamar<typeof oc.construir_payload.args>(oc.construir_payload, { caso }, ctxExtra)
    if (esperado.payload === "ok") verificar(payload.ok, `construir_payload fallo: ${payload.ok ? "" : payload.error}`)
    else verificar(errorContiene(payload, esperado.payload.error), `construir_payload debia fallar con "${esperado.payload.error}"`)
  }

  if (esperado.crear === "bloqueada") {
    const r = await llamar<typeof oc.crear.args>(oc.crear, { caso, confirmado: true }, ctxExtra)
    verificar(errorContiene(r, "bloqueos"), `crear debia rechazar por bloqueos y dio ${JSON.stringify(r)}`)
  } else if (esperado.crear === "pendiente") {
    const sinConfirmar = await llamar<typeof oc.crear.args>(oc.crear, { caso }, ctxExtra)
    verificar(errorContiene(sinConfirmar, "Falta confirmación"), `crear sin confirmar debia quedar pendiente y dio ${JSON.stringify(sinConfirmar)}`)
    const confirmada = await llamar<typeof oc.crear.args, { numero_oc: string; idempotente: boolean }>(oc.crear, { caso, confirmado: true }, ctxExtra)
    verificar(confirmada.ok && !confirmada.data.idempotente, `crear confirmado debia crear la OC y dio ${JSON.stringify(confirmada)}`)
  } else if (esperado.crear === "creada") {
    const r = await llamar<typeof oc.crear.args, { numero_oc: string; idempotente: boolean }>(oc.crear, { caso }, ctxExtra)
    verificar(r.ok && !r.data.idempotente, `crear debia crear la OC y dio ${JSON.stringify(r)}`)
  }
}

async function verificarSalvaguardas(): Promise<void> {
  console.log("- salvaguardas de las herramientas")

  const traversal = await llamar<typeof oc.leer_paquete.args>(oc.leer_paquete, { caso: "../fixtures" }, ctxBase)
  verificar(errorContiene(traversal, "inválido"), "un caso con '..' debe rechazarse")
  const absoluto = await llamar<typeof oc.leer_paquete.args>(oc.leer_paquete, { caso: "C:\\Windows" }, ctxBase)
  verificar(errorContiene(absoluto, "inválido"), "un caso con ruta absoluta debe rechazarse")
  const inexistente = await llamar<typeof oc.leer_paquete.args>(oc.leer_paquete, { caso: "sol-999" }, ctxBase)
  verificar(errorContiene(inexistente, "No existe"), "un caso inexistente debe devolver un error legible")
  verificar(!JSON.stringify(inexistente).includes(directory), "el error no debe incluir rutas absolutas")

  const paqueteAlterado = await llamar<typeof oc.validar.args>(
    oc.validar,
    { caso: "sol-004", paquete: { solicitud: { valor_total: 26500000 } } },
    ctxBase,
  )
  verificar(errorContiene(paqueteAlterado, "no coincide"), "un paquete alterado por el modelo debe rechazarse")

  const construido = await llamar<typeof oc.construir_payload.args, { payload: Json }>(oc.construir_payload, { caso: "sol-004" }, ctxBase)
  verificar(construido.ok, "construir_payload de sol-004 debe funcionar")
  if (construido.ok) {
    const adulterado = JSON.parse(JSON.stringify(construido.data.payload)) as { posiciones: Array<{ precio_unitario: number }> }
    const posicion = adulterado.posiciones[0]
    if (posicion) posicion.precio_unitario = 265000
    const rechazado = await llamar<typeof oc.crear.args>(oc.crear, { caso: "sol-004", payload: adulterado, confirmado: true }, ctxBase)
    verificar(errorContiene(rechazado, "no coincide"), "un payload alterado debe rechazarse")

    const sinConfirmacionReal = await llamar<typeof oc.crear.args>(
      oc.crear,
      { caso: "sol-004", payload: construido.data.payload, confirmado: true },
      { ...ctxBase, verificarConfirmacion: () => false },
    )
    verificar(errorContiene(sinConfirmacionReal, "confirmación del usuario"), "confirmado=true sin confirmacion de la sesion debe rechazarse")

    const conConfirmacion = await llamar<typeof oc.crear.args, { numero_oc: string }>(
      oc.crear,
      { caso: "sol-004", payload: construido.data.payload, confirmado: true },
      { ...ctxBase, verificarConfirmacion: (c) => c === "sol-004" },
    )
    verificar(conConfirmacion.ok, `con confirmacion de la sesion debe crearse: ${conConfirmacion.ok ? "" : conConfirmacion.error}`)
  }
}

async function main(): Promise<void> {
  await rm(path.join(directory, "out"), { recursive: true, force: true })
  const crudo = await readFile(path.join(directory, "fixtures-extra", "esperados.json"), "utf8")
  const esperados = JSON.parse(crudo) as Record<string, Esperado>

  console.log("Verificacion de fixtures-extra/ (reglas no cubiertas por los 6 casos entregados)")
  for (const [caso, esperado] of Object.entries(esperados)) {
    try {
      await verificarCaso(caso, esperado)
    } catch (error) {
      verificar(false, `excepcion inesperada: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  await verificarSalvaguardas()

  console.log()
  console.log(`Comprobaciones: ${total}   Fallas: ${fallos}`)
  process.exitCode = fallos === 0 ? 0 : 1
}

await main()
