# Guia de Diseno: Bandait 3.0 (Sistema Grafito v3 + Modo Tarima OLED)

Esta guia unifica el sistema visual oficial de **Bandait** en todas sus superficies: pagina publica (`landing/`), Web Admin Hub (`bandait-leader-web`), Estacion Central Lider (`bandait-leader`) y Seguidor PWA (`bandait-follower`), integrando el **Sistema Grafito v3** con el **Modo Tarima OLED (`#000000` puro)** para uso en escenario.

**Mantra:** "Lo que no suma, resta. En el escenario, menos es mas."
**Pertenencia:** Proyecto del Colectivo Releven (`https://releven.cc`) con infraestructura tecnologica URiT (`https://urit.services`).

---

## 1. Arquitectura Visual Dual: Grafito v3 y Modo Tarima OLED

Bandait opera en dos condiciones lumínicas distintas y resuelve ambas sin sacrificar legibilidad ni fatigarse la vista:

1. **Sistema Grafito v3 (Estandar del Ecosistema — Landing, Web Hub, Lider Desktop y Follower por defecto):**
   - Sustituye al antiguo esquema v2 ("OLED Noir & Neon") como sistema base del ecosistema desde el 2026-10-30.
   - Evita el negro absoluto y el blanco puro en tareas prolongadas de preparacion, estudio y mesa de sonido, reduciendo el efecto de halacion (bloom) y la fatiga ocular.
   - Superficies de gris grafito oscuro (`#111316` / `#15181C`), tinta suavizada (`#E4E7EB` / `#D5DAE0`) y acento turquesa desaturado (`#5CC8C2`).
   - En el Web Hub incluye su contraparte diurna **Light Estudio** (`#F2F3F5` + `#1A7F7A`) para ensayos con luz natural.
2. **Modo Tarima OLED (`theme-oled` — Conmutador directo en Follower):**
   - Disponible de forma directa en el Seguidor PWA (`ConnectView`, barra superior de `StageView` y `SettingsView`) mediante el selector `Grafito / OLED Tarima`.
   - Pensado para tarimas completamente a oscuras donde el telefono del musico no debe emitir luz residual ni iluminar el rostro del interprete.
   - Apaga los pixeles OLED con fondo `#000000` puro y eleva el contraste de telemetria y pulso con Cian Electrico (`#00FFFF`) y Lima Acido (`#CCFF00`).

---

## 2. Paletas Oficiales

### 2.1. Sistema Grafito v3 — Landing y Web Admin Hub (`Dark Grafito`)

| Token | Hex | Uso |
| :--- | :--- | :--- |
| `--ground` / `--b-bg` | `#111316` | Fondo principal de pagina y shell |
| `--tile` / `--b-surface` | `#1A1D21` / `#16191D` | Mosaicos y paneles laterales |
| `--b-card` / `--tile-2` | `#1A1D22` / `#22262B` | Tarjetas de contenido y controles |
| `--tile-3` / `--b-elevated` | `#2B3036` / `#262A31` | Divisores (`--line`), controles en reposo |
| `--ink` / `--b-text` | `#E4E7EB` | Titulares y texto principal |
| `--ink-soft` / `--b-muted` | `#B4BAC2` / `#8E97A3` | Descripciones y etiquetas secundarias |
| `--accent` / `--b-accent` | `#5CC8C2` | Acento primario, enlaces clave, foco |
| `--on-accent` / `--b-on-accent` | `#0B1F1E` / `#15181C` | Tinta oscura de contraste sobre acento |
| `--warn` / `--b-warning` | `#E0A458` / `#D9A24E` | Modo Flywheel, alertas y saltos de setlist |
| `--danger` / `--b-danger` | `#E2635C` / `#D96459` | Desconexion, detencion y boton PANIC |

Nota de contraste en Landing (`.btn-ghost` sobre `--accent`): `background: rgba(11, 31, 30, 0.18)`, `color: #061312`, `border: 1.5px solid rgba(11, 31, 30, 0.5)`, `font-weight: 700` (ratio > 7:1 WCAG AAA).

### 2.2. Sistema Grafito v3 — Lider Desktop y Follower (`theme-grafito`)

| Token | Hex | Uso |
| :--- | :--- | :--- |
| `--bg` / `BG` | `#15181C` | Fondo principal en Lider PySide6 y Follower |
| `--bg-surface` / `SURFACE` | `#1B1F24` | Cabecera rack, modales y paneles |
| `--bg-elevated` / `ELEVATED` | `#232830` | Campos de entrada y tarjetas |
| `--theme-border` / `LINE` | `#2E343D` | Bordes estructurales de 1px |
| `--text-primary` / `FG` | `#D5DAE0` | Letras, acordes y texto principal |
| `--text-secondary` / `MUTED` | `#8E97A3` / `#7C8591` | Metadatos y etiquetas |
| `--accent-active` / `ACTIVE` | `#5CC8C2` | Enlace activo, BPM y seleccion |
| `--accent-success` / `SUCCESS` | `#B8CF7A` | Pulso fuerte (Beat 1), acordes, PLAY |
| `--accent-warning` / `WARNING` | `#D9A24E` | Flywheel activo y advertencias de red |
| `--accent-danger` / `DANGER` | `#D96459` | Error critico y Slide-to-Stop / PANIC |

### 2.3. Light Estudio (Web Hub diurno)

