# Notas en árbol, recordatorios y bocetos de mail (/notas)

Estado: propuesto, pendiente de aprobación de Emiliano. Rama `feat/notas-arbol`.

## Problema

Las notas viven en una lista plana (Guardadas) y un único borrador (Notas). No se pueden agrupar por tema, y pasar de una nota a una tarea con fecha o a un mail exige copiar y pegar.

## Objetivos

1. Organizar notas en pestañas y subpestañas de hasta 5 niveles.
2. Desde una nota, agregar un recordatorio con fecha que aparezca ese día en ToDo.
3. Desde una nota, generar un boceto de mail redactado por IA que quede en la pestaña Mails para revisarlo y enviarlo.

Fuera de alcance: notificaciones push o por mail de recordatorios, recordatorios repetidos, notas por usuario, adjuntos en notas, buscador, arrastrar y soltar.

Inaceptable: perder una nota existente o enviar un mail sin que Emiliano toque Enviar.

## Decisiones de Emiliano (16/12/2026)

- El árbol reemplaza las pestañas Notas y Guardadas. Los datos viejos se copian, no se borran.
- El boceto lo redacta la IA.

## Enfoques

| Enfoque | A favor | En contra |
|---|---|---|
| **Tabla `notas_nodos` (elegido)** | Cada nota se guarda sola; la base valida los 5 niveles | Requiere migración |
| Un JSON en `flujo_config`, como hoy | Sin migración | Cada guardado reescribe todo el árbol y dos dispositivos se pisan |

Bocetos: **tabla propia (elegido)** frente a borradores de Gmail. La tabla reutiliza el editor y el envío actuales y no toca borradores ajenos a la app. A cambio, el boceto no se ve desde Gmail hasta enviarlo.

## Pantallas

Pestañas: `ToDo | Backlog Operaciones | Notas | Mails`

```
+-- Notas --------------+---------------------------------------------+
| [+ Nueva pestaña]     | Compras > Samsung > Negociación             |
| v Compras             | [Título]             N I S    ● Guardado    |
|   v Samsung        +  | [Agregar recordatorio] [Mandar mail]        |
|     * Negociación  +  |---------------------------------------------|
|   > Motorola       +  | texto de la nota                            |
| > Seguros          +  |                                             |
+-----------------------+---------------------------------------------+
```

- Cada nodo es a la vez pestaña y nota. El `+` crea una subpestaña y no aparece en el nivel 5.
- Menú por nodo: renombrar, mover a otra pestaña, subir, bajar, eliminar. Eliminar avisa cuántas subpestañas incluye y ofrece Deshacer.
- Guardado automático un segundo después de escribir, al cambiar de nota y al salir.
- En celular se ve el árbol o la nota, con botón para volver.
- **Agregar recordatorio:** modal con texto (la selección o el título) y fecha desde hoy. ToDo solo muestra lunes a viernes, así que sábado y domingo pasan al lunes y el modal lo avisa. El mismo modal está en ToDo.
- **Mandar mail:** indicación opcional ("pedile precio para 200 unidades"), genera el boceto y abre Mails > Borradores con el editor listo. El destinatario lo completa Emiliano. Cerrar conserva el boceto.

## Datos

`notas_nodos`: `id`, `parent_id`, `titulo`, `contenido` (HTML), `orden`, `version`, `legacy_id` (único), `eliminado_at`, `created_at`, `updated_at`.

- Un trigger rechaza más de 5 niveles y ciclos, también al mover una rama completa.
- Eliminar marca solo el nodo; sus descendientes dejan de verse por no tener un padre visible.
- `version` evita pisar cambios de otro dispositivo: si no coincide, la app avisa y no sobrescribe.

`notas_mail_borradores`: `id`, `nodo_id`, `para`, `asunto`, `cuerpo`, `estado` (`borrador`, `enviando`, `enviado`), `created_at`, `updated_at`, `enviado_at`.

RLS activo en ambas y sin políticas: solo entra el servidor con service role.

Migración de datos: cada nota guardada pasa a ser una pestaña de nivel 1 y el borrador, si tiene texto, una llamada "Borrador anterior". Se puede correr dos veces sin duplicar. `app_notas` y `app_notas_guardadas` quedan intactas como respaldo.

## Servidor

- Todas las acciones nuevas exigen permiso `operar` sobre la sección `notas`. Hoy las acciones de notas no validan permiso.
- El boceto se pide a Claude como asunto más cuerpo en texto plano. El servidor lo escapa y arma el HTML. Si la API falla, se muestra el error y la nota no cambia.
- Antes de enviar, el boceto pasa de `borrador` a `enviando` en una sola operación, para que un doble clic no mande dos mails. Si Gmail falla, vuelve a `borrador`.

## Errores existentes que hay que corregir

Los recordatorios usan `guardarTodos`, que tiene dos problemas visibles en el código:

1. **Los ToDo eliminados reaparecen.** Al guardar se mezclan por id los items de la base con los de pantalla, así que el borrado se deshace. Se agrega un registro de ids borrados.
2. **Riesgo de perder todos los ToDo.** Si falla la lectura previa, se asume que no había nada y se guarda solo lo nuevo. Debe devolver error sin escribir.

## Pruebas

- Unitarias: armado del árbol, límite de 5 niveles, mover ramas, fin de semana a lunes, fusión y borrado de ToDo, escape del boceto.
- Migración y trigger: contra un Postgres local, incluida la segunda corrida.
- Navegador: crear 5 niveles, recordatorio visible en ToDo, boceto visible en Mails. Sin enviar mails reales.

## Salida a producción

Migración primero, deploy después. Volver atrás es redeployar la versión anterior: los datos viejos siguen en su lugar, aunque lo escrito en el árbol no se vería en la pantalla vieja.
