# Bandait: la canción con cuatro modos (Escribir, Componer, Grabar, Ensayar)

Fecha: 2026-12-30. Estado: APROBADO por Daniel Castañeda. Agente: Claude Opus 5.6. Alcance: diseño y fases; no describe código ya construido.

## Contexto

Daniel Castañeda quiere que Bandait sirva para ensayar, grabar, componer y escribir de forma fluida, con ayuda de la IA dentro de la plataforma. Tres causas a la vez, según él: **continuidad, calidad de la IA y complejidad**. La respuesta debe ser simple, conectada y de calidad.

Evidencia (30 de diciembre de 2026):

- **Las ideas se quedan quietas.** "Materia elástica" (200 s) e "Idea rápida" (223 s) se grabaron el 25 de diciembre y siguen con una sola pista, sin secciones. "Tibio - maqueta" está vacía.
- **La IA para componer casi no se usa.** En diciembre, `chat` gastó USD 0,02 y `compose` no registra gasto.
- **La letra es el mayor vacío.** Se edita en un formulario por secciones (`SongEditorModal.tsx`), sin oír la canción, y `STUDIO_V2.md` 4.3.2 prohíbe enviarla a la IA.
- **La base existe.** Ya hay ficha (`SongDetail.tsx`), barra de saltos (`SongUniverseBar.tsx`), puente canción-sesión (`songStudioBridge.ts`), versiones con comparación A/B (`studioVcs.ts`) y un campo `stage` que hoy solo usa la sincronización con Releven.

**Resultado esperado:** abrir una canción, entrar por cualquier modo y seguir en otro sin buscarla, copiar datos ni perder lo hecho.

## Usuarios y alcance

Daniel y los otros dos integrantes de [SIC], con celular, portátil y una tablet que empieza a usarse. Todo se guarda por banda, así que abrirlo a otras no exige rehacerlo.

## Principios

1. **La canción es el centro y ningún paso es obligatorio.** Se puede llegar con la letra terminada, con un audio o solo a ensayar.
2. **Una acción principal por modo.** Lo frecuente queda a la vista; lo demás, en menús, desplegables, paneles y la paleta `Ctrl+K`. El Estudio completo queda a un clic.
3. **El contexto viaja.** Tono, tempo, sección, posición y bucle se conservan al cambiar de modo, y el audio no se corta.
4. **La IA propone y la persona acepta.** Nada cambia el original sin aceptarlo, y el costo se muestra antes.
5. **Restar antes de sumar.** Se reutilizan los motores actuales; no hay un segundo reproductor ni un segundo editor de audio.

## Mapa de funcionalidades

| Modo | Acción principal | Ya existe y se reutiliza | Falta |
|---|---|---|---|
| **Escribir** | Escribir con la canción sonando | ChordPro por sección, versiones, detección de acordes | Editor continuo; versos sueltos; sílabas y rimas; coescritora; notas de voz junto al verso |
| **Componer** | Pedir una idea | `compose` (MIDI), `generate`, `brief`, `chat`, versiones | Un solo botón "Proponer" con cuatro salidas; propuestas de estructura; comparación A/B a ciegas |
| **Grabar** | Un botón de grabar | Grabador, tomas, `swipeCompTakeRange`, afinador, idea rápida | Vista simple; idea ligada a su canción; siguiente paso sugerido |
| **Ensayar** | Tocar | Stems, velocidad, tono, bucles, rampa, "Sin mi parte", prompter, setlist | Una sola pantalla; preparación automática; conteo y metrónomo sobre los stems; tablet |

**Cabecera común:** título, tono, tempo, etapa, selector de modo, reproductor y un menú "Más" (Estudio completo, setlists, versiones, exportar, Releven).

**Entradas:** elegir una canción, escribir, grabar una idea o soltar un audio. Una idea sin canción crea una en etapa "idea", con título provisional.

## Diseño por pieza

### Escribir (nuevo)

