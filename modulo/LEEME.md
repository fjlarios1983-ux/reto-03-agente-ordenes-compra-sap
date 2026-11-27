# Módulo reutilizable: agente de órdenes de compra SAP

Generado por `npm run build:modulo` a partir de las fuentes de la aplicación. No se edita a mano.

| Pieza | Origen |
|---|---|
| `agent.md` | Frontmatter + `agent/prompt.md` |
| `skill/ordenes-compra/SKILL.md` | Frontmatter + `src/knowledge/ordenes-compra.md` |
| `tools/oc.ts` y `tools/lib/` | Copia idéntica de `src/tools/` |
| `sap/`, `util/` | Copia idéntica de `src/sap/` y `src/util/` (las herramientas los importan) |

## Uso

- Las herramientas se importan sin el servidor: `import * as oc from "./tools/oc"`. Cada export se expone como `oc_<export>`.
- Cada herramienta tiene `description`, `args` (esquemas zod) y `execute(args, ctx)`, que devuelve un string JSON `{ ok, data | error }` y nunca lanza.
- `ctx.directory` debe ser un directorio que contenga `fixtures/reto-03/` (maestros y solicitudes). Las herramientas escriben en `out/` dentro de ese directorio.
- Dependencia: `zod` (ver `package.json`).
- Las herramientas no ejecutan comandos de shell, por eso el agente declara `bash: deny` y `edit: deny`.
