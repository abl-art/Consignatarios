# Notas en árbol, recordatorios y bocetos de mail (/notas)

Estado: aprobado por Emiliano el 16/12/2026. Rama `feat/notas-arbol`.

## Problema

Las notas viven en una lista plana (Guardadas) y un único borrador (Notas). No se pueden agrupar por tema, y pasar de una nota a una tarea con fecha o a un mail exige copiar y pegar.

## Objetivos

1. Organizar notas en pestañas y subpestañas de hasta 5 niveles.
2. Desde una nota, agregar un recordatorio con fecha que aparezca ese día en ToDo.
3. Desde una nota, generar un boceto de mail redactado por IA que quede en la pestaña Mails para revisarlo y enviarlo.

Fuera de alcance: notificaciones push o por mail de recordatorios, recordatorios repetidos, notas por usuario, adjuntos en notas, buscador, arrastrar y soltar, reordenar a mano (las pestañas nuevas van al final).

Inaceptable: perder una nota existente o enviar un mail sin que Emiliano toque Enviar.

## Decisiones de Emiliano (16/12/2026)

- El árbol reemplaza las pestañas Notas y Guardadas. Los datos viejos se copian, no se borran.
- El boceto lo redacta la IA.

## Enfoques

| Enfoque | A favor | En contra |
|---|---|---|
| **Tabla `notas_nodos` (elegido)** | Cada nota se guarda sola; la base valida los 5 niveles | Requiere migración |
| Un JSON en `flujo_config`, como hoy | Sin migración | Cada guardado reescribe todo el árbol y dos dispositivos se pisan |

Bocetos: **tabla propia (elegido)** frente a borradores de Gmail. La tabla reutiliza el editor y el envío actuales y permite autoguardar sin depender de Gmail. A cambio, el boceto no se ve desde Gmail hasta enviarlo y no conserva adjuntos: se agregan al momento de enviar.

## Pantallas

Pestañas: `ToDo | Backlog Operaciones | Notas | Mails`

```
+-- Notas --------------+---------------------------------------------+
| [+ Nueva pestaña]     | Compras > Samsung > Negociación             |
| v Compras             | [Título]             N I S •  ● Guardado    |
|   v Samsung        +  | [Agregar recordatorio] [Mandar mail]        |
|     * Negociación  +  |---------------------------------------------|
|   > Motorola       +  | texto de la nota                            |
| > Seguros          +  |                                             |
+-----------------------+---------------------------------------------+
```

- Cada nodo es a la vez pestaña y nota. El `+` crea una subpestaña y no aparece en el nivel 5.
- Menú por nodo: renombrar, mover a otra pestaña, eliminar. Eliminar avisa cuántas subpestañas incluye y ofrece Deshacer.
- Guardado automático un segundo después de escribir, al cambiar de nota y al salir.
- **Formato:** negrita, cursiva, subrayado y viñetas. Hoy los botones fallan porque al hacer clic el editor pierde la selección; se corrige y cada botón queda marcado cuando el formato está activo. Las viñetas necesitan estilo propio porque Tailwind las oculta.
- En celular se ve el árbol o la nota, con botón para volver.
- **Agregar recordatorio:** solo se elige la fecha, desde hoy. El texto es la ruta de la nota en el árbol: `Compras > Samsung > Negociación`. ToDo solo muestra lunes a viernes, así que sábado y domingo pasan al lunes y el selector lo avisa. ToDo se refresca al crearlo.
- **Vencidos:** un recordatorio sin tildar de días anteriores se ve en una línea "Vencidos" arriba de ToDo. Solo recordatorios, no tareas viejas.
- **Mandar mail:** indicación opcional ("pedile precio para 200 unidades"), genera el boceto y abre Mails > Borradores con el editor listo. El destinatario lo completa Emiliano. Cerrar conserva el boceto. El editor de Mails suma un modo `borrador` con autoguardado.

## Datos

