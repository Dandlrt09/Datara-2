# Changelog

All notable changes to Datara are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.2.14] - 2026-12-30

Un defecto de la mudanza de carpeta de datos: los archivos que existían antes de moverla quedaban
fuera del alcance de la app.

### Fixed

- Después de cambiar la carpeta de datos, descargar un archivo respondía «no encontrado», y leer las
  hojas de un xlsx, generar el perfil de nuevo o exportar fallaban igual: la base guardaba la ruta
  absoluta de cada archivo y la mudanza la copiaba sin actualizarla, así que seguía apuntando a la
  carpeta anterior. Ahora la mudanza reescribe esas rutas y, antes de cambiar el puntero, comprueba
  que todo archivo que la app podía servir siga siendo alcanzable; si alguno se fuera a perder, la
  mudanza se cancela y no se toca nada. Una fila cuyos bytes ya faltaban antes se lleva con la
  instalación, para que un archivo viejo roto no impida mover la carpeta para siempre.
- Las instalaciones que ya se movieron con esa falla se reparan solas al abrir la app: una ruta que
  apunta a la carpeta vieja se reancla a la nueva cuando el archivo está ahí. No se borra, mueve ni
  copia ningún archivo.

## [0.2.13] - 2026-12-30

Los dos defectos que salieron de validar la 0.2.12 a mano.

### Fixed

- «Descargar» en la lista de Archivos no hacía nada en la app de escritorio: el enlace directo al
  archivo lo descarga el navegador, y la ventana de la app no. Ahora la app baja el archivo y lo
  guarda con el diálogo del sistema, dice dónde lo dejó, y avisa cuando no pudo guardarlo. En el
  navegador sigue funcionando igual que antes.
- El ejecutable se veía con el icono por defecto de Windows en la barra de tareas, el alt-tab y el
  explorador de archivos, porque el empaquetado no declaraba ningún icono. Ahora lleva la marca de
  Datara en siete tamaños, de 16 a 256 px: uno por cada lugar donde Windows la dibuja.

## [0.2.12] - 2026-12-30

La app prometía que la carpeta de datos se cambia desde Ajustes, y en Ajustes no había nada.
Ahora la sección existe, y mover los datos no es un cambio de puntero a ciegas.

### Added

- Ajustes muestra la carpeta de datos en uso y permite elegir otra. Al mover, la app copia la base
  (`datara.db`), su clave (`.secret_key`) y los archivos subidos; lo que acabas de escribir también
  viaja, porque antes de copiar se vuelca lo que SQLite todavía tenía pendiente en su registro.
- La copia se verifica antes de cambiar nada: la base nueva se abre, pasa `PRAGMA integrity_check`
  y el conteo de filas coincide con el original. Si algo no cuadra, el puntero no se reescribe y
  la app sigue abriendo la carpeta de antes.
- La carpeta anterior no se borra ni se toca: queda como respaldo, y la pantalla dice dónde. Si el
  destino ya contiene un `datara.db`, la operación se rechaza en vez de mezclar dos instalaciones.
- El cambio surte efecto en el arranque siguiente, y la sección lo avisa con el botón para
  reiniciar, en vez de dejar la duda de si ya está aplicado.
- Si la sección no puede leer el estado de la carpeta, lo dice con un reintento en vez de callarse:
  un servidor caído o una respuesta ilegible no se confunden con «no hay nada que mover».

## [0.2.11] - 2026-12-29

Dos hallazgos de la validación manual de la 0.2.10, más un detalle visual del arranque.

### Fixed

- La app adoptaba una carpeta de datos que ya no existía: si el puntero apuntaba a una carpeta
  borrada (un pendrive desconectado, una unidad de red caída, una carpeta de nube sin sincronizar),
  el arranque la recreaba vacía, abría una base nueva adentro y mostraba el asistente de perfil como
  si fuera una instalación nueva. Ahora no la crea, no se cae si no puede crearla, y la pantalla de
  carpeta nombra la ruta perdida antes de pedir una nueva; la elección de carpeta sigue siendo la
  única salida.
