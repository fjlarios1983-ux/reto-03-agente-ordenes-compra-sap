/**
 * Verifica el ciclo del agente, las sesiones, la confirmacion humana y la API HTTP sin clave
 * ni red: usa un modelo simulado que sigue un guion. Limpia out/ al inicio.
 *
 *   npm run verify:agente
 */
import { readFile, rm } from "node:fs/promises"
import type { AddressInfo } from "node:net"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { ejecutarTurno, type DependenciasCiclo } from "../src/agent/ciclo"
import { cargarSistema } from "../src/agent/prompt"
import { AlmacenSesiones } from "../src/agent/sesiones"
import { crearApp } from "../src/app"
import type { Config } from "../src/config"
import { ErrorLlm, type AdaptadorLlm, type LlamadaHerramienta, type RespuestaLlm } from "../src/llm/adapter"

const directory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")

let total = 0
let fallos = 0
function verificar(condicion: boolean, mensaje: string): void {
  total += 1
  if (!condicion) {
    fallos += 1
    console.log(`  FALLA: ${mensaje}`)
  }
}

/** Modelo simulado: devuelve respuestas de un guion, en orden. Un Error del guion se lanza. */
class LlmGuionado implements AdaptadorLlm {
  readonly proveedor = "simulado"
  readonly modelo = "guion"
  llamadasRecibidas = 0

  constructor(private readonly guion: Array<RespuestaLlm | Error>) {}

  async enviar(): Promise<RespuestaLlm> {
    this.llamadasRecibidas += 1
    const siguiente = this.guion.shift()
    if (!siguiente) throw new ErrorLlm("respuesta", "El guion del modelo simulado se agoto.")
    if (siguiente instanceof Error) throw siguiente
    return siguiente
  }
}

let contadorId = 0
function llamar(nombre: string, argumentos: Record<string, unknown>): LlamadaHerramienta {
  contadorId += 1
  return { id: `toolu_${contadorId}`, nombre, argumentos }
}
function conHerramientas(...llamadas: LlamadaHerramienta[]): RespuestaLlm {
  return { texto: "", llamadas, motivoFin: "herramientas", uso: { entrada: 100, salida: 20 } }
}
function texto(contenido: string, uso = { entrada: 100, salida: 20 }): RespuestaLlm {
  return { texto: contenido, llamadas: [], motivoFin: "fin", uso }
}

function dependencias(adaptador: AdaptadorLlm, sistema: string, extra: Partial<DependenciasCiclo> = {}): DependenciasCiclo {
  return { adaptador, directory, sistema, maxIteraciones: 25, maxTokensSesion: 1_000_000, ...extra }
}

function configuracion(extra: Partial<Config> = {}): Config {
  return {
    directory,
    provider: "simulado",
    model: "guion",
    apiKey: undefined,
    timeoutMs: 1000,
    maxIteraciones: 25,
    maxTokensSesion: 1_000_000,
    maxTokensSalida: 1000,
    effort: undefined,
    anthropicVersion: "x",
    port: 0,
    maxCaracteresMensaje: 200,
    maxPeticionesPorMinuto: 1000,
    ...extra,
  }
}

async function leerControl(): Promise<string[]> {
  const contenido = await readFile(path.join(directory, "out", "control.csv"), "utf8")
  return contenido.trim().split("\n")
}