`notas_nodos`: `id`, `parent_id`, `titulo`, `contenido` (HTML), `orden`, `version`, `legacy_id` (único), `legacy_hash` (huella de la nota vieja, para detectar conflictos al copiar), `eliminado_at`, `created_at`, `updated_at`.

- Un trigger rechaza más de 5 niveles y ciclos, también al mover una rama completa.
- Eliminar marca solo el nodo; sus descendientes dejan de verse por no tener un padre visible.
- `version` evita pisar cambios de otro dispositivo: si no coincide, el texto local se guarda como una nota copia al lado y la app avisa.

`notas_mail_borradores`: `id`, `nodo_id`, `para`, `asunto`, `cuerpo`, `estado` (`borrador`, `enviando`, `enviado`), `created_at`, `updated_at`, `enviado_at`.

RLS activo en ambas y sin políticas: solo entra el servidor con service role.

Migración de datos: cada nota guardada pasa a ser una pestaña de nivel 1 y el borrador, si tiene texto, una llamada "Borrador anterior". Se corre antes del deploy y otra vez después, para traer lo escrito entre medio: la segunda corrida agrega lo que falta y actualiza solo los nodos sin editar (`version` inicial). Si una nota cambió en los dos lados, la lista sin tocarla. Pueden volver notas que Emiliano creía eliminadas, porque Guardadas tiene el mismo error de borrado que ToDo. `app_notas` y `app_notas_guardadas` quedan intactas como respaldo.

## Servidor

- Las acciones de notas, mails y backlog que se usan desde /notas, nuevas y existentes, validan permiso sobre la sección `notas`: `ver` para leer y `operar` para escribir. Hoy no validan nada; solo la página está protegida. Los usos internos sin usuario (crons) no pasan por ese control.
- El HTML de las notas se sanea en el servidor con una lista blanca de etiquetas.
- Cada nota tiene su cola de guardado, que sobrevive a un corte de red. Si queda texto sin guardar, se ofrece recuperarlo al reabrir.
- El boceto se pide a Claude como asunto más cuerpo en texto plano. El servidor lo escapa y arma el HTML. Si la API falla, se muestra el error y la nota no cambia.
- Antes de enviar, el boceto pasa de `borrador` a `enviando` en una sola operación, para que un doble clic no mande dos mails. Vuelve a `borrador` solo si Gmail lo rechazó (4xx) o no se llegó a llamar. Ante un corte o un 5xx pudo haber salido: queda en `enviando`, con el aviso "Revisá Enviados" y un botón para liberarlo.

## Errores existentes que hay que corregir

Confirmados leyendo el código (revisión del agente arquitecto):

1. **Los ToDo eliminados reaparecen.** Al guardar se mezclan por id los items de la base con los de pantalla, y el borrado se deshace.
2. **Riesgo de perder ToDo.** Si falla la lectura previa, se asume que no había nada y se guarda solo lo nuevo. Pasa en `guardarTodos` y en otros cinco lugares: backlog, CRM de terceros y tres de lista de precios.

Solución: un único helper `modificarTodos(fn)` que no escribe si la lectura falló y reintenta si otro guardó en el medio (compara `updated_at`). Lo usan los seis lugares. La pantalla manda operaciones (agregar, cambiar, borrar) en vez de su estado completo. "Hoy" se calcula con hora argentina: hoy usa UTC y después de las 21 cae en el día siguiente.

## Pruebas

- Unitarias: armado del árbol, límite de 5 niveles, mover ramas, fin de semana a lunes, ToDo (borrado, lectura fallida, guardado simultáneo), permisos, saneado de HTML, estados de envío.
- Migración y trigger: contra un Postgres local, incluida la segunda corrida.
- Navegador: crear 5 niveles, recordatorio visible en ToDo, boceto visible en Mails. Sin enviar mails reales.

## Salida a producción

Migración, deploy y segunda corrida de la copia. Volver atrás es redeployar la versión anterior: los datos viejos siguen en su lugar, aunque lo escrito en el árbol no se vería en la pantalla vieja.
