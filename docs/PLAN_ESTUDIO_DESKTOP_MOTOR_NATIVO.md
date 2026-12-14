# Plan: Estudio de escritorio con motor de audio nativo

Fecha: 2026-12-07. Autor: Claude (Opus 5.5) con Daniel Castañeda. Estado: propuesta aprobada en dirección, sin código todavía.

## 1. Lo que pidió Daniel Castañeda

- Grabar con la tarjeta de sonido a baja latencia (ASIO).
- Usar plugins VST y emulaciones de amplificador de terceros.
- Que lo grabado en un PC quede sincronizado con lo que los demás músicos hagan en sus pistas, desde el Hub o desde su propio PC.
- **En ensayo presencial:** tocar juntos en tiempo real por la LAN.
- **A distancia:** sesión compartida asíncrona. No se busca tocar en tiempo real por internet.
- Sacar la mezcla en vivo por las salidas de la tarjeta, de dos maneras: analógica, hacia un transmisor de in-ear, o por el Wi-Fi del líder hacia la app del músico.
- Usar la tablet como ecualizador y mezclador en vivo, con una opción de mezcla inteligente basada en un motor matemático.
- Warp, automatización, grabación en bucle y funciones de loop.
- **Decisiones ya tomadas por Daniel Castañeda:**
  - Bandait es código abierto, con la posibilidad de licenciarlo comercialmente más adelante.
  - REAPER no sirve como motor.
  - Se cambia la directiva "no transmitir audio" (sección 7).

## 2. Por qué hace falta un motor nativo

El navegador no puede hacer, ni va a poder, ninguna de estas tres cosas:

- abrir un driver ASIO;
- cargar un plugin VST3 o CLAP;
- elegir libremente las salidas físicas de una tarjeta multicanal.

El Estudio web (Hub) sigue vivo, pero cambia de papel: es la sesión compartida (nube, tablet, edición liviana) y la superficie de control. No es el motor de grabación.

Restricción de hardware: **casi todos los drivers ASIO aceptan un solo programa a la vez.** Hoy el líder abre la tarjeta para el clic (`sounddevice`). Por eso el motor nativo tiene que ser el **único dueño de la tarjeta**: genera el clic del líder, el Estudio y las mezclas de monitoreo. El líder en Python le habla por un socket local.

## 3. Decisión de motor: Rust desde cero, con una prueba de corte

Daniel Castañeda preguntó si escribirlo desde cero en Rust o C++ da más velocidad y facilidad. Esta es la comparación honesta.

| | Rust propio | Tracktion Engine (C++ sobre JUCE) |
|---|---|---|
| Funciones listas el día 1 | Ninguna: audio, plugins y transporte se escriben | Grabación, VST3, automatización, bucle, lanzador de clips, warp |
| Licencia | El repo ya es GPLv3 (`LICENSE`). Dependencias permisivas (VST3 SDK MIT desde la 3.8, oct-2025; cpal, Tauri, Signalsmith) | GPLv3 compatible con el repo hoy; JUCE es AGPLv3 o comercial |
| Futuro comercial | Daniel Castañeda puede licenciar su propio código con licencia doble, si conserva los derechos (contribuciones con CLA) | Para cerrar o licenciar comercialmente hay que comprar licencias de JUCE y Tracktion |
| Compartir DSP con el Hub | El mismo código compila a WASM y corre en el AudioWorklet del navegador y la tablet | No práctico |
| Seguridad en tiempo real | El compilador impide carreras de datos; sin recolector de basura | Disciplina manual |
| Riesgo | Hospedar plugins (ventanas de edición, casos raros de VST3) | Bajo: décadas de uso |

**Recomendación: motor propio en Rust,** por tres razones que pesan más que la velocidad inicial:

1. **Licencia alineada con el plan de Daniel Castañeda** (abierto ahora con GPLv3, comercial después con licencia doble). Con dependencias permisivas, la licencia doble solo depende de Daniel Castañeda. Con Tracktion o JUCE, ese segundo paso exige comprar sus licencias.
2. **Un solo código de DSP** (ecualizador, compresor, medición, mezcla inteligente, amplificador neuronal) para el escritorio, el Hub y la tablet vía WASM.
3. **El alcance de Bandait es más angosto que el de un DAW general:** sesión de banda, monitoreo en vivo, colaboración. Con agentes, ese alcance es abordable en meses.

**Prueba de corte (fase 0).** Antes de comprometer el resto, en dos semanas tiene que funcionar lo siguiente:

- ASIO con búfer de 64 o 128 muestras y latencia de ida y vuelta medida bajo 10 ms en la interfaz de Daniel Castañeda;
- cargar un VST3 real de emulación de amplificador, por ejemplo el plugin de Neural Amp Modeler, con su ventana de edición abierta y procesando en vivo;
- el mismo crate de DSP corriendo en el AudioWorklet del Hub.

Si el hospedaje de VST3 no queda estable en ese plazo, se cambia a Tracktion Engine bajo GPLv3 y se acepta el costo de licencia futuro.

### Piezas

- **Audio:** `cpal` con el host ASIO (y WASAPI como respaldo). El ASIO SDK pasó a GPLv3 además de su licencia propietaria. La GPLv3 es compatible con el repo actual; para un binario comercial futuro se usaría la propietaria gratuita de Steinberg. **Por verificar con el texto exacto de Steinberg antes de publicar.**
- **Plugins:** VST3 (SDK MIT, enlaces `vst3` para Rust) y CLAP (`clack-host`). Cada plugin con su ventana nativa (HWND) y compensación de latencia (PDC).
- **Warp:** Signalsmith Stretch (MIT, C++ de un solo encabezado, con enlace a Rust). Rubber Band queda descartado por ser GPL o comercial.
- **Amplificadores:** Neural Amp Modeler (núcleo MIT), con modelos `.nam`. Ya existe una versión WASM en un AudioWorklet (TONE3000), así que corre también en el Hub.
- **Interfaz:** Tauri (Rust + WebView2, que ya viene en Windows 11). Reutiliza los componentes React del Estudio del Hub. No suma 200 MB como QtWebEngine.
- **Integración con el líder:** el motor expone un socket local. Cuando el motor está presente, el líder (Python/PySide6) le delega el clic y el ruteo ASIO (PA en 1-2, clic en la 3). Si no está, el líder sigue usando `sounddevice` como hoy.

## 4. Ensayo presencial: tiempo real por la LAN

- Todos los equipos (motor de escritorio, Hub, teléfonos) siguen el reloj del líder, con el protocolo NTP-like actual.
- **Grabación distribuida:** cada PC graba sus entradas en local y estampa el inicio en tiempo del líder. Al terminar, las tomas se alinean solas en la sesión compartida, sin arrastrar clips a mano.
- El monitoreo de cada músico sale por las salidas analógicas de la tarjeta o por Wi-Fi (sección 7).

## 5. Sesión compartida asíncrona (a distancia)

- **Una sola línea de tiempo:** mapa de tempo y compases común. Cada toma se ubica en compás y tiempo exactos, venga del Hub o de un PC.
- **Cada músico es dueño de sus pistas.** No hay ediciones de dos personas sobre la misma pista. Se reutiliza el versionado que ya existe (`bandait-stems-worker/src/studioVcs.ts`).
- **Dos versiones por toma:**
  - la seca;
  - la impresa con sus plugins.

  Quien no tiene esos plugins (el Hub, otro PC) escucha la impresa. El dueño conserva la seca y la cadena de plugins para seguir editando.
- Las cadenas de plugins se guardan como estado (identificador del plugin + preset). Si el otro PC tiene el mismo plugin, la usa en vivo; si no, cae a la versión impresa.

## 6. Efectos y amplificadores "en la nube"

Correr VSTs comerciales en servidores no es viable:

- las licencias (iLok, EULA) lo prohíben;
- exigiría servidores Windows con GPU;
- la latencia de ida y vuelta impide tocar a través de ellos.

La forma correcta:

1. **El DSP corre en el cliente y la nube sincroniza el estado.** Los efectos propios (EQ, compresor, saturación, reverb) y los amplificadores NAM corren en WASM dentro del Hub y la tablet, y en nativo en el escritorio, con el mismo código. Los modelos `.nam`, las respuestas de impulso de gabinete y los presets viajan por la nube con la sesión.
2. **Render diferido en el Worker,** solo para DSP abierto (NAM, nuestros efectos), cuando un teléfono no tenga CPU para hacerlo en vivo.
3. **Plugins de terceros:** solo en el escritorio, y lo que escuchan los demás es la versión impresa.

**Por verificar:** el AudioWorklet con WASM de NAM requiere aislamiento de origen cruzado (COEP `require-corp`) si usa SharedArrayBuffer. Activarlo en Cloudflare obliga a revisar CORS/CORP de Supabase, R2 y las fuentes.

## 7. Emisión por Wi-Fi: cambio de directiva

Decisión de Daniel Castañeda (2026-12-07):