async function escenarioConfirmacion(sistema: string): Promise<void> {
  console.log("- confirmacion humana: el modelo no puede crear sin que el usuario confirme (CA3)")
  const caso = "sol-004"
  const llm = new LlmGuionado([
    conHerramientas(llamar("oc_leer_paquete", { caso })),
    conHerramientas(llamar("oc_validar", { caso })),
    conHerramientas(llamar("oc_construir_payload", { caso }), llamar("oc_generar_evidencia", { caso })),
    conHerramientas(llamar("oc_crear", { caso, confirmado: true })),
    texto("Hay una confirmacion pendiente (RC5). ¿Confirma que cree la OC con el valor de la solicitud?"),
    conHerramientas(llamar("oc_crear", { caso, confirmado: true })),
    texto("OC creada."),
  ])
  const dep = dependencias(llm, sistema)
  const sesion = new AlmacenSesiones().obtenerOCrear("sesion-confirmacion")

  const t1 = await ejecutarTurno(dep, sesion, `Procesa la solicitud "${caso}" y no la crees hasta que yo lo confirme.`)
  verificar(t1.needsConfirmation, "el turno 1 debe terminar con needsConfirmation=true")
  verificar(t1.toolCalls.length === 5, `el turno 1 debia ejecutar 5 herramientas y ejecuto ${t1.toolCalls.length}`)
  const intento = t1.toolCalls.find((t) => t.nombre === "oc_crear")
  verificar(intento !== undefined && !intento.ok, "oc_crear con confirmado=true sin confirmacion del usuario debe rechazarse")
  verificar(sesion.confirmaciones.get(caso) === "pendiente", "el caso debe quedar con confirmacion pendiente")

  const t2 = await ejecutarTurno(dep, sesion, "Confirmo")
  const creada = t2.toolCalls.find((t) => t.nombre === "oc_crear")
  verificar(creada !== undefined && creada.ok, `tras confirmar, oc_crear debe funcionar: ${creada?.resumen ?? "sin llamada"}`)
  verificar(!t2.needsConfirmation, "tras crear no debe quedar confirmacion pendiente")
  verificar(sesion.confirmaciones.size === 0, "el estado de confirmacion se limpia al crear")

  const filas = await leerControl()
  verificar(filas.some((f) => f.includes("pendiente_confirmacion")), "control.csv debe registrar el intento pendiente")
  verificar(filas.some((f) => f.includes(",creada,")), "control.csv debe registrar la OC creada")
  verificar(sesion.historial.length === 4, `el historial visible debe tener 4 entradas y tiene ${sesion.historial.length}`)
}

async function escenarioConfirmacionVencida(sistema: string): Promise<void> {
  console.log("- confirmacion vencida: un mensaje que no confirma invalida la confirmacion")
  const caso = "sol-006"
  const llm = new LlmGuionado([
    conHerramientas(llamar("oc_validar", { caso })),
    texto("Hay una confirmacion pendiente (RC6). ¿Confirma?"),
    texto("Entendido, no creo la OC."),
    conHerramientas(llamar("oc_crear", { caso, confirmado: true })),
    texto("No pude crearla."),
  ])
  const dep = dependencias(llm, sistema)
  const sesion = new AlmacenSesiones().obtenerOCrear("sesion-vencida")
  await ejecutarTurno(dep, sesion, `Valida ${caso}`)
  await ejecutarTurno(dep, sesion, "¿Que significa RC6?")
  const t3 = await ejecutarTurno(dep, sesion, "Procesa de nuevo")
  const intento = t3.toolCalls.find((t) => t.nombre === "oc_crear")
  verificar(intento !== undefined && !intento.ok, "sin un 'confirmo' inmediato, oc_crear debe rechazarse")
}

async function escenarioBloqueo(sistema: string): Promise<void> {
  console.log("- bloqueo: el agente informa y no crea")
  const caso = "sol-002"
  const llm = new LlmGuionado([
    conHerramientas(llamar("oc_leer_paquete", { caso })),
    conHerramientas(llamar("oc_validar", { caso })),
    texto("El proveedor no existe en el maestro (RC1). Pida el alta o confirme el NIT."),
  ])
  const sesion = new AlmacenSesiones().obtenerOCrear("sesion-bloqueo")
  const t = await ejecutarTurno(dependencias(llm, sistema), sesion, `Procesa ${caso}`)
  verificar(!t.needsConfirmation, "un bloqueo no genera confirmacion pendiente")
  verificar(!t.toolCalls.some((c) => c.nombre === "oc_crear"), "no debe intentarse crear")
  const validar = t.toolCalls.find((c) => c.nombre === "oc_validar")
  verificar(validar?.resumen.includes("RC1") === true, `el resumen de validar debe incluir RC1: ${validar?.resumen}`)
}

