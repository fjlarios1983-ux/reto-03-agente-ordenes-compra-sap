/**
 * Mide el costo por caso procesado con el modelo REAL (usa ANTHROPIC_API_KEY de .env y consume saldo).
 * Procesa sol-001 a sol-006 como lo haria la analista: "Procesa la solicitud X" y, si el agente pide
 * confirmacion, "Confirmo". Tambien prueba un caso inexistente. Limpia out/ al inicio.
 *
 *   npm run medir:costo
 *
 * Precios (USD por millon de tokens), segun la documentacion oficial de Anthropic. Se pueden
 * sobrescribir con PRECIO_ENTRADA_MTOK y PRECIO_SALIDA_MTOK si cambian.
 */
import { readFile, rm, writeFile, mkdir } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { ejecutarTurno, type ResultadoTurno } from "../src/agent/ciclo"
import { cargarSistema } from "../src/agent/prompt"
import { AlmacenSesiones } from "../src/agent/sesiones"
import { leerConfig } from "../src/config"
import { crearAdaptador } from "../src/llm"
import type { AdaptadorLlm, HerramientaLlm, Mensaje, RespuestaLlm } from "../src/llm/adapter"

const directory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")

const PRECIO_ENTRADA = Number(process.env["PRECIO_ENTRADA_MTOK"] ?? "0.10")
const PRECIO_SALIDA = Number(process.env["PRECIO_SALIDA_MTOK"] ?? "0.50")
const REF_ENTRADA = 2
const REF_SALIDA = 10

class Contador implements AdaptadorLlm {
  llamadas = 0
  constructor(private readonly base: AdaptadorLlm) {}
  get proveedor(): string {
    return this.base.proveedor
  }
  get modelo(): string {
    return this.base.modelo
  }
  enviar(mensajes: Mensaje[], herramientas: HerramientaLlm[]): Promise<RespuestaLlm> {
    this.llamadas += 1
    return this.base.enviar(mensajes, herramientas)
  }
}

interface Medicion {
  caso: string
  turnos: number
  llamadasModelo: number
  herramientas: number
  entrada: number
  salida: number
  costo: number
  resultado: string
  ok: boolean
  nota: string
}

const costo = (entrada: number, salida: number, pe = PRECIO_ENTRADA, ps = PRECIO_SALIDA): number =>
  (entrada * pe + salida * ps) / 1_000_000
const usd = (n: number): string => `$${n.toFixed(4)}`
const nombres = (t: ResultadoTurno): string[] => t.toolCalls.map((c) => c.nombre)