- Hoja continua con las secciones como separadores. `sections[].chordpro` sigue siendo la única fuente de la letra.
- **Versos sueltos:** un cajón para lo que aún no tiene lugar; se arrastra a una sección.
- **Coescritora:** se elige un verso o una sección y propone **3 opciones**, con una línea sobre la intención de cada una. También puede "decirlo de otra forma", "seguir desde aquí" o "señalar clichés".
- **Propositiva:** al activar "Acompáñame", la IA lee la letra al terminar un verso o tras una pausa de 3,5 s, con 8 s como mínimo entre lecturas y nunca dos veces sobre el mismo texto. Resume qué está pasando en la canción y propone hasta 3 movimientos distintos: seguir, cambiar un verso, cambiar la estructura (se abre en Componer) o hacer una pregunta (va a la nota de intención). Nada entra sin aceptarlo; lo descartado no se vuelve a proponer. La persona elige entre "solo si pido", "una idea" y "varias ideas". En la fase 1 usa el mismo permiso de letras y necesita un tope de gasto propio, porque se dispara sola.
- **Medida cantable:** sílabas por verso, comparadas con la sección hermana. Se calcula en el equipo, sin IA.
- **Contexto de la IA:** la canción completa, la nota de intención y las canciones de referencia que elija la banda.
- **Permiso:** interruptor por banda, apagado por defecto, que solo cambia quien la administra. El Worker lo comprueba; no basta con ocultar el botón. Las letras no quedan en registros ni en git.

### Componer

Un botón "Proponer" con cuatro salidas seleccionables:

1. **Banda sobre mi toma:** `accompany` con Lyria 4, que escucha la grabación y devuelve dos versiones con batería y bajo separados. Lo construye la sesión `plan_urit_releven` (`URiT/docs/plans/2026-12-30_plan-accompany-lyria4.md`); aquí solo se integra.
2. **Partes MIDI editables:** `compose`.
3. **Boceto de audio completo:** `brief` + `generate`.
4. **Arreglo y estructura (nuevo):** lee letra, secciones, acordes y mediciones, y propone cambios de una lista cerrada: acortar, quitar, repetir, mover, silencio antes de una entrada, o vaciar y llenar instrumentos.

Cada propuesta de estructura llega como **versión aparte**, dice qué busca mejorar y se acepta completa o por partes. Requiere una operación nueva para cortar, mover o repetir un rango de compases en todas las pistas, que hoy no existe en `sessionOps.ts`.

### ¿La canción mejora?

Cuatro elementos combinados, como pidió Daniel:

1. **Propósito.** Se elige por canción: contar algo, golpear en vivo, bailar, hipnotizar o cantar en coro. Define qué señales pesan.
2. **Qué cambió.** Señales medidas en el equipo antes y después:

| Señal | Qué indica | De dónde sale |
|---|---|---|
| Arco de energía | Si la canción crece, respira y llega a algún lado | Volumen y densidad por sección |
| Contraste | Si el coro se distingue de la estrofa | Volumen, registro y timbre entre secciones |
| Repetición y novedad | Si hay gancho sin cansar | Parecido entre secciones |
| Tiempo al primer gancho | Cuánto espera quien escucha | Marcas de sección |
| Coherencia armónica | Si los acordes sostienen el tono, o la salida es a propósito | Acordes y croma |
| Pulso y bailabilidad | Claridad y firmeza del ritmo | Detección de tempo y ataques |
| Cantabilidad | Si la letra cabe en la melodía | Sílabas y rango de voz |
| Parecido con la banda | Si está dentro de su rango habitual | Esencia sonora de [SIC] |

3. **Oído a ciegas.** A y B al mismo volumen, en orden aleatorio, con voto y motivo por integrante. Se admite "ninguna".
4. **Puntaje orientativo.** Resume las señales según el propósito. Se muestra **después de votar**, como diferencia entre versiones y con su explicación; nunca como nota absoluta.

**Regla:** si el puntaje y el voto se contradicen, gana el voto y se guarda el desacuerdo. Con 10 comparaciones se revisa cuánto acierta el puntaje; si acierta menos de 6 de 10, se ajusta o se oculta (umbral inicial, supuesto).

Los evaluadores externos como SongEval quedan como experimento posterior: un estudio encontró que sobrevaloran el pop y subestiman otros géneros. Su licencia y costo están sin verificar.

### Esencia de la banda

Una ficha por banda, editable y visible: canciones de referencia, rasgos medidos (tempo, tono, balance, dinámica), rasgos de escritura, y qué evitar. La usan la coescritora, `brief`, `generate`, `compose` y `chat`. La identidad se puede traer de Releven. Es contexto para la IA, no un modelo entrenado, y así se explica en pantalla.

### Grabar

Entrada, nivel, conteo y un botón. Al terminar: escuchar, repetir, ponerle letra, pedirle banda o ensayarla. El afinador, las tomas y la limpieza de voz van en "Más".

### Ensayar

- **Una pantalla:** letra y acordes al centro, secciones arriba, transporte abajo; mezcla, velocidad, tono y bucle en controles desplegables.
- **Preparación automática:** al soltar un audio se encadenan separación, tempo, tono, acordes, secciones y letra como borrador, con una sola confirmación de costo.
- **Bucles y conteo:** repetir una sección con un toque, con metrónomo y conteo alineados al compás.
- La referencia de YouTube para covers (rama `feat/covers-youtube-ref`) vive aquí.

