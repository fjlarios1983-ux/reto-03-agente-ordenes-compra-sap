import { ErrorDeNegocio } from "./contrato"

export function quitarAcentos(texto: string): string {
  return texto.normalize("NFD").replace(/\p{Diacritic}/gu, "")
}

/** Normaliza un nombre de proveedor: sin acentos, mayusculas ni puntuacion ("S.A.S." -> "sas"). */
export function normalizarNombre(nombre: string): string {
  return quitarAcentos(nombre)
    .toLowerCase()
    .replaceAll(".", "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
}

/** Normaliza un NIT: quita puntos y el digito de verificacion ("900.555.111-2" -> "900555111"). */
export function normalizarNit(nit: string): string {
  const sinDv = nit.split("-")[0] ?? ""
  return sinDv.replace(/\D/g, "")
}

/** Extrae el correo de un remitente ("Nombre <a@b.com>" o "a@b.com") en minusculas. */
export function extraerEmail(remitente: string): string {
  const entreAngulos = /<([^>]+)>/.exec(remitente)
  return (entreAngulos?.[1] ?? remitente).trim().toLowerCase()
}

/** Convierte un importe con separadores locales ("11.400.000" o "1.234,56") a numero. NaN si no es numérico. */
export function parseImporte(crudo: string): number {
  let t = crudo.trim()
  if (t.includes(",")) t = t.replaceAll(".", "").replace(",", ".")
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replaceAll(".", "")
  if (t === "") return Number.NaN
  return Number(t)
}

/** Formato legible de montos: 11400000 -> "11.400.000". */
export function formatearMonto(valor: number): string {
  const entero = Number.isInteger(valor) ? String(valor) : valor.toFixed(2)
  return entero.replace(/\B(?=(\d{3})+(?!\d))/g, ".")
}

const PATRON_DIA = /^\d{4}-\d{2}-\d{2}/

/** Dia de calendario (YYYY-MM-DD) de una fecha o timestamp ISO, sin conversion de zona horaria. */
export function diaCalendario(fecha: string, etiqueta: string): string {
  if (!PATRON_DIA.test(fecha)) {
    throw new ErrorDeNegocio(`Fecha inválida en ${etiqueta}: "${fecha}". Se esperaba el formato AAAA-MM-DD.`)
  }
  return fecha.slice(0, 10)
}

export function sumarDias(dia: string, dias: number): string {
  const [a, m, d] = dia.split("-").map(Number)
  const fecha = new Date(Date.UTC(a ?? 1970, (m ?? 1) - 1, (d ?? 1) + dias))
  return fecha.toISOString().slice(0, 10)
}

/**
 * Detecta la palabra "Aprobado" con limites de palabra y descarta negaciones cercanas,
 * de modo que "No aprobado" o "desaprobado" resulten false (H8).
 */
export function contieneAprobado(texto: string): boolean {
  const limpio = quitarAcentos(texto).toLowerCase()
  const patron = /\baprobad[oa]\b/g
  for (const coincidencia of limpio.matchAll(patron)) {
    const inicio = coincidencia.index ?? 0
    const previo = limpio.slice(0, inicio)
    const oracion = previo.split(/[.!?\n;]/).pop() ?? ""
    const negada = /\b(no|sin|nunca|tampoco|ni)\b(\s+\w+){0,2}\s*$/.test(oracion)
    if (!negada) return true
  }
  return false
}
