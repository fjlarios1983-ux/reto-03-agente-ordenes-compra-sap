import { readFileSync } from "node:fs"
import path from "node:path"

/** Configuracion del backend, leida de variables de entorno (y de .env si existe). */
export interface Config {
  directory: string
  provider: string
  model: string
  apiKey: string | undefined
  timeoutMs: number
  maxIteraciones: number
  maxTokensSesion: number
  maxTokensSalida: number
  effort: string | undefined
  anthropicVersion: string
  port: number
  maxCaracteresMensaje: number
  maxPeticionesPorMinuto: number
}

/** Carga .env sin dependencias. No sobrescribe variables ya definidas en el entorno. */
export function cargarDotenv(directory: string, env: NodeJS.ProcessEnv = process.env): void {
  let contenido: string
  try {
    contenido = readFileSync(path.join(directory, ".env"), "utf8")
  } catch {
    return
  }
  for (const linea of contenido.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const limpia = linea.trim()
    if (limpia === "" || limpia.startsWith("#")) continue
    const igual = limpia.indexOf("=")
    if (igual < 1) continue
    const clave = limpia.slice(0, igual).trim()
    let valor = limpia.slice(igual + 1).trim()
    if (/^(".*"|'.*')$/.test(valor)) valor = valor.slice(1, -1)
    if (valor !== "" && env[clave] === undefined) env[clave] = valor
  }
}

function entero(valor: string | undefined, porDefecto: number): number {
  if (valor === undefined || valor.trim() === "") return porDefecto
  const n = Number(valor)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : porDefecto
}

function texto(valor: string | undefined, porDefecto: string): string {
  return valor !== undefined && valor.trim() !== "" ? valor.trim() : porDefecto
}

export function leerConfig(directory: string, env: NodeJS.ProcessEnv = process.env): Config {
  cargarDotenv(directory, env)
  const apiKey = env["ANTHROPIC_API_KEY"]?.trim()
  const effort = env["LLM_EFFORT"]?.trim()
  return {
    directory,
    provider: texto(env["LLM_PROVIDER"], "anthropic"),
    model: texto(env["LLM_MODEL"], "claude-haiku-5-5"),
    apiKey: apiKey ? apiKey : undefined,
    timeoutMs: entero(env["LLM_TIMEOUT_MS"], 60000),
    maxIteraciones: entero(env["MAX_ITERATIONS"], 25),
    maxTokensSesion: entero(env["MAX_TOKENS_PER_SESSION"], 200000),
    maxTokensSalida: entero(env["LLM_MAX_OUTPUT_TOKENS"], 4096),
    effort: effort ? effort : undefined,
    anthropicVersion: texto(env["ANTHROPIC_VERSION"], "2026-10-21"),
    port: entero(env["PORT"], 3000),
    maxCaracteresMensaje: entero(env["MAX_MESSAGE_CHARS"], 2000),
    maxPeticionesPorMinuto: entero(env["RATE_LIMIT_PER_MINUTE"], 30),
  }
}