- La pantalla de confirmación de carpeta no dejaba volver: después de la advertencia de carpeta
  sincronizada, cambiar de idea exigía reiniciar con la carpeta que no se quería. Ahora ofrece
  «Elegir otra carpeta» con la ruta escrita conservada, y la re-elección surte efecto en el mismo
  arranque.
- «Continuar» prometía un paso que no daba: llevaba al mismo aviso de reinicio que el botón primario.
  Ahora solo aparece cuando no hay verbo de reinicio del escritorio, y en la app de escritorio la
  acción primaria es reiniciar.
- La animación de inicio se dibujaba sobre un panel claro propio, así que arrancar la app producía un
  destello blanco antes de la interfaz oscura y el isotipo perdía el contraste para el que fue dibujado.
  Ahora usa el fondo de la app.

## [0.2.10] - 2026-12-28

Dos defectos que aparecieron al validar la 0.2.9 a mano, los dos en el arranque.

### Fixed

- Reiniciar desde la app dejaba la ventana sin poder escribir nada: el proceso nuevo
  heredaba la dirección que publicó el anterior, el guardia CSRF seguía confiando en el
  puerto muerto y todo POST respondía `csrf_origin_rejected` mientras los GET andaban
  normalmente. El relanzamiento ya no hereda la dirección que escribió el propio shell;
  una `DATARA_APP_URL` configurada a mano sigue ganando.
- El aviso de cierre hablaba de un perfil que todavía no existía: el guardia distinguía
  «bloqueado» de «sin contraseña» pero no «sin perfil», así que cerrar durante el setup
  mostraba una alarma de seguridad por algo que nunca se creó. Ahora distingue cuatro
  estados y solo avisa cuando hay un perfil real sin contraseña.

## [0.2.9] - 2026-12-28

### Added

- La clave de rescate se puede copiar: la revelación tiene un botón «Copiar» y el
  texto es seleccionable, en vez de dejar al analista transcribiendo 43 caracteres
  a mano.
- La clave de rescate se puede reemitir: `POST /api/auth/local-profile/rotate-rescue`
  pide la contraseña actual y acuña una nueva, retirando la anterior, para que el
  dueño con sesión abierta no dependa de un secreto que nunca llegó a copiar.
- El build de escritorio usa los diálogos del sistema: elegir la carpeta de datos y
  guardar un archivo ya no dependen de tipear una ruta ni de una descarga que el
  webview no hace. Exportar la cuenta, la tabla a CSV, el gráfico a PNG y el
  análisis a Markdown escriben en el destino que el analista elige.
- Donde la app pedía cerrar y volver a abrir hay un botón que reinicia el proceso.

### Changed

- «Bloqueo del perfil» deja de ser una página de texto: muestra el estado, lleva al
  cambio de contraseña y permite generar una clave de rescate nueva.
- El aviso de cierre nombra el riesgo que queda —quien llegue al paso del bloqueo
  puede terminar el setup y quedarse con el perfil— en lugar de afirmar que
  cualquiera entra directo a los datos, y con un reinicio pendiente propone reiniciar
  en vez de poner una contraseña que no se aplicaría.
- El arranque se cuenta como pasa: una sola escalera (Perfil → Bloqueo → Proveedor)
  y la carpeta de datos deja de llamarse «Paso 2 de 3» para presentarse como la
  decisión previa al asistente, que es lo que el reinicio ya delataba.

### Fixed

- Guardar sobre un archivo existente ya no lo trunca si la escritura falla: los bytes
  van a un temporal en el mismo directorio y se renombran al final.
- Un reinicio que el shell no confirma deja el botón bloqueado, así un reintento no
  arranca una segunda instancia sobre la misma base de datos.
- El relanzamiento conserva la ventana si el proceso hijo murió al arrancar, en vez
  de dejar al analista sin aplicación.