- **Lo que se mantiene:** la sincronización sigue siendo por instrucciones de tiempo. El clic y el transporte nunca dependen de audio transmitido.
- **Lo que cambia:** se permite transmitir **mezclas de monitoreo** desde el líder (o el motor) a la app del músico por el Wi-Fi del escenario.

Diseño:

- **Transporte:** WebRTC en la LAN, sin internet. El motor o el líder actúa de par emisor; códec Opus con tramas de 10 ms y búfer de jitter mínimo.
- **Latencia esperada:** unos 40 a 80 ms en un punto de acceso de 5 GHz dedicado. Es más que la analógica (menos de 5 ms).
  - Sirve para instrumentistas que toleran el retraso y para escuchar desde fuera del escenario.
  - No sirve para voces (el cantante oye su voz por los huesos y el retraso molesta) ni para baterías exigentes. Para ellos, la analógica.
  - La app muestra la latencia medida.
  - **Sin verificar:** hay que medirlo en el hardware real.
- **Por verificar:** que el follower servido por `http://<ip-lan>:4040` (contexto no seguro) pueda recibir WebRTC. `RTCPeerConnection` no debería exigir contexto seguro, pero `getUserMedia` sí.
- **Cambios de documentos:** este documento queda como fuente. Se actualizan la directiva 1 de `CLAUDE.md`, `BIOSCODE.md` y `bandait-leader/README.md`. El canal de señalización WebRTC se agrega a `bandait-protocol/CONTRACT_V3.md` con sus fixtures **antes** de escribir código (regla del repo).

## 8. Tablet como mezclador y mezcla inteligente

### Superficie de control

La tablet (Hub o follower) controla el motor por la LAN:

- faders, mute y solo;
- ecualizador paramétrico por canal;
- mezclas de monitoreo por músico (auxiliares).

Son mensajes de control, no audio: van por el socket del líder con el mismo protocolo v3, como extensión del contrato.

### Motor matemático de mezcla (crate `bandait-mix`, Rust, compila a WASM)

**Medición por canal**, en un hilo de análisis alimentado por un búfer circular sin bloqueos, nunca en el hilo de audio:

- volumen de corto plazo (LUFS-S);
- pico real;
- factor de cresta;
- energía por bandas críticas (ERB/Bark).

**Enmascaramiento:**
- detecta en qué bandas dos canales compiten (voz contra guitarra en 1-4 kHz, bombo contra bajo en 50-120 Hz);
- propone recortar en el canal de menor prioridad según su rol: voz, luego solista, luego ritmo, luego colchón.

**Balance automático:**
- lleva cada rol a una relación de volumen objetivo contra la mezcla;
- usa ganancia con suavizado y un límite de cambio por segundo, para que nunca salte en vivo.

**Detección de realimentación en monitoreo:**
- busca un pico angosto sostenido y creciente;
- propone un filtro notch o lo aplica, si el músico lo autorizó.

**Modos:**
- solo sugerencias: el músico acepta cada cambio;
- automático con límites;
- en todo modo, la mano del músico sobre un control tiene prioridad inmediata.

El mismo crate ya sirve en el Estudio del Hub para el ASISTENTE DE MEZCLA, con medición real en lugar de reglas fijas.

## 9. Warp, automatización, bucle y loops

| Función | Detalle |
|---|---|
| **Warp** | Marcadores de warp por clip, ajuste al mapa de tempo, cambio de tempo de la sesión sin cambiar el tono. Usa Signalsmith Stretch en nativo y en WASM. |
| **Automatización** | Carriles por parámetro (volumen, paneo, envíos, cualquier parámetro de plugin) con curvas, a precisión de muestra en el motor. |
| **Grabación en bucle** | Ciclo entre dos marcas; cada pasada crea una toma, y después se elige la mejor (comping) por tramos. |
| **Loops** | Lanzador de clips sincronizado al compás (entra en el siguiente 1) y looper en vivo para ensayo: grabar, superponer, deshacer la última capa. |

## 10. Fases

Las estimaciones suponen trabajo con agentes y la revisión de Daniel Castañeda. Son órdenes de magnitud, no compromisos.

