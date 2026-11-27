import { readFile } from "node:fs/promises"
import path from "node:path"

/**
 * Arma el system prompt: el comportamiento vive en agent/prompt.md y el conocimiento del
 * proceso en src/knowledge/ordenes-compra.md. Ninguno esta embebido en el codigo.
 */
export async function cargarSistema(directory: string): Promise<string> {
  const prompt = await readFile(path.join(directory, "agent", "prompt.md"), "utf8")
  const conocimiento = await readFile(path.join(directory, "src", "knowledge", "ordenes-compra.md"), "utf8")
  return `${prompt.trim()}\n\n---\n\n${conocimiento.trim()}\n`
}