## Fases

Cada fase se puede usar por sí sola y termina en un PR que fusiona Daniel.

| Fase | Entrega | Tamaño | Depende de |
|---|---|---|---|
| **0. Validar** | Documento en el repo; prueba manual de Humo en el Estudio; maqueta HTML en celular, tablet y portátil | S | Aprobación de este plan |
| **1. Cuatro modos + Escribir** | Selector de modo que integra Ensayo y Estudio actuales; modo Escribir completo; permiso de letras; ficha de esencia básica; ideas ligadas a canciones | L | Maqueta aprobada; rama de covers fusionada |
| **2. Ensayar pulido** | Una pantalla, preparación automática, conteo y metrónomo, tablet | L | Fase 1 |
| **3. Componer** | "Proponer" con cuatro salidas, propuestas de estructura, A/B a ciegas, señales y puntaje | XL, en dos PR | Fase 1; Lyria 4 en producción |
| **4. Grabar simple** | Vista de un botón y siguiente paso sugerido | M | Fase 1 |

En la fase 1 **no se retira nada**: las vistas actuales siguen en el menú y todas las funciones quedan accesibles. Después de probar la fase 1 se decide el orden de las fases 2 a 4.

### Fase 0, en orden

1. Llevar este diseño a `docs/PLAN_CANCION_CUATRO_MODOS.md`, desde `origin/main` y en un worktree propio. No tocar el `DEVLOG.md` sin confirmar del repo principal.
2. Daniel crea la sesión vacía "Humo: segundo tema". Se montan los seis fragmentos ya preparados y él lanza las pruebas (unos USD 0,50). Resultado: saber si las referencias de [SIC] se notan frente a un clip sin ellas.
3. Maqueta HTML de los cuatro modos y de Escribir a 390, 1180 y 1440 px, con las skills `design-taste-apps` y `ux-ui-plus`. Se itera hasta que Daniel la apruebe.

### Fase 1, en orden

1. **Contrato primero:** `WORKSPACE_V2.md` (intención, versos sueltos, propósito, esencia, permiso de letras) y `STUDIO_V2.md` (trabajo nuevo `write`), con sus fixtures. Campos opcionales; el líder conserva los que no conoce.
2. **Lógica pura con pruebas:** conversión entre hoja continua y `sections`, sin pérdida; conteo de sílabas en español; versos sueltos.
3. **Worker:** trabajo `write` por URiT IA, permiso comprobado en el servidor, tope de gasto y cero letra en eventos.
4. **Hub:** contenedor de canción con cuatro modos, sobre `GlobalAudioProvider`; Escribir; ficha de esencia; idea rápida ligada a la canción.
5. **Cierre:** `radio-de-impacto`, entrada en `DEVLOG.md`, reindexar el grafo y PR.

## Archivos principales

- **Contratos:** `bandait-protocol/WORKSPACE_V2.md`, `STUDIO_V2.md`, `fixtures/`.
- **Hub** (`bandait-leader-web/src/`): `App.tsx`, `components/shell/hubViews.ts`, `components/SongUniverseBar.tsx`, `components/song/SongDetail.tsx`, `components/widgets/MobileWidgetTray.tsx`, `types/hub.ts`; nuevos en `components/songspace/` y `services/writing/`.
- **Reutilizar sin duplicar:** `services/chordpro.ts`, `services/studio/songStudioBridge.ts`, `studioVcs.ts`, `dspMath.ts`, `services/stemPractice.ts`, `views/RehearsalHubView.tsx`, `views/StudioHubView.tsx`.
- **Worker** (`bandait-stems-worker/src/`): `studioV2.ts`, `studioJobs.ts`, `providers/urit.ts`.

## Interfaz

- Selector de modo segmentado; en el celular, fijo abajo. En tablet, controles de al menos 44 px.
- **Se usan:** fundido entre modos, elemento compartido de la lista a la canción, ampliación al pasar el cursor en los controles, y desenfoque del fondo en paneles. Todo respeta `prefers-reduced-motion`.
- **No se usan:** parallax, tipografía cinética, 3D, despieces, scrollytelling, acordeones o galerías de imágenes, partículas, ondas ni navegación jugable. Es una pantalla de trabajo y distraen o cuestan rendimiento.
- Cero emojis; temas y acento actuales.

## Fuera de alcance

- Entrenar un modelo propio o clonar la voz de alguien.
- Descargar audio de YouTube o Spotify.
- Cambios en el líder de escritorio y en el camino del metrónomo en vivo.
- Bienvenida, planes y soporte para bandas externas.
- Fundir Releven y Bandait: se mantiene el puente actual.