| Token | Hex | Uso |
| :--- | :--- | :--- |
| `--b-bg` | `#F2F3F5` | Fondo principal diurno |
| `--b-surface` / `--b-card` | `#F8F9FA` / `#FFFFFF` | Paneles y tarjetas limpias |
| `--b-text` / `--b-muted` | `#15181C` / `#4F5761` | Texto principal y metadatos |
| `--b-accent` | `#1A7F7A` | Turquesa estudio con tinta `--b-on-accent: #FFFFFF` |

### 2.4. Modo Tarima OLED (`theme-oled` en Follower PWA)

| Token | Hex | Uso |
| :--- | :--- | :--- |
| `--bg` / `--bg-primary` | `#000000` | Negro absoluto OLED (pixeles apagados en escenario) |
| `--bg-surface` / `--bg-elevated` | `#050505` / `#0D0D0D` | Separacion minima de paneles sin brillo ambiental |
| `--text-primary` | `#F0F0F0` | Letras de canciones y digitos principales |
| `--text-disabled` | `#333333` | Lineas futuras y estados inactivos |
| `--accent-active` | `#00FFFF` | Cian electrico: enlace activo, foco y seleccion |
| `--accent-success` | `#CCFF00` | Lima acido: Beat 1 (downbeat) y estado sincronizado |
| `--accent-warning` | `#FF4400` | Naranja alerta: jitter o modo Flywheel |
| `--accent-danger` | `#FF0000` | Rojo critico: desconexion y PANIC |
| `--accent-special` | `#FF00FF` | Magenta secundario |

Adicionalmente, el Follower conserva temas opcionales seleccionables por cada musico en `localStorage` (`Swiss Bauhaus Lab`, `Mil-Spec Avionics HUD`, `Tokyo 1989 VFD`, `Concert Hall`).

---

## 3. Tipografia

- **Landing y Web Hub:**
  - Interfaz y cuerpo: `IBM Plex Sans` (pesos 400, 500, 600, 700).
  - Telemetria, etiquetas y datos tecnicos: `IBM Plex Mono` (pesos 400, 500, 600, 700).
  - En el Web Hub, cada musico puede elegir familias alternativas en Ajustes > Apariencia (`Inter`, `DM Sans`, `Plus Jakarta Sans`, `Manrope`, `Geist`, `Geist Mono`), conservando `font-variant-numeric: tabular-nums`.
- **Lider Desktop y Follower:**
  - Titulos y letras: `Space Grotesk` (con respaldo `Inter` / `Segoe UI`).
  - BPM, compases, timecodes y cifrado `ChordPro`: `IBM Plex Mono` (cifras tabulares para evitar desplazamiento horizontal al cambiar digitos).

### Jerarquia de Tamanos en Tarima (Movil)
- **BPM / Beat principal:** 64px - 96px
- **Cancion actual:** 28px - 38px (desktop hasta 52px)
- **Acordes ChordPro:** 18px - 24px (monoespaciado en `--accent-success`)
- **Linea siguiente:** 17px - 22px (atenuada al 60%-80%)
- **Telemetria / Etiquetas rack:** 10px - 12px

---

## 4. Identidad de Marca y Simbolo

- **Isotipo (`design-system/brand/bandait-mark.svg`, `landing/favicon.svg`):**
  - Dos barras verticales redondeadas alineadas en la base: barra izquierda de acento (`9x22`, `#5CC8C2`) y barra derecha en tinta (`9x14`, `#E4E7EB`), separacion `3`, radio `4`, sobre fondo `#111316`.
  - Representa el pulso ritmico (el uno fuerte y el contratiempo) y la alineacion entre lider y musicos.
- **Regla estricta de iconografia (Cero Emojis):**
  - Prohibido el uso de iconos emoji en toda la interfaz, artefactos HTML, codigo fuente y documentacion Markdown.
  - Usar unicamente iconos vectoriales SVG tecnicos (`lucide-react` en el Hub; biblioteca SVG `Icons.tsx` en el Follower; glifos tipograficos monocromaticos en badges).

---

## 5. Componentes, Ergonomia y Accesibilidad

- **Regla de redondez en el Hub:** ningun boton cuadrado (`>= 8px`, por defecto pildora `999px`; campos `14px`, tarjetas `18px`). Los botones de transporte (`Play`, `Pause`, `Stop`, `Record`) son siempre circulares (`9999px`).
- **Toque seguro en Tarima (Follower):**
  - Marco visual periferico (`.metronome-border`) para lectura por vision periferica en Beat 1.
  - **Slide-to-Stop / Slide-to-Panic:** barra deslizante de confirmacion continua para impedir paradas accidentales con la mano sudorosa o un roce.
  - En moviles (`max-width: 420px`), la cabecera `BANDAIT F-3000 // TERMINAL STAGE` mantiene integridad en una linea y el selector `ROL MUSICAL` ocupa el ancho completo de tarjeta para mostrar sin truncamiento `"Bateria / Percusion"`.
- **Contraste y daltonismo:**
  - La baliza de red combina color y forma (`LOCKED`, `DEGRADED`, `UNSTABLE`, `FLYWHEEL`, `LOST`).
  - Todo par texto/fondo cumple minimo WCAG AA (`>= 4.5:1`), calculado automaticamente en el Hub cuando el usuario personaliza el acento (`--b-on-accent`).
