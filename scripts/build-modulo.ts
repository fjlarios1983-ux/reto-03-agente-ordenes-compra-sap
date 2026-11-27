/**
 * Genera modulo/ (bonus) a partir de las fuentes de la aplicacion, sin mantener copias a mano:
 *   modulo/agent.md                       frontmatter + agent/prompt.md
 *   modulo/skill/ordenes-compra/SKILL.md  frontmatter + src/knowledge/ordenes-compra.md
 *   modulo/tools/oc.ts (+ lib/, sap/, util/)  copia identica de src/tools, src/sap y src/util
 * Despues verifica que las piezas coinciden con las fuentes y que las herramientas se importan
 * y ejecutan sin levantar el servidor.
 *
 *   npm run build:modulo
 */
import { createHash } from "node:crypto"
import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const destino = path.join(raiz, "modulo")

const FRONTMATTER_AGENTE = `---
description: Agente de órdenes de compra SAP. Lee el paquete de una compra, lo valida contra los maestros, construye la OC y la crea en un SAP simulado, pidiendo confirmación humana antes de crear una OC con excepciones.
mode: primary
permission:
  edit: deny
  bash: deny
---

`

const FRONTMATTER_SKILL = `---
name: ordenes-compra
description: Conocimiento del proceso de órdenes de compra SAP. Reglas de control RC1 a RC10, diferencia entre bloqueos y confirmaciones, OC retroactivas y qué pedir al solicitante cuando un caso falla.
---

`

const CARPETAS_HERRAMIENTAS: Array<[string, string]> = [
  ["src/tools/oc.ts", "tools/oc.ts"],
  ["src/tools/lib", "tools/lib"],
  ["src/sap", "sap"],
  ["src/util", "util"],
]

const LEEME = `# Módulo reutilizable: agente de órdenes de compra SAP

Generado por \`npm run build:modulo\` a partir de las fuentes de la aplicación. No se edita a mano.

| Pieza | Origen |
|---|---|
| \`agent.md\` | Frontmatter + \`agent/prompt.md\` |
| \`skill/ordenes-compra/SKILL.md\` | Frontmatter + \`src/knowledge/ordenes-compra.md\` |
| \`tools/oc.ts\` y \`tools/lib/\` | Copia idéntica de \`src/tools/\` |
| \`sap/\`, \`util/\` | Copia idéntica de \`src/sap/\` y \`src/util/\` (las herramientas los importan) |

## Uso

- Las herramientas se importan sin el servidor: \`import * as oc from "./tools/oc"\`. Cada export se expone como \`oc_<export>\`.
- Cada herramienta tiene \`description\`, \`args\` (esquemas zod) y \`execute(args, ctx)\`, que devuelve un string JSON \`{ ok, data | error }\` y nunca lanza.
- \`ctx.directory\` debe ser un directorio que contenga \`fixtures/reto-03/\` (maestros y solicitudes). Las herramientas escriben en \`out/\` dentro de ese directorio.
- Dependencia: \`zod\` (ver \`package.json\`).
- Las herramientas no ejecutan comandos de shell, por eso el agente declara \`bash: deny\` y \`edit: deny\`.
`

const PACKAGE_JSON = `{
  "name": "modulo-agente-ordenes-compra-sap",
  "private": true,
  "type": "module",
  "dependencies": {
    "zod": "^4.0.0"
  }
}
`

function sha256(contenido: Buffer | string): string {
  return createHash("sha256").update(contenido).digest("hex")
}

async function archivosDe(dir: string, base = dir): Promise<string[]> {
  const salida: string[] = []
  for (const entrada of await readdir(dir, { withFileTypes: true })) {
    const ruta = path.join(dir, entrada.name)
    if (entrada.isDirectory()) salida.push(...(await archivosDe(ruta, base)))
    else salida.push(path.relative(base, ruta))
  }
  return salida.sort()
}

