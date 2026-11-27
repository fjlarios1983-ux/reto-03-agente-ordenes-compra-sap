/**
 * Verificacion sin modelo: procesa los casos de fixtures/reto-03/solicitudes/ llamando
 * directamente a las herramientas. No necesita clave de ningun proveedor.
 *
 *   npm run demo
 */
import { readdir, rm } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import type { z } from "zod"
import * as oc from "./src/tools/oc"
import type { Herramienta, Resultado, ToolContext } from "./src/tools/lib/contrato"

const directory = path.dirname(fileURLToPath(import.meta.url))
const ctx: ToolContext = { directory, sessionId: "demo" }

interface Hallazgo {
  codigo: string
  detalle: string
  accion_sugerida: string
}
interface Validacion {
  apta: boolean
  bloqueos: Hallazgo[]
  confirmaciones: Hallazgo[]
  derivados: Record<string, string>
  retroactiva: boolean
}
interface Creada {
  numero_oc: string
  idempotente: boolean
}

async function llamar<A extends z.ZodRawShape, T>(
  herramienta: Herramienta<A>,
  args: z.infer<z.ZodObject<A>>,
): Promise<Resultado<T>> {
  return JSON.parse(await herramienta.execute(args, ctx)) as Resultado<T>
}

function linea(texto = ""): void {
  console.log(texto)
}

function mostrarHallazgos(titulo: string, hallazgos: Hallazgo[]): void {
  if (hallazgos.length === 0) {
    linea(`  ${titulo}: ninguno`)
    return
  }
  linea(`  ${titulo}:`)
  for (const h of hallazgos) {
    linea(`    - ${h.codigo}: ${h.detalle}`)
    linea(`      Acción sugerida: ${h.accion_sugerida}`)
  }
}

function mostrarCreacion(etiqueta: string, r: Resultado<Creada>): void {
  if (r.ok) {
    const marca = r.data.idempotente ? " (idempotente: ya existía)" : ""
    linea(`  ${etiqueta}: OC ${r.data.numero_oc}${marca}`)
  } else {
    linea(`  ${etiqueta}: NO se crea. Motivo: ${r.error}`)
  }
}

async function procesar(caso: string, vez = 1): Promise<void> {
  linea(`=== ${caso}${vez > 1 ? ` (ejecución ${vez})` : ""} ===`)

  const paquete = await llamar<typeof oc.leer_paquete.args, { faltantes: string[] }>(oc.leer_paquete, { caso })
  if (!paquete.ok) {
    linea(`  Error al leer el paquete: ${paquete.error}`)
    return
  }
  if (paquete.data.faltantes.length > 0) linea(`  Adjuntos ausentes: ${paquete.data.faltantes.join(", ")}`)

  const validacion = await llamar<typeof oc.validar.args, Validacion>(oc.validar, { caso })
  if (!validacion.ok) {
    linea(`  Error al validar: ${validacion.error}`)
    return
  }
  const v = validacion.data
  linea(`  apta: ${v.apta}   retroactiva: ${v.retroactiva}`)
  mostrarHallazgos("bloqueos", v.bloqueos)
  mostrarHallazgos("confirmaciones", v.confirmaciones)
  const derivados = Object.entries(v.derivados)
  linea(`  derivados: ${derivados.length === 0 ? "ninguno" : derivados.map(([k, x]) => `${k}=${x}`).join(", ")}`)

  if (v.apta) {
    const payload = await llamar<typeof oc.construir_payload.args, { trazabilidad: string }>(oc.construir_payload, { caso })
    linea(payload.ok ? `  payload construido. Trazabilidad: ${payload.data.trazabilidad}` : `  Error en payload: ${payload.error}`)
    const evidencia = await llamar<typeof oc.generar_evidencia.args, { ruta: string; sha256: string }>(oc.generar_evidencia, {
      caso,
    })
    linea(
      evidencia.ok
        ? `  evidencia: ${evidencia.data.ruta} sha256=${evidencia.data.sha256.slice(0, 16)}...`
        : `  Error en evidencia: ${evidencia.error}`,
    )
  }

  const sinConfirmar = await llamar<typeof oc.crear.args, Creada>(oc.crear, { caso })
  mostrarCreacion(v.confirmaciones.length > 0 ? "intento sin confirmar" : "creación", sinConfirmar)

  if (v.apta && v.confirmaciones.length > 0) {
    linea("  >> El usuario confirma explícitamente las confirmaciones pendientes.")
    const confirmada = await llamar<typeof oc.crear.args, Creada>(oc.crear, { caso, confirmado: true })
    mostrarCreacion("creación con confirmado=true", confirmada)
  }
  linea()
}

async function main(): Promise<void> {
  await rm(path.join(directory, "out"), { recursive: true, force: true })
  const raiz = path.join(directory, "fixtures", "reto-03", "solicitudes")
  const casos = (await readdir(raiz, { withFileTypes: true }))
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort()

  linea("Demo sin modelo: herramientas oc_* sobre fixtures/reto-03/solicitudes/")
  linea()
  for (const caso of casos) {
    try {
      await procesar(caso)
    } catch (error) {
      linea(`  Fallo inesperado en ${caso}: ${error instanceof Error ? error.message : String(error)}`)
      linea()
    }
  }

  linea("--- Idempotencia: sol-001 por segunda vez ---")
  await procesar("sol-001", 2)
  linea("Registro de control: out/control.csv  |  SAP simulado: out/sap/ordenes.jsonl")
}

await main()
