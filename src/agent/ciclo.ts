import { appendFile, mkdir } from "node:fs/promises"
import path from "node:path"
import type { AdaptadorLlm, Mensaje, ResultadoHerramienta, RespuestaLlm } from "../llm/adapter"
import { ErrorLlm } from "../llm/adapter"
import type { ToolContext } from "../tools/lib/contrato"
import { ejecutarHerramienta, listarHerramientas } from "../tools/registry"
import { enSerie } from "../util/serie"
import { analizarResultado, resumir } from "./resumen"
import { esConfirmacion, type LlamadaRegistrada, type Sesion } from "./sesiones"

export interface DependenciasCiclo {
  adaptador: AdaptadorLlm
  /** Raiz del proyecto (ctx.directory de las herramientas). */
  directory: string
  /** System prompt ya armado (prompt + conocimiento). */
  sistema: string
  maxIteraciones: number
  maxTokensSesion: number
}

export interface ResultadoTurno {
  reply: string
  toolCalls: LlamadaRegistrada[]
  needsConfirmation: boolean
}

const MENSAJE_CONFIRMACION_BOTON = "Confirmo."

function ahora(): string {
  return new Date().toISOString()
}

/** Registra el uso de tokens de cada llamada al modelo para estimar el costo por caso. */
async function registrarUso(dep: DependenciasCiclo, sesion: Sesion, r: RespuestaLlm): Promise<void> {
  try {
    const archivo = path.join(dep.directory, "out", "usage.jsonl")
    await mkdir(path.dirname(archivo), { recursive: true })
    const linea = {
      ts: ahora(),
      sessionId: sesion.id,
      proveedor: dep.adaptador.proveedor,
      modelo: dep.adaptador.modelo,
      entrada: r.uso.entrada,
      salida: r.uso.salida,
    }
    await appendFile(archivo, JSON.stringify(linea) + "\n", "utf8")
  } catch {
    // El registro de uso es auxiliar.
  }
}

/** Mantiene el estado de Confirmacion_Pendiente segun lo que devuelven las herramientas (CA3). */
function actualizarConfirmaciones(sesion: Sesion, nombre: string, argumentos: Record<string, unknown>, contenido: string): void {
  const caso = argumentos["caso"]
  if (typeof caso !== "string") return
  const resultado = analizarResultado(contenido)

  if (nombre === "oc_validar" && resultado.ok) {
    const d = resultado.data as { apta?: unknown; confirmaciones?: unknown } | undefined
    const conConfirmaciones = Array.isArray(d?.confirmaciones) && d.confirmaciones.length > 0
    if (d?.apta === true && conConfirmaciones && sesion.confirmaciones.get(caso) !== "confirmada") {
      sesion.confirmaciones.set(caso, "pendiente")
    }
    return
  }
  if (nombre === "oc_crear") {
    if (resultado.ok) sesion.confirmaciones.delete(caso)
    else if (/Falta confirmaci[oó]n|confirmaci[oó]n del usuario/.test(resultado.error ?? "")) {
      if (sesion.confirmaciones.get(caso) !== "confirmada") sesion.confirmaciones.set(caso, "pendiente")
    }
  }
}

/** Aplica la regla CA3: solo el mensaje inmediatamente posterior a la pregunta puede confirmar. */
function aplicarConfirmacionDelUsuario(sesion: Sesion, confirma: boolean): void {
  for (const [caso, estado] of sesion.confirmaciones) {
    if (confirma && estado === "pendiente") sesion.confirmaciones.set(caso, "confirmada")
    else if (!confirma && estado === "confirmada") sesion.confirmaciones.set(caso, "pendiente")
  }
}

function cerrarTurno(sesion: Sesion, reply: string, toolCalls: LlamadaRegistrada[], esError: boolean): ResultadoTurno {
  const needsConfirmation = !esError && sesion.hayPendientes()
  sesion.historial.push({
    rol: "assistant",
    texto: reply,
    ts: ahora(),
    llamadas: toolCalls,
    ...(esError ? { error: true } : {}),
    needsConfirmation,
  })
  return { reply, toolCalls, needsConfirmation }
}

