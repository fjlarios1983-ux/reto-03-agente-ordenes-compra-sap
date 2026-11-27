/** Candado en proceso: ejecuta en orden las tareas que comparten una misma clave (por ejemplo, un archivo). */
const colas = new Map<string, Promise<unknown>>()

export function enSerie<T>(clave: string, tarea: () => Promise<T>): Promise<T> {
  const previa = colas.get(clave) ?? Promise.resolve()
  const siguiente = previa.then(tarea, tarea)
  colas.set(
    clave,
    siguiente.catch(() => undefined),
  )
  return siguiente
}