async function escenarioErrores(sistema: string): Promise<void> {
  console.log("- errores: herramienta invalida, proveedor LLM caido, tope de iteraciones y de tokens")

  const llmArgs = new LlmGuionado([
    conHerramientas(llamar("oc_leer_paquete", {}), llamar("oc_inexistente", {}), llamar("oc_leer_paquete", { caso: "sol-999" })),
    texto("No encontre el caso. Pida al solicitante el paquete correcto."),
  ])
  const s1 = new AlmacenSesiones().obtenerOCrear("sesion-args")
  const t1 = await ejecutarTurno(dependencias(llmArgs, sistema), s1, "Procesa sol-999")
  verificar(t1.toolCalls.length === 3 && t1.toolCalls.every((c) => !c.ok), "argumentos invalidos, herramienta inexistente y caso inexistente deben dar error")
  verificar(t1.toolCalls[0]?.resumen.includes("Argumentos inválidos") === true, "el error de argumentos debe ser legible")
  verificar(t1.reply.includes("No encontre"), "el agente debe poder explicar el error")

  const llmCaido = new LlmGuionado([new ErrorLlm("timeout", "El proveedor LLM no respondió en 60 segundos. Intente de nuevo."), texto("Listo.")])
  const s2 = new AlmacenSesiones().obtenerOCrear("sesion-caido")
  const t2 = await ejecutarTurno(dependencias(llmCaido, sistema), s2, "Hola")
  verificar(t2.reply.includes("no respondió"), "el error del proveedor debe mostrarse en lenguaje claro")
  verificar(s2.historial[s2.historial.length - 1]?.error === true, "la entrada de error debe marcarse")
  const t2b = await ejecutarTurno(dependencias(llmCaido, sistema), s2, "Hola otra vez")
  verificar(t2b.reply === "Listo.", "la sesion debe seguir viva tras un error del proveedor")

  const infinito = new LlmGuionado(Array.from({ length: 10 }, () => conHerramientas(llamar("oc_leer_paquete", { caso: "sol-001" }))))
  const s3 = new AlmacenSesiones().obtenerOCrear("sesion-tope")
  const t3 = await ejecutarTurno(dependencias(infinito, sistema, { maxIteraciones: 3 }), s3, "Procesa sol-001")
  verificar(t3.reply.includes("tope de 3 iteraciones"), `al llegar al tope debe avisarlo: ${t3.reply}`)
  verificar(infinito.llamadasRecibidas === 3, `debia llamar al modelo 3 veces y lo llamo ${infinito.llamadasRecibidas}`)

  const caro = new LlmGuionado([texto("Primera respuesta.", { entrada: 900, salida: 200 }), texto("No deberia llegar.")])
  const s4 = new AlmacenSesiones().obtenerOCrear("sesion-tokens")
  const dep4 = dependencias(caro, sistema, { maxTokensSesion: 1000 })
  await ejecutarTurno(dep4, s4, "Uno")
  const t4 = await ejecutarTurno(dep4, s4, "Dos")
  verificar(t4.reply.includes("tope de tokens"), "al superar el tope de tokens debe avisar")
  verificar(caro.llamadasRecibidas === 1, "al superar el tope no debe llamar al modelo")
}