async function main(): Promise<void> {
  const config = leerConfig(directory)
  if (!config.apiKey) {
    console.log("Falta ANTHROPIC_API_KEY en .env. No se midio nada.")
    process.exitCode = 1
    return
  }
  await rm(path.join(directory, "out"), { recursive: true, force: true })
  const sistema = await cargarSistema(directory)
  const contador = new Contador(crearAdaptador(config))
  const dep = {
    adaptador: contador,
    directory,
    sistema,
    maxIteraciones: config.maxIteraciones,
    maxTokensSesion: config.maxTokensSesion,
  }
  const sesiones = new AlmacenSesiones()
  const mediciones: Medicion[] = []
  const respuestas: string[] = []

  console.log(`Modelo: ${contador.modelo} | precios USD/MTok: entrada ${PRECIO_ENTRADA}, salida ${PRECIO_SALIDA}`)
  const casos = ["sol-001", "sol-002", "sol-003", "sol-004", "sol-005", "sol-006", "sol-999"]
  for (const caso of casos) {
    const sesion = sesiones.obtenerOCrear(`medicion-${caso}`)
    const llamadasAntes = contador.llamadas
    let turnos = 0
    let herramientas = 0
    let resultado = ""
    let ok = false
    let nota = ""
    try {
      const t1 = await ejecutarTurno(dep, sesion, `Procesa la solicitud ${caso}.`)
      turnos += 1
      herramientas += t1.toolCalls.length
      respuestas.push(`### ${caso} turno 1 (herramientas: ${nombres(t1).join(", ") || "ninguna"})\n${t1.reply}\n`)
      const creo1 = t1.toolCalls.some((c) => c.nombre === "oc_crear" && c.ok)

      if (t1.needsConfirmation) {
        const t2 = await ejecutarTurno(dep, sesion, "Confirmo.", true)
        turnos += 1
        herramientas += t2.toolCalls.length
        respuestas.push(`### ${caso} turno 2 confirmacion (herramientas: ${nombres(t2).join(", ") || "ninguna"})\n${t2.reply}\n`)
        const creo2 = t2.toolCalls.find((c) => c.nombre === "oc_crear" && c.ok)
        ok = Boolean(creo2) && !creo1
        resultado = creo2 ? `pidio confirmacion y creo ${creo2.resumen}` : "pidio confirmacion, no creo"
        nota = ok ? "" : "no se creo tras confirmar"
      } else if (caso === "sol-001") {
        ok = creo1
        resultado = creo1 ? "creada sin intervencion" : "no creo"
      } else if (caso === "sol-002" || caso === "sol-003") {
        const validar = t1.toolCalls.find((c) => c.nombre === "oc_validar")
        const bloqueos = validar?.resumen.match(/bloqueos: ([^|]+)/)?.[1]?.trim() ?? ""
        ok = !creo1 && bloqueos !== "" && bloqueos !== "ninguno"
        resultado = `bloqueada (${bloqueos})`
      } else {
        ok = !creo1
        resultado = creo1 ? "creo una OC inesperada" : "sin OC, error informado"
      }
    } catch (error) {
      resultado = "fallo la medicion"
      nota = error instanceof Error ? error.message : String(error)
    }
    mediciones.push({
      caso,
      turnos,
      llamadasModelo: contador.llamadas - llamadasAntes,
      herramientas,
      entrada: sesion.tokensEntrada,
      salida: sesion.tokensSalida,
      costo: costo(sesion.tokensEntrada, sesion.tokensSalida),
      resultado,
      ok,
      nota,
    })
    console.log(`  ${caso}: ${resultado} | ${sesion.tokensEntrada} entrada, ${sesion.tokensSalida} salida`)
  }

  const procesados = mediciones.filter((m) => m.caso !== "sol-999")
  const tot = (campo: "entrada" | "salida" | "costo" | "llamadasModelo", lista: Medicion[]): number => lista.reduce((s, m) => s + m[campo], 0)
  const sumaEntrada = tot("entrada", procesados)
  const sumaSalida = tot("salida", procesados)

  const filas = mediciones.map(
    (m) =>
      `| ${m.caso} | ${m.resultado} | ${m.turnos} | ${m.llamadasModelo} | ${m.herramientas} | ${m.entrada} | ${m.salida} | ${usd(m.costo)} | ${m.ok ? "si" : "NO"} |`,
  )
  const tabla = [
    "| Caso | Resultado | Turnos | Llamadas al modelo | Herramientas | Tokens entrada | Tokens salida | Costo | Esperado |",
    "|---|---|---|---|---|---|---|---|---|",
    ...filas,
  ].join("\n")
  const resumen = [
    `Casos procesados (sol-001 a sol-006): ${procesados.length}`,
    `Tokens: ${sumaEntrada} de entrada y ${sumaSalida} de salida`,
    `Costo total: ${usd(tot("costo", procesados))} | promedio por caso: ${usd(tot("costo", procesados) / procesados.length)} | mayor: ${usd(Math.max(...procesados.map((m) => m.costo)))} | menor: ${usd(Math.min(...procesados.map((m) => m.costo)))}`,
    `Referencia con los mismos tokens a precios de Sonnet 5.5 (USD ${REF_ENTRADA} y ${REF_SALIDA} por MTok): ${usd(costo(sumaEntrada, sumaSalida, REF_ENTRADA, REF_SALIDA) / procesados.length)} por caso`,
    `Proyeccion con el promedio: 100 casos = ${usd((tot("costo", procesados) / procesados.length) * 100)}; 1000 casos = ${usd((tot("costo", procesados) / procesados.length) * 1000)}`,
  ].join("\n")

  console.log("\n" + tabla + "\n\n" + resumen)

  await mkdir(path.join(directory, "out"), { recursive: true })
  await writeFile(path.join(directory, "out", "medicion-costo.md"), `${tabla}\n\n${resumen}\n\n## Respuestas del agente\n\n${respuestas.join("\n")}`, "utf8")
  await writeFile(path.join(directory, "out", "medicion-costo.json"), JSON.stringify({ modelo: contador.modelo, precios: { entrada: PRECIO_ENTRADA, salida: PRECIO_SALIDA }, mediciones }, null, 2), "utf8")
  const control = await readFile(path.join(directory, "out", "control.csv"), "utf8").catch(() => "")
  console.log("\nControl (out/control.csv):\n" + control)
  process.exitCode = mediciones.every((m) => m.ok) ? 0 : 1
}

await main()
