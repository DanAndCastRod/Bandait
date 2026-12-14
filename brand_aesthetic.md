# Brand Aesthetic: Bandait

## Rol del Documento
Este archivo traduce la identidad de **Bandait** a reglas concretas de direccion visual, color, tipografia, composicion, movimiento y verificacion de calidad, alineado con `guia_diseño.md` y `design-system/tokens.json`.

## Concepto Visual
**Tablero Grafito de Taller & Monitor de Tarima**

La estetica de Bandait une la sobriedad funcional de un instrumento de laboratorio acustico con la legibilidad extrema de un monitor de escenario. En superficies de preparacion y uso prolongado manda el **Sistema Grafito v3** (superficies oscuras de bajo deslumbramiento con acento turquesa controlado); en tarima nocturna se habilita el **Modo Tarima OLED** (`#000000` puro con alto contraste cian/lima).

## Principios Visuales
- **Un fondo, una tinta, un acento:** evitar ruido cromatico y degradados gratuitos.
- **Jerarquia por escala y espacio:** bloques bien delimitados (`tile`, tarjeta o panel), sin saturacion de bordes innecesarios.
- **Estabilidad numerica:** las cifras de tiempo (`BPM`, `Bar:Beat`, `MM:SS`) nunca deben brincar horizontalmente al cambiar.
- **Legibilidad en condiciones reales:** contraste minimo WCAG AA (`>= 4.5:1`) y soporte para daltonismo mediante forma + texto + color.
- **Cero Emojis:** prohibido cualquier emoji en UI, SVG simulado, HTML o documentacion.

## Sistemas de Color

### 1. Sistema Grafito v3 (Principal — Landing, Hub, Lider y Follower por defecto)
- **Fondo base:** `#111316` (Landing / Hub) y `#15181C` (Lider / Follower)
- **Superficies:** `#1A1D21` / `#1B1F24` / `#22262B` / `#232830`
- **Tinta principal:** `#E4E7EB` / `#D5DAE0`
- **Tinta secundaria:** `#B4BAC2` / `#8E97A3`
- **Acento primario:** `#5CC8C2` (con tinta de contraste `#0B1F1E` / `#15181C` / `#061312`)
- **Estados semanticos:** Exito `#B8CF7A`, Advertencia/Flywheel `#D9A24E` (`#E0A458`), Peligro/PANIC `#D96459` (`#E2635C`)

### 2. Light Estudio (Alternativa diurna en Web Hub)
- **Fondo base:** `#F2F3F5`
- **Tarjetas:** `#FFFFFF`
- **Tinta principal:** `#15181C`
- **Acento primario:** `#1A7F7A` (con tinta `#FFFFFF`)

### 3. Modo Tarima OLED (Conmutador de escenario en Follower PWA)
- **Fondo absoluto:** `#000000` (apaga pixeles en pantalla OLED)
- **Tinta principal:** `#F0F0F0`
- **Acento activo:** `#00FFFF` (Cian Electrico, con tinta `#000000`)
- **Downbeat / Exito:** `#CCFF00` (Lima Acido)
- **Alerta / Critico:** `#FF4400` / `#FF0000`

## Tipografia
- **UI y narrativa (Landing / Hub):** `IBM Plex Sans` (con soporte configurable en Hub para `Inter`, `DM Sans`, `Plus Jakarta Sans`, `Manrope`, `Geist`).
- **Titulos y letras en tarima (Lider / Follower):** `Space Grotesk`.
- **Datos, telemetria, acordes y tiempo:** `IBM Plex Mono` con `font-variant-numeric: tabular-nums`.

## Simbolo y Marca
- **Isotipo:** dos barras verticales de extremos redondeados (acento `#5CC8C2` a la izquierda, tinta `#E4E7EB` a la derecha) representando el pulso fuerte y el compas compartido.
- **Atribucion institucional:** `Proyecto del Colectivo Releven · Infraestructura URiT`.

## Composicion y Ergonomia
- **Landing:** tablero modular de mosaicos con radios consistentes (`8px`), sin sombras decorativas en reposo y demostracion interactiva real de metrónomo en vivo.
- **Web Hub:** botones con redondez configurable (`8px` a `999px`), prohibidos botones cuadrados; controles de transporte DAW siempre circulares (`9999px`).
- **Follower PWA:** botones y selectores sin truncamiento ni desbordamiento horizontal incluso en pantallas de `320px` y `375px`; `Slide-to-Stop` para acciones criticas y marco de pulso periferico.

## Tratamiento de Imagen
- Fotografia real de escenario, baterias, consolas y pedaleras con iluminacion nocturna fria o natural de taller.
- Capturas reales del Hub y del Estudio integradas directamente sobre mosaicos sin marcos de dispositivos artificiales.

## Criterio de Validacion
Una pantalla o pieza de Bandait cumple con el sistema estetico si:
- se lee con nitidez tanto en oficina como en un escenario oscuro sin encandilar al musico
- todo boton sobre fondo acento supera WCAG AA (`>= 4.5:1`)
- no presenta saltos de linea rotos ni scroll horizontal en movil (`320px` - `420px`)
- mantiene cero emojis y coherencia total con el isotipo y la paleta Grafito / OLED Tarima