async function escenarioHttp(sistema: string): Promise<void> {
  console.log("- API HTTP: chat, sesiones, health, validaciones, limite de tasa y archivos estaticos")
  const llm = new LlmGuionado([texto("Hola, soy el agente.")])
  const servidor = crearApp({ config: configuracion(), ciclo: dependencias(llm, sistema), sesiones: new AlmacenSesiones() })
  await new Promise<void>((resolver) => servidor.listen(0, "127.0.0.1", resolver))
  const base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`
  const post = (cuerpo: unknown, crudo = false) =>
    fetch(`${base}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: crudo ? String(cuerpo) : JSON.stringify(cuerpo) })

  try {
    const salud = await (await fetch(`${base}/api/health`)).json()
    verificar(salud.ok === true && salud.provider === "simulado" && !JSON.stringify(salud).includes("apiKey"), "health debe informar proveedor y modelo sin claves")

    const chat = await post({ sessionId: "http-1", message: "Hola" })
    const datos = await chat.json()
    verificar(chat.status === 200 && datos.reply === "Hola, soy el agente." && Array.isArray(datos.toolCalls) && datos.needsConfirmation === false, "POST /api/chat debe responder reply, toolCalls y needsConfirmation")

    const sesion = await fetch(`${base}/api/sessions/http-1`)
    const hist = await sesion.json()
    verificar(sesion.status === 200 && hist.historial.length === 2, "GET /api/sessions/:id debe devolver el historial")
    verificar((await fetch(`${base}/api/sessions/no-existe`)).status === 404, "una sesion inexistente da 404")

    verificar((await post({ sessionId: "http-1", message: "x".repeat(300) })).status === 400, "un mensaje demasiado largo da 400")
    verificar((await post({ sessionId: "../mal", message: "hola" })).status === 400, "un sessionId invalido da 400")
    verificar((await post({ sessionId: "http-1", message: "   " })).status === 400, "un mensaje vacio da 400")
    verificar((await post("{no es json", true)).status === 400, "un cuerpo que no es JSON da 400")
    verificar((await fetch(`${base}/api/chat`)).status === 405, "GET en /api/chat da 405")
    verificar((await fetch(`${base}/api/inexistente`)).status === 404, "una ruta de API desconocida da 404")

    const indice = await fetch(`${base}/`)
    const html = await indice.text()
    verificar(indice.status === 200 && html.includes("Órdenes de Compra SAP"), "GET / debe servir el front")
    verificar((await fetch(`${base}/app.js`)).status === 200, "app.js debe servirse")
    verificar((await fetch(`${base}/..%2fpackage.json`)).status === 404, "no se debe salir de web/")
    verificar((await fetch(`${base}/%2e%2e/package.json`)).status === 404, "no se debe salir de web/ con %2e%2e")
  } finally {
    await new Promise<void>((resolver) => servidor.close(() => resolver()))
  }

  const limitado = crearApp({
    config: configuracion({ maxPeticionesPorMinuto: 2 }),
    ciclo: dependencias(new LlmGuionado([texto("a"), texto("b"), texto("c")]), sistema),
    sesiones: new AlmacenSesiones(),
  })
  await new Promise<void>((resolver) => limitado.listen(0, "127.0.0.1", resolver))
  const base2 = `http://127.0.0.1:${(limitado.address() as AddressInfo).port}`
  try {
    const estados: number[] = []
    for (let i = 0; i < 3; i += 1) {
      const r = await fetch(`${base2}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sessionId: "tasa", message: "hola" }) })
      estados.push(r.status)
    }
    verificar(JSON.stringify(estados) === "[200,200,429]", `el limite de tasa debe dar 200,200,429 y dio ${JSON.stringify(estados)}`)
  } finally {
    await new Promise<void>((resolver) => limitado.close(() => resolver()))
  }
}

async function main(): Promise<void> {
  await rm(path.join(directory, "out"), { recursive: true, force: true })
  const sistema = await cargarSistema(directory)
  verificar(sistema.includes("Regla principal") && sistema.includes("RC1"), "el system prompt debe incluir el prompt y el conocimiento")

  console.log("Verificacion del agente con un modelo simulado (sin clave ni red)")
  await escenarioConfirmacion(sistema)
  await escenarioConfirmacionVencida(sistema)
  await escenarioBloqueo(sistema)
  await escenarioErrores(sistema)
  await escenarioHttp(sistema)

  console.log()
  console.log(`Comprobaciones: ${total}   Fallas: ${fallos}`)
  process.exitCode = fallos === 0 ? 0 : 1
}

await main()