async function generar(): Promise<void> {
  await rm(destino, { recursive: true, force: true })
  await mkdir(path.join(destino, "skill", "ordenes-compra"), { recursive: true })

  const prompt = await readFile(path.join(raiz, "agent", "prompt.md"), "utf8")
  const conocimiento = await readFile(path.join(raiz, "src", "knowledge", "ordenes-compra.md"), "utf8")
  await writeFile(path.join(destino, "agent.md"), FRONTMATTER_AGENTE + prompt, "utf8")
  await writeFile(path.join(destino, "skill", "ordenes-compra", "SKILL.md"), FRONTMATTER_SKILL + conocimiento, "utf8")

  for (const [origen, relativo] of CARPETAS_HERRAMIENTAS) {
    await cp(path.join(raiz, origen), path.join(destino, relativo), { recursive: true })
  }
  await writeFile(path.join(destino, "LEEME.md"), LEEME, "utf8")
  await writeFile(path.join(destino, "package.json"), PACKAGE_JSON, "utf8")
}

async function verificar(): Promise<number> {
  let fallas = 0
  const comprobar = (condicion: boolean, mensaje: string): void => {
    console.log(`  ${condicion ? "OK   " : "FALLA"} ${mensaje}`)
    if (!condicion) fallas += 1
  }

  const prompt = await readFile(path.join(raiz, "agent", "prompt.md"), "utf8")
  const agente = await readFile(path.join(destino, "agent.md"), "utf8")
  comprobar(agente.startsWith("---\n") && agente.endsWith(prompt), "agent.md = frontmatter + agent/prompt.md")
  comprobar(/mode: primary/.test(agente) && /edit: deny/.test(agente) && /bash: deny/.test(agente), "agent.md declara mode primary y permisos edit/bash en deny")

  const conocimiento = await readFile(path.join(raiz, "src", "knowledge", "ordenes-compra.md"), "utf8")
  const skill = await readFile(path.join(destino, "skill", "ordenes-compra", "SKILL.md"), "utf8")
  comprobar(skill.startsWith("---\nname: ordenes-compra\n") && skill.endsWith(conocimiento), "SKILL.md = frontmatter + src/knowledge/ordenes-compra.md")

  let identicos = true
  for (const [origen, relativo] of CARPETAS_HERRAMIENTAS) {
    const rutaOrigen = path.join(raiz, origen)
    const rutaCopia = path.join(destino, relativo)
    const lista = origen.endsWith(".ts") ? [""] : await archivosDe(rutaOrigen)
    for (const archivo of lista) {
      const a = await readFile(archivo === "" ? rutaOrigen : path.join(rutaOrigen, archivo))
      const b = await readFile(archivo === "" ? rutaCopia : path.join(rutaCopia, archivo))
      if (sha256(a) !== sha256(b)) {
        identicos = false
        console.log(`  diferencia en ${origen}/${archivo}`)
      }
    }
  }
  comprobar(identicos, "tools/, sap/ y util/ son copias identicas de las fuentes (mismo sha256)")

  const modulo = (await import(pathToFileURL(path.join(destino, "tools", "oc.ts")).href)) as typeof import("../src/tools/oc")
  const nombres = Object.keys(modulo).sort()
  comprobar(
    JSON.stringify(nombres) === JSON.stringify(["construir_payload", "crear", "generar_evidencia", "leer_paquete", "validar"]),
    `modulo/tools/oc.ts exporta ${nombres.join(", ")}`,
  )
  const respuesta = JSON.parse(await modulo.validar.execute({ caso: "sol-001" }, { directory: raiz, sessionId: "modulo" })) as {
    ok: boolean
    data?: { apta: boolean }
  }
  comprobar(respuesta.ok && respuesta.data?.apta === true, "modulo/tools/oc.ts valida sol-001 sin levantar el servidor")
  return fallas
}

await generar()
console.log("modulo/ generado. Verificando:")
const fallas = await verificar()
console.log(fallas === 0 ? "Modulo verificado." : `Modulo con ${fallas} falla(s).`)
process.exitCode = fallas === 0 ? 0 : 1
