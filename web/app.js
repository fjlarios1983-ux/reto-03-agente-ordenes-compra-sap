"use strict"

const chat = document.getElementById("chat")
const bienvenida = document.getElementById("bienvenida")
const atajos = document.getElementById("atajos")
const formulario = document.getElementById("formulario")
const campo = document.getElementById("mensaje")
const botonEnviar = document.getElementById("enviar")
const botonNueva = document.getElementById("nueva-sesion")
const estadoModelo = document.getElementById("estado-modelo")
const avisoConfirmacion = document.getElementById("aviso-confirmacion")
const botonConfirmar = document.getElementById("confirmar")

const CLAVE_SESION = "oc-sap-session-id"
const EJEMPLOS = [
  "Procesa la solicitud sol-001",
  "Procesa la solicitud sol-002",
  "Procesa la solicitud sol-003",
  'Procesa la solicitud "sol-004". Muéstrame la OC como quedaría en SAP, qué validaciones pasó y cuáles no, y no la crees hasta que yo lo confirme.',
  "Procesa la solicitud sol-005",
  "Procesa la solicitud sol-006",
]

let sessionId = sessionStorage.getItem(CLAVE_SESION) || nuevoId()
sessionStorage.setItem(CLAVE_SESION, sessionId)
let ocupado = false

function nuevoId() {
  const alAzar = crypto.getRandomValues(new Uint8Array(8))
  return "s-" + Array.from(alAzar, (b) => b.toString(16).padStart(2, "0")).join("")
}

/* ---------- Render de texto (markdown mínimo y seguro) ---------- */

function esc(texto) {
  return texto.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c])
}

function enLinea(texto) {
  return esc(texto)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
}

function celdas(linea) {
  return linea
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim())
}