## Riesgos

- **Sumar otra capa a algo complejo.** Se mide con el criterio de terminado; si no baja la cantidad de pasos, se corrige antes de la fase 2.
- **Letra perdida al convertir.** Pruebas de ida y vuelta, y versión automática antes de guardar.
- **Dos personas editando la misma letra.** El aviso de conflicto entra en la fase 1; la edición simultánea, no.
- **IA genérica.** Fase 0 lo comprueba en música; en letra, se registra cuántas opciones se aceptan.
- **Choque con otras sesiones.** Covers toca `WORKSPACE_V2.md`, `hub.ts` y Ensayo; Lyria 4 toca `STUDIO_V2.md` y el Worker. La fase 1 parte después de fusionar covers y se avisa antes de editar contratos.

## Verificación

- **Lógica:** `npm run lint`, `npm run verify:logic` y `npm run build` en el Hub, con guiones nuevos para letra y sílabas; `npm test` y `npx tsc --noEmit` en el Worker, con proveedores simulados.
- **Permiso:** una prueba demuestra que, con el interruptor apagado, el Worker rechaza la petición y ninguna letra sale ni queda en los eventos.
- **Playwright** a 390, 1180 y 1440 px: entrar por cada modo, cambiar sin cortar el audio, escribir, recargar y encontrar lo mismo.
- **No regresión:** suites actuales de Ensayo, Estudio, tablet y sincronización con Releven.

**Terminado, fase 1:**

- Daniel termina la letra del segundo tema de Humo dentro de Bandait, sin copiar texto desde otra herramienta.
- "Materia elástica" pasa de grabación a canción con secciones y letra.
- De abrir Bandait a escribir o grabar hay como máximo dos toques.
- Otro integrante de [SIC] abre la misma canción en su equipo y la ensaya.

## Alternativas descartadas

- **Solo conectar las vistas actuales** (editor de letra y botones de siguiente paso): sale antes, pero deja la sensación de muchas pantallas.
- **Una app de ideas aparte:** muy simple, pero suma otra herramienta y otra sincronización.

## Decisión de efectos (maqueta, 2026-12-30)

| Efecto | Se usa | Dónde y por qué |
|---|---|---|
| Fundido | sí | Cambio de modo, de pestaña y de resultado |
| Elemento compartido | sí | El título viaja de la lista a la canción; la cinta de secciones queda fija entre modos |
| Ampliación al pasar | sí | Íconos del selector de modo y de la barra, igual con teclado |
| Desenfoque que guía | sí | Fondo de los paneles, con alternativa sólida |
| Parallax, tipografía cinética, 3D, despiece, scrollytelling | no | Pantalla de trabajo: retrasan la tarea |
| Acordeón de imágenes, galería curva, navegación jugable | no | No hay imágenes que mostrar y la navegación debe ser inmediata |
| Partículas, agua u ondas | no | Cuestan rendimiento mientras suena el audio |

Con movimiento reducido no hay viajes ni escalas.

## Preguntas abiertas

- Costo real de cada pedido de letra. La maqueta usa USD 0,05, la tarifa de `STUDIO_RATE_ASSIST_USD`; falta medirlo.
- Orden de las fases 2 a 4, que se decide después de usar la fase 1.

## Decisiones

| Decisión | Quién |
|---|---|
| Se puede empezar desde cualquier punto | Daniel Castañeda |
| La canción con cuatro modos, no una app aparte ni solo conectar vistas | Daniel Castañeda |
| Letras a Gemini por URiT, con interruptor por banda | Daniel Castañeda |
| Coescritora por partes | Daniel Castañeda |
| Las tres salidas musicales, seleccionables, más arreglos y estructura | Daniel Castañeda |
| Propósito, cambios, oído ciego y puntaje juntos | Daniel Castañeda |
| Propuestas como versión aparte | Daniel Castañeda |
| Primera entrega: cuatro modos y Escribir, sin perder lo demás; para [SIC] | Daniel Castañeda |
| Interfaz sin saturar, en todos los modos | Daniel Castañeda |
| El puntaje aparece después del voto, y el voto manda | Propuesta de Claude, aprobada con el plan |
| Interruptor de letras apagado por defecto | Propuesta de Claude, aprobada con el plan |
| La IA lee mientras se escribe y propone sin que se lo pidan, según lo escrito | Daniel Castañeda |
| En el celular, vista mínima: una idea a la vez, plegada, y el resto detrás de un botón | Daniel Castañeda pidió menos saturación; la solución es de Claude |