async function turno(
  dep: DependenciasCiclo,
  sesion: Sesion,
  mensajeUsuario: string,
  confirmarExplicito: boolean,
): Promise<ResultadoTurno> {
  const texto = mensajeUsuario.trim() === "" && confirmarExplicito ? MENSAJE_CONFIRMACION_BOTON : mensajeUsuario
  sesion.historial.push({ rol: "user", texto, ts: ahora() })
  const toolCalls: LlamadaRegistrada[] = []

  if (sesion.tokensTotales >= dep.maxTokensSesion) {
    return cerrarTurno(
      sesion,
      `Esta sesión alcanzó el tope de tokens configurado (${dep.maxTokensSesion}). Inicie una sesión nueva para seguir.`,
      toolCalls,
      true,
    )
  }

  aplicarConfirmacionDelUsuario(sesion, confirmarExplicito || esConfirmacion(texto))
  sesion.mensajes.push({ rol: "user", texto })

  const herramientas = listarHerramientas()
  const ctx: ToolContext = {
    directory: dep.directory,
    sessionId: sesion.id,
    verificarConfirmacion: sesion.verificarConfirmacion,
  }
  let ultimoTexto = ""

  for (let iteracion = 0; iteracion < dep.maxIteraciones; iteracion += 1) {
    let respuesta: RespuestaLlm
    try {
      const mensajes: Mensaje[] = [{ rol: "system", texto: dep.sistema }, ...sesion.mensajes]
      respuesta = await dep.adaptador.enviar(mensajes, herramientas)
    } catch (error) {
      const detalle = error instanceof ErrorLlm ? error.message : "Ocurrió un error inesperado al consultar el modelo."
      return cerrarTurno(sesion, `No pude completar la respuesta. ${detalle}`, toolCalls, true)
    }

    sesion.tokensEntrada += respuesta.uso.entrada
    sesion.tokensSalida += respuesta.uso.salida
    await registrarUso(dep, sesion, respuesta)
    sesion.mensajes.push({
      rol: "assistant",
      texto: respuesta.texto,
      llamadas: respuesta.llamadas,
      crudo: respuesta.crudo,
    })
    if (respuesta.texto !== "") ultimoTexto = respuesta.texto

    if (respuesta.llamadas.length === 0) {
      let reply = respuesta.texto !== "" ? respuesta.texto : "No obtuve una respuesta del modelo. Intente de nuevo."
      if (respuesta.motivoFin === "limite") reply += "\n\n(La respuesta se cortó por el límite de tokens de salida.)"
      return cerrarTurno(sesion, reply, toolCalls, false)
    }

    const resultados: ResultadoHerramienta[] = []
    for (const llamada of respuesta.llamadas) {
      let contenido: string
      try {
        contenido = await ejecutarHerramienta(llamada.nombre, llamada.argumentos, ctx)
      } catch {
        contenido = JSON.stringify({ ok: false, error: "La herramienta falló de forma inesperada." })
      }
      const analizado = analizarResultado(contenido)
      actualizarConfirmaciones(sesion, llamada.nombre, llamada.argumentos, contenido)
      toolCalls.push({
        id: llamada.id,
        nombre: llamada.nombre,
        argumentos: llamada.argumentos,
        ok: analizado.ok,
        resumen: resumir(llamada.nombre, analizado),
      })
      resultados.push({ id: llamada.id, nombre: llamada.nombre, contenido, esError: !analizado.ok })
    }
    sesion.mensajes.push({ rol: "tool", resultados })

    if (sesion.tokensTotales >= dep.maxTokensSesion) {
      return cerrarTurno(
        sesion,
        `${ultimoTexto ? ultimoTexto + "\n\n" : ""}Se alcanzó el tope de tokens de la sesión (${dep.maxTokensSesion}). Lo ejecutado hasta ahora está en las llamadas a herramientas. Inicie una sesión nueva para continuar.`,
        toolCalls,
        false,
      )
    }
  }

  const ejecutadas = toolCalls.map((t) => t.nombre).join(", ")
  const reply =
    `${ultimoTexto ? ultimoTexto + "\n\n" : ""}Llegué al tope de ${dep.maxIteraciones} iteraciones en este turno. ` +
    `Herramientas ejecutadas: ${ejecutadas || "ninguna"}. Escriba "continúa" para completar lo que falta.`
  return cerrarTurno(sesion, reply, toolCalls, false)
}

/**
 * Ejecuta un turno del agente: mensaje del usuario, bucle modelo -> herramientas -> respuesta,
 * con tope de iteraciones y de tokens. Los turnos de una misma sesion se serializan.
 */
export function ejecutarTurno(
  dep: DependenciasCiclo,
  sesion: Sesion,
  mensajeUsuario: string,
  confirmarExplicito = false,
): Promise<ResultadoTurno> {
  return enSerie(`sesion:${sesion.id}`, () => turno(dep, sesion, mensajeUsuario, confirmarExplicito))
}
