# Notas en árbol: plan de implementación

> **Para agentes:** ejecutar tarea por tarea con superpowers:subagent-driven-development o superpowers:executing-plans. TDD y un commit por tarea.

**Goal:** Reemplazar Notas y Guardadas por un árbol de hasta 5 niveles, con recordatorio a ToDo y boceto de mail por IA.

**Architecture:** Lógica pura en `lib/` con tests; server actions finas con permiso; componentes cliente chicos. Dos tablas nuevas. `app_todos` se escribe solo mediante `modificarTodos`.

**Tech Stack:** Next.js 14, React 18, Supabase, Vitest, Tailwind 3, `@anthropic-ai/sdk`, `sanitize-html` (dependencia nueva).

**Spec:** `docs/superpowers/specs/2026-12-16-notas-arbol-design.md`

## Global Constraints

- No conectarse a la base real, a Gmail ni a la API de Claude. No leer ni copiar `.env.local`. En tests todo va simulado.
- No correr migraciones remotas, no deployar, no pushear.
- Textos de pantalla en español rioplatense. Color de acento `magenta-*`. Máximo 5 niveles.
- `app_notas` y `app_notas_guardadas` se leen para copiar; nunca se modifican ni borran.
- Permisos: sección `notas`, `SUBITEM_ROOT`; `ver` para leer, `operar` para escribir. Los errores se devuelven como `{ error }`, no como excepción.
- Las acciones de `'use server'` solo exportan funciones async. Tipos y helpers van en otro archivo.

## Review Focus

- Nota editada en dos dispositivos: ningún texto se pierde (Tareas 3 y 5).
- Corte de red durante el autoguardado: se reintenta y el texto se recupera al reabrir (Tarea 5).
- Doble clic en Enviar: sale un solo mail (Tarea 4).
- Recordatorio creado después de las 21 h o en fin de semana: cae en el día correcto (Tarea 2).
- Texto pegado desde Word o Excel: conserva el formato útil y no ejecuta scripts (Tarea 3).

### Tarea 1 (backend): tablas y copia

**Files:** `scripts/notas-arbol.sql` (escrito, sin probar), `scripts/notas-arbol-copia.sql`.

- [ ] Copia: `legacy_id` = `guardada:<id>` y `borrador`. El borrador se copia solo si tiene texto visible. Inserta faltantes, actualiza si el nodo sigue en `version = 1` y no está eliminado, y termina con un `select` de conflictos (editado en los dos lados).
- [ ] Probar en un Postgres local descartable (por ejemplo `@electric-sql/pglite` instalado fuera del repo): nivel 5 sí, nivel 6 no, mover rama que excede, ciclo, copia corrida dos veces, nota vieja cambiada, nota nueva cambiada.

### Tarea 2 (backend): ToDo sin pérdidas

**Files:** `lib/todos.ts` y `lib/todos-server.ts` (escritos), `app/(admin)/notas/actions.ts`, `lib/actions/gmail.ts`, `__tests__/todos-server.test.ts`.

**Produces:** `aplicarTodos(ops: TodoOp[]): Promise<ResultadoTodos>` en `app/(admin)/notas/actions.ts`.

- [ ] Reemplazar `guardarTodos` por `aplicarTodos` y pasar `pasarAPendiente` a `modificarTodos` con `diaHabil(hoyArgentina())`.
- [ ] Tests: lectura fallida que no escribe; escritura simultánea que conserva ambos cambios; sin cambios no escribe.

### Tarea 3 (backend): árbol y permisos

**Files:** `lib/notas-arbol.ts`, `lib/notas-html.ts`, `lib/notas-permisos.ts`, `app/(admin)/notas/arbol-actions.ts`, acciones existentes de notas, gmail y backlog; tests de cada `lib`.

**Produces:**
```ts
// lib/notas-arbol.ts (puro)
export const MAX_NIVELES = 5
export interface Nodo { id:string; parentId:string|null; titulo:string; contenido:string; orden:number; version:number; updatedAt:string }
export interface NodoArbol extends Nodo { nivel:number; hijos:NodoArbol[] }
export function armarArbol(nodos: Nodo[]): NodoArbol[]          // descarta huérfanos
export function rutaDe(nodos: Nodo[], id: string): string       // 'Compras > Samsung > Negociación'
export function descendientes(nodos: Nodo[], id: string): string[]
export function puedeMover(nodos: Nodo[], id: string, destino: string|null): boolean
// lib/notas-html.ts
export function sanearHtml(html: string): string
export function htmlATexto(html: string): string
// lib/notas-permisos.ts
export async function errorPermisoNotas(nivel: 'ver'|'operar'): Promise<string|null>
// arbol-actions.ts; R<T> = ({ ok:true } & T) | { ok:false; error:string }
fetchNodos(): R<{ nodos: Nodo[] }>
crearNodo(parentId: string|null, titulo: string): R<{ nodo: Nodo }>
renombrarNodo(id, titulo): R<{}>
moverNodo(id, destino: string|null): R<{}>
guardarContenido(id, contenido, version): R<{ version: number; copia?: Nodo }>
eliminarNodo(id): R<{}>      // marca eliminado_at
restaurarNodo(id): R<{}>
crearRecordatorio(id, fecha): R<{ fecha: string }>
```