function renderizar(markdown) {
  const lineas = markdown.replace(/\r/g, "").split("\n")
  const salida = []
  let i = 0
  while (i < lineas.length) {
    const linea = lineas[i]
    const siguiente = lineas[i + 1] || ""
    if (/^\s*\|.*\|\s*$/.test(linea) && /^\s*\|?[\s:\-|]+\|?\s*$/.test(siguiente) && siguiente.includes("-")) {
      const encabezado = celdas(linea)
      i += 2
      const filas = []
      while (i < lineas.length && /^\s*\|.*\|\s*$/.test(lineas[i])) {
        filas.push(celdas(lineas[i]))
        i += 1
      }
      salida.push(
        "<table><thead><tr>" + encabezado.map((c) => "<th>" + enLinea(c) + "</th>").join("") + "</tr></thead><tbody>" +
          filas.map((f) => "<tr>" + f.map((c) => "<td>" + enLinea(c) + "</td>").join("") + "</tr>").join("") +
          "</tbody></table>",
      )
    } else if (/^#{1,6}\s+/.test(linea)) {
      salida.push("<p><strong>" + enLinea(linea.replace(/^#{1,6}\s+/, "")) + "</strong></p>")
      i += 1
    } else if (/^\s*[-*]\s+/.test(linea)) {
      const items = []
      while (i < lineas.length && /^\s*[-*]\s+/.test(lineas[i])) {
        items.push("<li>" + enLinea(lineas[i].replace(/^\s*[-*]\s+/, "")) + "</li>")
        i += 1
      }
      salida.push("<ul>" + items.join("") + "</ul>")
    } else if (/^\s*\d+\.\s+/.test(linea)) {
      const items = []
      while (i < lineas.length && /^\s*\d+\.\s+/.test(lineas[i])) {
        items.push("<li>" + enLinea(lineas[i].replace(/^\s*\d+\.\s+/, "")) + "</li>")
        i += 1
      }
      salida.push("<ol>" + items.join("") + "</ol>")
    } else if (linea.trim() === "") {
      i += 1
    } else {
      const parrafo = []
      while (
        i < lineas.length &&
        lineas[i].trim() !== "" &&
        !/^\s*\|.*\|\s*$/.test(lineas[i]) &&
        !/^#{1,6}\s+/.test(lineas[i]) &&
        !/^\s*([-*]|\d+\.)\s+/.test(lineas[i])
      ) {
        parrafo.push(enLinea(lineas[i]))
        i += 1
      }
      salida.push("<p>" + parrafo.join("<br>") + "</p>")
    }
  }
  return salida.join("")
}

/* ---------- Componentes del chat ---------- */

function desplazar() {
  chat.scrollTop = chat.scrollHeight
}

function agregarUsuario(texto) {
  const div = document.createElement("div")
  div.className = "burbuja usuario"
  div.textContent = texto
  chat.appendChild(div)
}

function agregarLlamadas(llamadas) {
  if (!llamadas || llamadas.length === 0) return
  const contenedor = document.createElement("div")
  contenedor.className = "llamadas"
  for (const llamada of llamadas) {
    const detalle = document.createElement("details")
    detalle.className = "llamada" + (llamada.ok ? "" : " fallo")
    const titulo = document.createElement("summary")
    titulo.textContent = (llamada.ok ? "Herramienta: " : "Herramienta con error: ") + llamada.nombre
    const resumen = document.createElement("p")
    resumen.className = "resumen"
    resumen.textContent = llamada.resumen
    const args = document.createElement("pre")
    args.textContent = "Argumentos: " + JSON.stringify(llamada.argumentos, null, 2)
    detalle.append(titulo, resumen, args)
    contenedor.appendChild(detalle)
  }
  chat.appendChild(contenedor)
}

function agregarAsistente(texto, opciones) {
  const div = document.createElement("div")
  div.className = "burbuja" + (opciones.error ? " error" : "") + (opciones.confirmacion ? " confirmacion" : "")
  if (opciones.confirmacion) {
    const etiqueta = document.createElement("span")
    etiqueta.className = "etiqueta-confirmacion"
    etiqueta.textContent = "Requiere su confirmación"
    div.appendChild(etiqueta)
  }
  const cuerpo = document.createElement("div")
  if (opciones.error) cuerpo.textContent = texto
  else cuerpo.innerHTML = renderizar(texto)
  div.appendChild(cuerpo)
  chat.appendChild(div)
}

let indicador = null

function mostrarPensando(visible) {
  if (visible && !indicador) {
    indicador = document.createElement("div")
    indicador.className = "pensando"
    indicador.textContent = "Pensando…"
    chat.appendChild(indicador)
    desplazar()
  } else if (!visible && indicador) {
    indicador.remove()
    indicador = null
  }
}

function fijarOcupado(valor) {
  ocupado = valor
  botonEnviar.disabled = valor
  botonConfirmar.disabled = valor
  campo.disabled = valor
  if (!valor) campo.focus()
}

function mostrarConfirmacion(visible) {
  avisoConfirmacion.hidden = !visible
}

/* ---------- Comunicación con el backend ---------- */

async function enviar(mensaje, confirmar) {
  if (ocupado) return
  bienvenida.hidden = true
  agregarUsuario(confirmar && mensaje.trim() === "" ? "Confirmo." : mensaje)
  mostrarConfirmacion(false)
  fijarOcupado(true)
  mostrarPensando(true)
  try {
    const respuesta = await fetch("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sessionId, message: mensaje, ...(confirmar ? { confirm: true } : {}) }),
    })
    const datos = await respuesta.json().catch(() => ({}))
    mostrarPensando(false)
    if (!respuesta.ok) {
      agregarAsistente(datos.error || "El servidor respondió con un error (" + respuesta.status + ").", { error: true })
    } else {
      agregarLlamadas(datos.toolCalls)
      agregarAsistente(datos.reply, { error: datos.error === true, confirmacion: datos.needsConfirmation === true })
      mostrarConfirmacion(datos.needsConfirmation === true)
    }
  } catch {
    mostrarPensando(false)
    agregarAsistente("No se pudo conectar con el servidor. Revise que esté en ejecución e intente de nuevo.", { error: true })
  } finally {
    fijarOcupado(false)
    desplazar()
  }
}

async function cargarEstado() {
  try {
    const r = await fetch("/api/health")
    const d = await r.json()
    estadoModelo.textContent =
      "Proveedor: " + d.provider + " · Modelo: " + d.model + (d.llmConfigurado ? "" : " · Falta configurar la clave del modelo")
  } catch {
    estadoModelo.textContent = "Sin conexión con el servidor"
  }
}

async function cargarHistorial() {
  try {
    const r = await fetch("/api/sessions/" + encodeURIComponent(sessionId))
    if (!r.ok) return
    const d = await r.json()
    if (!d.historial || d.historial.length === 0) return
    bienvenida.hidden = true
    for (const entrada of d.historial) {
      if (entrada.rol === "user") agregarUsuario(entrada.texto)
      else {
        agregarLlamadas(entrada.llamadas)
        agregarAsistente(entrada.texto, { error: entrada.error === true, confirmacion: false })
      }
    }
    mostrarConfirmacion(Array.isArray(d.pendientes) && d.pendientes.length > 0)
    desplazar()
  } catch {
    // Sin historial previo.
  }
}

/* ---------- Eventos ---------- */

formulario.addEventListener("submit", (evento) => {
  evento.preventDefault()
  const texto = campo.value.trim()
  if (texto === "") return
  campo.value = ""
  enviar(texto, false)
})

campo.addEventListener("keydown", (evento) => {
  if (evento.key === "Enter" && !evento.shiftKey) {
    evento.preventDefault()
    formulario.requestSubmit()
  }
})

botonConfirmar.addEventListener("click", () => enviar("Confirmo.", true))

botonNueva.addEventListener("click", () => {
  sessionId = nuevoId()
  sessionStorage.setItem(CLAVE_SESION, sessionId)
  chat.querySelectorAll(".burbuja, .llamadas, .pensando").forEach((n) => n.remove())
  bienvenida.hidden = false
  mostrarConfirmacion(false)
  campo.focus()
})

for (const ejemplo of EJEMPLOS) {
  const boton = document.createElement("button")
  boton.type = "button"
  boton.textContent = ejemplo.length > 40 ? ejemplo.slice(0, 36).replace(/"/g, "") + "…" : ejemplo
  boton.title = ejemplo
  boton.addEventListener("click", () => {
    campo.value = ejemplo
    campo.focus()
  })
  atajos.appendChild(boton)
}

cargarEstado()
cargarHistorial()
