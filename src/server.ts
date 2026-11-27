import path from "node:path"
import { fileURLToPath } from "node:url"
import { cargarSistema } from "./agent/prompt"
import { AlmacenSesiones } from "./agent/sesiones"
import { crearApp } from "./app"
import { leerConfig } from "./config"
import { crearAdaptador } from "./llm"

const directory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const config = leerConfig(directory)
const adaptador = crearAdaptador(config)
const sistema = await cargarSistema(directory)

const servidor = crearApp({
  config,
  sesiones: new AlmacenSesiones(),
  ciclo: {
    adaptador,
    directory,
    sistema,
    maxIteraciones: config.maxIteraciones,
    maxTokensSesion: config.maxTokensSesion,
  },
})

servidor.listen(config.port, () => {
  console.log(`Agente de Órdenes de Compra SAP en http://localhost:${config.port}`)
  console.log(`Proveedor LLM: ${adaptador.proveedor} | modelo: ${adaptador.modelo} | clave: ${config.apiKey ? "configurada" : "NO configurada"}`)
  if (!config.apiKey) console.log("Defina ANTHROPIC_API_KEY en .env para conversar con el modelo. Las herramientas se verifican con: npm run demo")
})