- [ ] `guardarContenido` actualiza con `eq('version', version)`. Sin filas: crea una copia hermana "<título> (copia en conflicto)" con el texto local y devuelve la copia y la versión vigente.
- [ ] `crearRecordatorio`: rechaza fechas anteriores a hoy, aplica `diaHabil`, agrega `{ id:'recordatorio-<uuid>', text: rutaDe(...), done:false, recordatorio:true, notaId }`.
- [ ] `sanearHtml`: permite formato básico, listas, títulos, tablas, enlaces `http(s)`/`mailto`, imágenes `https` y `data:image/`, y estilos de color, peso, cursiva, subrayado, tamaño y alineación. Quita scripts, eventos e `iframe`. Se aplica al leer y al guardar.
- [ ] Control de permiso en todas las acciones de `actions.ts`, `gmail.ts` y `backlog-operaciones.ts`. Las que devuelven lista o mapa sin `error` devuelven vacío.

### Tarea 4 (backend): bocetos de mail

**Files:** `lib/gmail-api.ts` (mover `gmailFetch`, `armarMime`, constantes y tipos no exportables), `lib/actions/mail-borradores.ts`, `lib/mail-borradores.ts`, tests.

**Produces:**
```ts
// lib/mail-borradores.ts
export interface MailBorrador { id:string; nodoId:string|null; para:string; asunto:string; cuerpo:string; estado:'borrador'|'enviando'|'enviado'; updatedAt:string }
export function textoAHtml(texto: string): string               // escapa y arma párrafos y listas
// acciones, R<T> como en la Tarea 3
generarBorrador(nodoId, indicacion?: string): R<{ borrador: MailBorrador }>
listarBorradores(): R<{ borradores: MailBorrador[] }>           // 'borrador' y 'enviando'
guardarBorrador(id, { para, asunto, cuerpo }): R<{}>            // solo en estado 'borrador'
eliminarBorrador(id): R<{}>
enviarBorrador(id, { para, asunto, cuerpo, adjuntos }): R<{}> | { ok:false; error; incierto:true }
liberarBorrador(id): R<{}>                                      // 'enviando' -> 'borrador'
```

- [ ] Claude recibe ruta, texto de la nota e indicación, y devuelve asunto y cuerpo en texto plano con salida estructurada. La nota es dato, no instrucciones. No inventa datos ni destinatario. Modelo `claude-sonnet-5-5`.
- [ ] Envío: `update` atómico de `borrador` a `enviando` guardando el contenido final; 4xx o fallo previo vuelve a `borrador`; excepción o 5xx queda `enviando` con `incierto`.
- [ ] `armarMime` quita saltos de línea de `para`, `cc` y nombres de adjuntos.
- [ ] Tests: doble envío llama a Gmail una vez; 400, 503 y excepción; escape de `<script>` en la respuesta de la IA.

### Tarea 5 (frontend): pantallas

**Files:** `NotasClient.tsx` (queda el armado de pestañas), `TodoTab.tsx` (extraída), `NotasTab.tsx`, `ArbolNotas.tsx`, `EditorNota.tsx`, modo borrador en `MailsTab.tsx`, `app/globals.css`, `page.tsx`, tests de componentes. Se eliminan `NotasTab` y `GuardadasTab` viejas.

- [ ] Pestañas `ToDo | Backlog Operaciones | Notas | Mails`, siempre montadas.
- [ ] Árbol: expandir y contraer (se recuerda en `localStorage`), `+` oculto en nivel 5, menú Renombrar, Mover a…, Eliminar. Mover lista solo destinos con `puedeMover`. Eliminar confirma con la cantidad de subpestañas y ofrece Deshacer. Teclado y `role="tree"`.
- [ ] Editor: botones N, I, S y viñetas con `onMouseDown` + `preventDefault`, estado activo por `selectionchange`, `aria-pressed`. Clase `texto-rico` en `globals.css` con viñetas, negrita y cursiva visibles; se usa también en el editor de Mails.
- [ ] Autoguardado a 1 s, al cambiar de nota y al ocultar la página. Cola por nodo con captura de excepciones y reintento. Respaldo local por nodo con su versión, que se ofrece recuperar al reabrir y se borra al guardar. Si vuelve una copia en conflicto, se agrega al árbol y se avisa.
- [ ] Agregar recordatorio: solo selector de fecha, mínimo hoy; avisa si pasa al lunes; confirma con la fecha final y refresca ToDo.
- [ ] Mandar mail: guarda la nota, pide indicación opcional, genera y abre Mails > Borradores con el boceto en el editor.
- [ ] Mails: vista Borradores con contador. Modo `borrador` con autoguardado; cerrar lo conserva; avisa que los adjuntos no se guardan. Estado `enviando`: "Revisá Enviados" y botón para liberar.
- [ ] ToDo: manda `TodoOp[]` por `aplicarTodos` y reaplica las pendientes sobre la respuesta. Línea "Vencidos" arriba de la semana, con tilde y borrar. Un recordatorio abre su nota al tocar su ícono.
- [ ] Celular (<768 px): árbol o nota, con botón Volver.

### Tarea 6: verificación y cierre

- [ ] `npx vitest run`, `npx tsc --noEmit`, `npx next lint`, `npx next build`.
- [ ] Navegador real con acciones simuladas en memoria: 5 niveles, formato con selección, recordatorio en ToDo, boceto en Mails.
- [ ] `/code-review`, corregir, `/simplify`, repetir las verificaciones.