- La exportación de la cuenta rechaza lo que supera 32 MiB con un mensaje que dice
  dónde está la carpeta de datos, en vez de arriesgar la memoria del webview.
- El formulario de la clave de rescate no gasta un intento con la contraseña vacía y
  explica por qué; el de guardar una tabla informa la falla del puente en lugar de
  quedarse callado.

## [0.2.8] - 2026-12-21

### Added

- La entrada local completa en una familia de pantallas: bienvenida, crear cuenta,
  revisa tu correo, recuperar y elección de la carpeta de datos, con el cromo de la
  cabina oscura (`.d-entry*`, `.d-wall*`).
- Elegir dónde viven los datos es una decisión del primer arranque: el puntero de
  una línea que el store lee al abrir, una prueba de escritura antes de decidir y
  un aviso cuando la carpeta la sincroniza un cliente de nube (se informa, no se
  rechaza).
- El bloqueo del perfil local deja de ser opcional y lo cobra el servidor: sin
  contraseña, las rutas de datos responden 403 con el código `lock_required`. El
  muro ya no ofrece «Ahora no» y sus tests exigen su ausencia.
- La clave de rescate tiene contador visible: «Van N de M intentos» antes de
  escribir, lo que queda después de un fallo, y un freno en la apertura del perfil
  y en el rescate.

### Changed

- Los fallos de la carpeta de datos se nombran por código (`path_missing` y
  `path_not_writable`) y la pantalla decide por ese código, no por el texto del
  servidor: se fue el último regex sobre la prosa.
- Los diálogos de editar nombre y cambiar contraseña usan la familia compartida
  `.d-dialog*` y entraron al guardia de superficies: dejaron de ser islas claras
  dentro de un perfil oscuro.
- El freno del rescate se cobra por quien llama y por perfil, y un rescate exitoso
  lo limpia: un tercero ya no puede gastar los intentos del analista y dejarlo
  afuera con la contraseña correcta.

### Removed

- El endpoint `POST /api/auth/local-profile/lock-step/decline` y su método del
  store: con el bloqueo obligatorio no abría nada.

### Fixed

- El pie del estado «no existe» del selector de carpeta decía que Datara había
  creado la carpeta, justo en el estado donde la creación falla.

## [0.2.7] - 2026-12-18

### Added

- El onboarding de análisis es una hoja dentro del chat y no un modal: un riel de
  cuatro pasos (empieza, sube tu archivo, qué quieres saber, todo listo), el
  cuerpo con `Paso N de 4` y un pie que no se mueve. El paso 3 acepta pregunta
  libre además de las sugerencias, guarda un solo valor y muestra lo que se
  escribirá en el chat.
- El tour de primer arranque es un riel de siete paradas. La primera es una
  bienvenida que dice qué es Datara y qué hace, y no navega a ningún lado: el
  recorrido empieza a caminar las pestañas desde la segunda. Cada parada trae su
  línea corta, y la de Perfil enciende un anillo sobre el bloque de usuario, que
  no está en el menú.

### Changed

- `Omitir` reemplaza a `Saltar` en el tour: la misma palabra que ya usa la hoja
  de análisis. El paso de cierre sigue diciendo `Terminar`, porque nombra su
  destino real, el asistente de proveedor.
- Las filas del riel del tour se pueden pulsar: la parada elegida queda actual y
  navega a su pantalla, así la fila, el contador `Primera vez · paso N de 7` y lo
  que se ve nunca se contradicen.
- La tarjeta flotante del tour, con su código de medición y su spotlight, se fue
  con el rediseño; el scrim ahora cubre solo el contenido y la barra lateral
  queda legible.

### Fixed

- `Atrás` en el paso 2 de la hoja aborta la subida en vuelo, y una carga que
  resuelve tarde ya no te devuelve al paso 3 desde donde estabas.
- Una pregunta escrita a mano que coincide exactamente con una sugerencia ya no
  se borra del campo: el origen del valor es explícito y sobrevive a volver
  atrás, y una sugerencia solo se marca cuando se la pulsó.