| Fase | Contenido | Orden de tiempo | Criterio de salida |
|---|---|---|---|
| **F0, prueba de corte** | ASIO a 64-128 muestras con latencia medida; VST3 de NAM con ventana abierta; crate de DSP en el AudioWorklet del Hub | 2 semanas | Las tres cosas funcionando en la máquina de Daniel Castañeda. Si falla el VST3: cambiar a Tracktion |
| **F1, motor base** | Grafo de audio, transporte con el reloj del líder, grabación multipista, monitoreo, matriz de salidas, clic del líder dentro del motor (socket local) | 4-6 semanas | Grabar 8 pistas a la vez sin cortes durante 1 hora; el líder suena por el motor |
| **F2, sesión compartida** | Tomas seca e impresa, dueño por pista, sincronía escritorio, nube y Hub; grabación distribuida en ensayo | 3-4 semanas | Una toma grabada en un PC aparece alineada en el Hub de otro músico |
| **F3, plugins** | Cadenas VST3/CLAP, ventanas, PDC, congelar e imprimir, presets en la sesión | 4-6 semanas | Cadena de 5 plugins con PDC correcto medido |
| **F4, en vivo** | Mezclas de monitoreo, control desde la tablet (contrato v3), `bandait-mix` v1, emisión Wi-Fi WebRTC experimental | 6-8 semanas | Ensayo real con mezclas por músico desde la tablet; latencia Wi-Fi medida y publicada en la app |
| **F5, edición avanzada** | Warp, automatización, grabación en bucle con comping, lanzador y looper | 6-8 semanas | Las cuatro funciones en una sesión real |
| **F6, paridad en el Hub** | EQ, compresor, NAM y mezcla inteligente en WASM dentro del Hub y la tablet | 3-4 semanas, en paralelo desde F3 | El mismo preset suena igual en escritorio y Hub (diferencia nula medida) |

## 11. IA que escucha las pistas

Implementado en paralelo a este plan, en una rama propia: trabajo `brief` del Worker.

**Lo que hace:**
- Gemini escucha completas las pistas elegidas, en tramos de 30 s por el límite de audio de URiT IA.
- Sintetiza un prompt para Lyria ajustado a tonalidad, tempo, intensidad y estilo.
- El músico lo revisa antes de generar.

**Cómo cerrarlo del todo:** generar el acompañamiento condicionado por el audio. Hoy no lo ofrece ningún proveedor comercial; solo existe en investigación (SingSong, Diff-A-Riff, LiveBand).

- Si aparece una API, se agrega como proveedor de `generate`.
- Si no, la alternativa es hospedar un modelo abierto con GPU, que sería un proyecto aparte.

## 12. Interfaz de prueba: Behringer UMC202HD

Daniel Castañeda usa una Behringer U-PHORIA UMC202HD (dato del 2026-12-07). Hoy no la tiene conectada.

**Capacidad** (por la ficha del fabricante; no medida todavía):
- 2 entradas combo XLR/TRS, con preamplificador;
- 2 salidas de línea;
- salida de audífonos, que repite las salidas 1-2;
- USB, hasta 24 bit / 192 kHz;
- driver ASIO propio de Behringer.

**Para qué sirve:**
- toda la fase F0: latencia ASIO con búfer de 64 o 128 muestras, VST3 de amplificador sobre la guitarra o el bajo en vivo, crate de DSP en el Hub;
- grabar a una persona con dos fuentes a la vez.

**Lo que no alcanza:**
- **El ruteo actual del líder:** PA en 1-2 y clic en la salida 3 requiere al menos 3 salidas. Con la UMC202HD hay que elegir entre clic y PA, o mandar el clic en mono por una salida y la PA en mono por la otra.
- **Grabación en ensayo:** solo 2 canales a la vez.
- **Mezclas de monitoreo analógicas por músico:** solo un par estéreo.

Para F4 (en vivo) hace falta una interfaz con más salidas, por ejemplo de 4 entradas y 4 salidas o más. La emisión por Wi-Fi no depende de las salidas físicas.

**Para F0:** conectarla, instalar el driver ASIO de Behringer y medir la latencia de ida y vuelta con un cable de la salida 1 a la entrada 1.

## 13. Pendientes accionables

- [x] Interfaz de Daniel Castañeda: UMC202HD (sección 12). Falta conectarla para medir.
- [ ] Verificar el texto exacto de la licencia del ASIO SDK (propietaria gratuita frente a GPLv3) antes de publicar un binario.
- [ ] Verificar la recepción de WebRTC en el follower servido por HTTP en la LAN.
- [ ] Agregar al contrato v3 los mensajes de control del mezclador y la señalización WebRTC, con fixtures, antes de F4.
- [ ] El repositorio es GPLv3. Para poder licenciarlo comercialmente después (licencia doble), Daniel Castañeda debe conservar los derechos de todo el código: pedir un CLA a contribuidores externos antes de aceptar su código.
