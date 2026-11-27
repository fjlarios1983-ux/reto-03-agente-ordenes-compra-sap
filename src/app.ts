import { readFile } from "node:fs/promises"
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import path from "node:path"
import { z } from "zod"
import { ejecutarTurno, type DependenciasCiclo } from "./agent/ciclo"
import { AlmacenSesiones } from "./agent/sesiones"
import type { Config } from "./config"
import { resolverDentro } from "./tools/lib/rutas"

const MAX_BODY_BYTES = 32 * 1024
const PATRON_SESION = /^[A-Za-z0-9_-]{1,64}$/

const TIPOS: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
}

export interface DependenciasApp {
  config: Config
  ciclo: DependenciasCiclo
  sesiones: AlmacenSesiones
}

class ErrorHttp extends Error {
  constructor(
    readonly estado: number,
    mensaje: string,
  ) {
    super(mensaje)
  }
}

function responderJson(res: ServerResponse, estado: number, cuerpo: unknown): void {
  const texto = JSON.stringify(cuerpo)
  res.writeHead(estado, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(texto),
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  })
  res.end(texto)
}

async function leerCuerpo(req: IncomingMessage): Promise<unknown> {
  const partes: Buffer[] = []
  let total = 0
  for await (const parte of req) {
    const buffer = parte as Buffer
    total += buffer.length
    if (total > MAX_BODY_BYTES) throw new ErrorHttp(413, "La petición es demasiado grande.")
    partes.push(buffer)
  }
  if (total === 0) throw new ErrorHttp(400, "La petición no tiene cuerpo.")
  try {
    return JSON.parse(Buffer.concat(partes).toString("utf8")) as unknown
  } catch {
    throw new ErrorHttp(400, "El cuerpo de la petición no es JSON válido.")
  }
}

/** Limitador simple por IP: ventana de un minuto en memoria. */
class LimitadorTasa {
  private readonly marcas = new Map<string, number[]>()

  constructor(private readonly maxPorMinuto: number) {}

  permitir(clave: string): boolean {
    const ahora = Date.now()
    const recientes = (this.marcas.get(clave) ?? []).filter((t) => ahora - t < 60_000)
    if (recientes.length >= this.maxPorMinuto) {
      this.marcas.set(clave, recientes)
      return false
    }
    recientes.push(ahora)
    this.marcas.set(clave, recientes)
    if (this.marcas.size > 5000) {
      for (const [ip, ts] of this.marcas) if (ts.every((t) => ahora - t >= 60_000)) this.marcas.delete(ip)
    }
    return true
  }
}

async function servirEstatico(dep: DependenciasApp, urlPath: string, res: ServerResponse): Promise<void> {
  const relativa = urlPath === "/" ? "index.html" : decodeURIComponent(urlPath).replace(/^\/+/, "")
  let archivo: string
  try {
    archivo = resolverDentro(dep.config.directory, "web", relativa)
  } catch {
    throw new ErrorHttp(404, "No encontrado.")
  }
  const tipo = TIPOS[path.extname(archivo).toLowerCase()]
  if (!tipo) throw new ErrorHttp(404, "No encontrado.")
  let contenido: Buffer
  try {
    contenido = await readFile(archivo)
  } catch {
    throw new ErrorHttp(404, "No encontrado.")
  }
  res.writeHead(200, {
    "content-type": tipo,
    "content-length": contenido.length,
    "x-content-type-options": "nosniff",
    "content-security-policy": "default-src 'self'; style-src 'self'; script-src 'self'; frame-ancestors 'none'",
  })
  res.end(contenido)
}

/** Crea el servidor HTTP: API del chat y front estatico. No empieza a escuchar. */
export function crearApp(dep: DependenciasApp): Server {
  const limitador = new LimitadorTasa(dep.config.maxPeticionesPorMinuto)
  const EsquemaChat = z.object({
    sessionId: z.string().regex(PATRON_SESION, "sessionId inválido: use letras, números, guion y guion bajo (máximo 64)."),
    message: z.string().max(dep.config.maxCaracteresMensaje, `El mensaje supera el máximo de ${dep.config.maxCaracteresMensaje} caracteres.`),
    confirm: z.boolean().optional(),
  })

  async function manejar(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://localhost")
    const metodo = req.method ?? "GET"

    if (url.pathname === "/api/health" && metodo === "GET") {
      responderJson(res, 200, {
        ok: true,
        provider: dep.ciclo.adaptador.proveedor,
        model: dep.ciclo.adaptador.modelo,
        llmConfigurado: Boolean(dep.config.apiKey),
      })
      return
    }

    if (url.pathname === "/api/chat") {
      if (metodo !== "POST") throw new ErrorHttp(405, "Use POST en /api/chat.")
      const ip = req.socket.remoteAddress ?? "desconocida"
      if (!limitador.permitir(ip)) throw new ErrorHttp(429, "Demasiadas peticiones. Espere un momento e intente de nuevo.")
      const analizado = EsquemaChat.safeParse(await leerCuerpo(req))
      if (!analizado.success) throw new ErrorHttp(400, analizado.error.issues[0]?.message ?? "Petición inválida.")
      const { sessionId, message, confirm } = analizado.data
      if (message.trim() === "" && confirm !== true) throw new ErrorHttp(400, "El mensaje no puede estar vacío.")

      const sesion = dep.sesiones.obtenerOCrear(sessionId)
      const resultado = await ejecutarTurno(dep.ciclo, sesion, message, confirm === true)
      const ultima = sesion.historial[sesion.historial.length - 1]
      responderJson(res, 200, {
        reply: resultado.reply,
        toolCalls: resultado.toolCalls,
        needsConfirmation: resultado.needsConfirmation,
        error: ultima?.error === true,
        tokens: { entrada: sesion.tokensEntrada, salida: sesion.tokensSalida },
      })
      return
    }

    const coincidencia = /^\/api\/sessions\/([^/]+)$/.exec(url.pathname)
    if (coincidencia && metodo === "GET") {
      const id = decodeURIComponent(coincidencia[1] ?? "")
      const sesion = PATRON_SESION.test(id) ? dep.sesiones.obtener(id) : undefined
      if (!sesion) throw new ErrorHttp(404, "La sesión no existe.")
      const pendientes = [...sesion.confirmaciones.entries()].filter(([, e]) => e === "pendiente").map(([c]) => c)
      responderJson(res, 200, {
        sessionId: sesion.id,
        historial: sesion.historial,
        pendientes,
        tokens: { entrada: sesion.tokensEntrada, salida: sesion.tokensSalida },
      })
      return
    }

    if (url.pathname.startsWith("/api/")) throw new ErrorHttp(404, "Ruta de API no encontrada.")
    if (metodo !== "GET") throw new ErrorHttp(405, "Método no permitido.")
    await servirEstatico(dep, url.pathname, res)
  }

  const servidor = createServer((req, res) => {
    manejar(req, res).catch((error: unknown) => {
      if (res.headersSent) {
        res.end()
        return
      }
      if (error instanceof ErrorHttp) {
        responderJson(res, error.estado, { error: error.message })
        return
      }
      console.error("Error interno:", error instanceof Error ? error.message : "desconocido")
      responderJson(res, 500, { error: "Error interno del servidor." })
    })
  })
  servidor.on("clientError", (_error, socket) => {
    socket.end("HTTP/1.1 400 Bad Request\r\n\r\n")
  })
  return servidor
}