- Un perfil que falla dice `No pudimos leer el perfil` y ofrece `Reintentar`, en
  el riel y en el resumen del paso 4, en vez de quedar en silencio. El perfil se
  pide por archivo, así que un archivo nuevo no hereda los conteos del anterior.

## [0.2.6] - 2026-12-15

### Added

- La sección de perfil es una consola: una franja con el estado real (bloqueo,
  sesiones activas y consumo del mes), un índice de ocho secciones y una sola
  sección montada a la vez, todo con los tokens del sistema.
- Consumo muestra la serie de doce meses que devuelve la API, con desplegable y
  barras clicables para elegir el mes, tokens de entrada y salida separados, y
  comparación contra el mes anterior calculada al dibujar.
- En modo local el perfil se crea sin correo, y el login de correo dejó de ser una
  ruta: las pantallas de correo rebotan a la pantalla de inicio.

### Changed

- Preferencias muestra los cuatro ajustes que existen, dice cuál llega al modelo y
  calcula la vista previa en vez de mostrarla escrita.
- Bitácora: los cinco totales del mes, uno por campo real, y los últimos
  movimientos con los tres tipos que la API devuelve.
- Exportar mi cuenta es una sola acción: un `.zip`, sin elegir formato ni esperar
  una preparación.
- Eliminar cuenta y la pantalla de bloqueo por borrado están repintadas, y el
  aviso dice la verdad: una vez programado, el perfil no se abre y la cancelación
  no se hace desde ahí.
- La consola del perfil queda centrada en pantallas anchas.
- El bloqueo del perfil dice que no tiene interruptor para apagarlo, y la
  contraseña mínima que se pide es la que el producto valida.

### Fixed

- El alta del perfil local ya no queda esperando un redirect al login cuando la
  base trae cuentas de correo: antes la pantalla giraba indefinidamente.
- Con un solo mes de historial, Consumo no dibuja un gráfico de una sola barra ni
  repite "sin comparación" en cada campo.
- Un mes sin precio conocido dice "costo no disponible" en vez de una suma
  parcial.


## [0.2.5] - 2026-12-11

### Added

- Ajustes en la dirección A: una columna de 720px con proveedor, credenciales y
  modelo como tarjetas numeradas que muestran el valor que tienen hoy, y una
  barra de guardado fija con el estado junto a la acción que lo produce.
- `POST /api/settings/probe`: la prueba de conexión gasta un token del modelo
  configurado. Antes era un listado de modelos, y el de OpenRouter es público,
  así que cualquier clave terminaba en "Guardado · Conectado".
- La primera configuración es su pantalla propia (`/app/setup`), con una pregunta
  por pantalla, barra de progreso de cuatro segmentos y los proveedores como
  tarjetas con el motivo para elegirlos.
- El aviso de versión nueva vive en el shell: aparece al iniciar en cualquier
  pantalla y se descarta por versión, así la próxima release vuelve a avisar.

### Changed

- Un guardado que lleva una credencial nueva se prueba antes de escribirla. Si el
  proveedor la rechaza no se guarda nada y la configuración anterior queda
  intacta; "Guardar de todas formas" sigue disponible para configurar un servidor
  local que todavía no está corriendo.
- La clave de un proveedor compatible es opcional: el campo se muestra sin
  asterisco y el paso no bloquea. Antes se exigía una clave que su propia guía
  mandaba dejar vacía.
- El resultado del asistente distingue "guardado, pero falló la conexión" de "no se
  guardó nada", y ofrece volver a las credenciales.
- El aviso de actualización está repintado con los tokens del sistema.

### Fixed

- La prueba de conexión usaba el modelo guardado aunque perteneciera a otro
  proveedor: al cambiar a Groq se pedía un modelo de OpenRouter y el proveedor
  respondía 404.
- El campo de clave ya no aconseja dejar vacío cuando la clave guardada es de otro
  proveedor.
- Los rechazos de credencial (401/403) y los modelos desconocidos (404) responden
  en español en vez del texto crudo del SDK.

