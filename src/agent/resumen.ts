/** Resume el resultado de una herramienta (string JSON) en una linea legible para el chat. */

interface Envoltura {
  ok: boolean
  data?: unknown
  error?: string
}

function esObjeto(valor: unknown): valor is Record<string, unknown> {
  return valor !== null && typeof valor === "object" && !Array.isArray(valor)
}

function codigos(valor: unknown): string {
  if (!Array.isArray(valor) || valor.length === 0) return "ninguno"
  return valor.map((h) => (esObjeto(h) ? String(h["codigo"]) : String(h))).join(", ")
}

export function analizarResultado(contenido: string): Envoltura {
  try {
    const parsed: unknown = JSON.parse(contenido)
    if (esObjeto(parsed) && typeof parsed["ok"] === "boolean") {
      const base: Envoltura = { ok: parsed["ok"] }
      if ("data" in parsed) base.data = parsed["data"]
      if (typeof parsed["error"] === "string") base.error = parsed["error"]
      return base
    }
  } catch {
    // Se informa como resultado ilegible abajo.
  }
  return { ok: false, error: "Resultado ilegible de la herramienta." }
}

export function resumir(nombre: string, resultado: Envoltura): string {
  if (!resultado.ok) return `Error: ${resultado.error ?? "desconocido"}`.slice(0, 400)
  const d = resultado.data
  if (!esObjeto(d)) return "OK"
  switch (nombre) {
    case "oc_leer_paquete": {
      const sol = esObjeto(d["solicitud"]) ? d["solicitud"] : {}
      const faltantes = Array.isArray(d["faltantes"]) && d["faltantes"].length > 0 ? ` | ausentes: ${d["faltantes"].join(", ")}` : ""
      return `Paquete de ${String(sol["solicitud_id"] ?? "?")}: ${String(sol["proveedor_nombre"] ?? "?")}, total ${String(sol["valor_total"] ?? "?")} ${String(sol["moneda"] ?? "")}${faltantes}`
    }
    case "oc_validar":
      return `apta=${String(d["apta"])} | bloqueos: ${codigos(d["bloqueos"])} | confirmaciones: ${codigos(d["confirmaciones"])} | retroactiva=${String(d["retroactiva"])}`
    case "oc_construir_payload":
      return `Payload válido. Trazabilidad: ${String(d["trazabilidad"] ?? "")}`
    case "oc_generar_evidencia":
      return `Evidencia: ${String(d["ruta"] ?? "")} (sha256 ${String(d["sha256"] ?? "").slice(0, 12)}...)`
    case "oc_crear":
      return d["idempotente"] === true
        ? `OC ${String(d["numero_oc"])} (ya existia, idempotente)`
        : `OC creada: ${String(d["numero_oc"])}`
    default:
      return JSON.stringify(d).slice(0, 300)
  }
}