## [0.2.4] - 2026-12-10

### Added

- The Historial screen is a list plus a detail card: files, rows, columns, the
  created date, the origin chat and a real preview of the stored messages, so an
  analysis can be judged without opening it. The heading says Historial and the
  section says chat, never conversation.

### Changed

- The shell is responsive. At 1024px and up nothing changes; between 768 and
  1023px the sidebar becomes the 64px icon rail; below 768px navigation is an
  off-canvas drawer under a 56px top bar.
- Chat is full-bleed. The 24px frame that showed as black bands around the chat
  now applies only to Archivos, Historial and Ajustes, and below 1024px the chat
  list is an overlay drawer under the chat header, so opening it never reflows
  the conversation.

### Fixed

- Each drawer closes when its own layout asks: navigating, selecting a session or
  leaving its breakpoint no longer leaves an overlay covering the screen, and
  Escape closes the drawer that owns the focus instead of two layers at once.
- The chat list no longer stays open over the conversation a selected session
  just opened, and the chat header no longer renders an empty heading.

## [0.2.3] - 2026-12-09

### Fixed

- The Archivos session filter is a native dropdown again: `Todas` first and
  selected, then one option per session. Choosing a session shows only that
  group, already expanded, and hides `Ocultar todo`; `Todas` restores every group
  with the most recent one open. The unreviewed text search is gone.
- Clicking the upload destination inside the dropzone no longer opens the OS file
  picker, so the destination is usable again. The rest of the dropzone still opens
  the picker, and the zero-session `Crear un chat` action carries the same guard.

## [0.2.2] - 2026-12-09

### Changed

- Repainted the Files screen onto Dark Cockpit: a fixed table grid, a six-lane
  actions cell with Hojas, Perfil and Renombrar moved into the shared row menu,
  the exposure meter fused to the privacy select, and the format and dropzone
  icons.
- The `Tamaño` cell now measures each file against the upload limit the server
  resolves and writes that limit next to the size; `GET` and `PUT /api/settings`
  expose `max_upload_bytes`. A limit that is absent or non-positive reads as
  unknown, never as the 100 MB default.
- Grouped the file list by chat session behind collapsible headers with an exact
  file count, with its own tool row (`Ver sesión:` search plus a conditional
  `Ocultar todo`) and the upload destination inside the dropzone. Each group
  paginates on its own real `has_more`.

### Fixed

- The `Tamaño` cell stayed a table cell, so a row grown by an open Perfil or
  Hojas panel no longer shows the page background as a black band under it.
- New sessions are named in neutral Spanish (`Chat nuevo`) instead of the English
  `New chat`, including in the new session group headers.

## [0.2.1] - 2026-12-04

### Fixed

- The type scale's `line-height` carries its unit. In CSS a bare number means a
  multiple of the font size, not pixels, so the repainted dialogs rendered one
  line of copy per screen; tests now pin the unit.

## [0.2.0] - 2026-12-04

### Added

- Dark Cockpit design tokens and a motion layer that collapses under
  `prefers-reduced-motion`, the foundation for the repaint.

### Changed

- Repainted the chat: the sessions sidebar, one per-row actions menu
  (rename/delete) instead of always-visible controls, a composer trigger, and a
  labelled streaming status instead of a bare `...`.
- Collapsed the executed-code block behind a toggle and gave table and chart
  artifacts an `Expandir` dialog.
- Repainted the surfaces that open from the chat — the privacy panel,
  save-analysis dialog, sheet picker and crossing panel — and themed the artifact
  table and the Plotly charts.
- Named the app shell's screens and the guided tour in Spanish.

### Fixed

- The streaming status and the assistant message no longer render side by side
  when an artifact arrives before the first token, and the artifact dialog always
  has an accessible name.
- The delete confirmation stays open through a failed request and shows the
  failure inside the dialog.
- The privacy panel no longer asserts a session level — or offers the outgoing
  summary — while its first read is loading, failed or offline.
