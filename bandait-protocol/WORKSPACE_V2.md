# Workspace v2: documento hub ↔ líder

Fecha: 2026-10-01. Estado: normativo para la Fase 1. Ejemplo canónico en
`fixtures/workspace_v2.json`; las pruebas del hub y del líder validan contra ese archivo.

El workspace es el JSON que el Web Hub guarda en `public.bandait_workspaces.workspace`
(Supabase, una fila por cuenta, RLS por `auth.uid()`) y en `localStorage`. Desde la
Fase 1 **también lo lee el líder de escritorio**, así que su forma es un contrato. A
diferencia del protocolo de red (CONTRACT_V3, en snake_case), el workspace es un
documento del hub y usa **camelCase**, tal como lo guarda hoy.

Dirección de la sincronización en la Fase 1: **solo hub → líder**. El líder nunca escribe
en la nube. Las ediciones se hacen en el hub.

## 1. Raíz

```
schemaVersion   2                       (ausente = v1)
bands           Band[]                  (`writing` opcional desde 2026-12-31, ver 11)
activeBandId    string
membersMap      { [bandId]: BandMember[] }    (sin cambios)
playlistsMap    { [bandId]: Playlist[] }      (PlaylistSong amplía campos, ver 3)
equipmentMap    { [bandId]: EquipmentItem[] } (memberId y output opcionales desde 2026-12-03, ver 10)
stemsMap        { [songId]: SongStems }       (sin cambios)
songsMap        { [bandId]: Song[] }          NUEVO: librería de canciones por banda
voiceMap        { [bandId]: VoiceConfig }     NUEVO: conteos y avisos de voz
uiPreferences   UiPreferences                 OPCIONAL (2026-11-25): apariencia del músico, ver 8
vcsMap          { [bandId]: BandVcs }         OPCIONAL (2026-11-27): versiones de canciones y setlists, ver 9
_sync           objeto interno del motor de sincronización del hub (no lo usa el líder)
```

Lectores y escritores deben **conservar los campos desconocidos**: un hub más nuevo
puede agregar campos que uno más viejo no conoce.

## 2. Song (librería)

```
id            string, UUID v4. Estable: el líder lo usa como clave al importar.
title         string
artist        string
bpm           number, 40..260
beatsPerBar   integer >= 1 (4 por defecto)
beatUnit      integer (4 por defecto)
key           string, tono original (p. ej. "Am")
camelot       string opcional (p. ej. "8A")
durationSec   number opcional (informativo)
sections      Section[] en orden de interpretación (puede estar vacío)
notes         string opcional
youtubeRef    objeto opcional (2026-12-30): grabación de referencia para estudiar un cover
              { videoId: string, title: string, channel: string, startS?: number }
intent        string opcional (2026-12-31), hasta 1000: qué quiere lograr la canción
purpose       opcional (2026-12-31): "tell" | "hit_live" | "dance" | "hypnotize" | "sing_along"
looseLines    string[] opcional (2026-12-31): versos que aún no tienen sección
updatedAt     string ISO 8601
```

`youtubeRef` (opcional, 2026-12-30, diseño `docs/PLAN_REFERENCIA_COVERS_YOUTUBE.md`):
- Una sola referencia por canción: la versión que la banda acordó tocar.
- Se guarda el `videoId` (11 caracteres `[A-Za-z0-9_-]`), nunca la URL. `startS` es el
  segundo donde arranca el estudio (entero >= 0, ausente = 0).
- Ausente o `null` = sin referencia. Un `videoId` inválido se trata como ausente.
- Solo sirve para estudiar con el reproductor embebido de YouTube. Nunca se descarga
  audio de YouTube y el video no se sincroniza con el click ni con el transporte.
- El líder lo pasa al follower en `youtube_ref` de `GET /songs/<id>.json` (CONTRACT_V3 9.1).

### Section

```
id         string (UUID v4)
kind       "intro" | "verse" | "pre_chorus" | "chorus" | "bridge" | "solo" |
           "interlude" | "outro" | "break" | "custom"
label      string visible, p. ej. "Estrofa 1", "Coro final"
bars       integer >= 1: duración de la sección en compases
chordpro   string: cuerpo ChordPro de esta sección (puede ser ""). Líneas con
           acordes entre corchetes antes de la sílaba: "[Am]Hoy [F]vuelvo a [C]casa".
           Sin directivas {start_of_*}: la sección ya delimita el bloque.
cueText    string | null | ausente. Aviso hablado antes de la sección:
           ausente -> texto por defecto según `kind` (tabla 5.2); null -> sin aviso;
           string -> ese texto.
```

Reglas:
- **La letra se sincroniza por compases, no por segundos.** El compás 1 de la canción es
  el primer compás de `sections[0]`, y cada sección empieza en
  `start_bar = 1 + suma(bars de las secciones anteriores)`.
- `total_bars = suma(bars)`. Si `sections` está vacío, la canción no tiene final conocido
  y solo admite la transición `manual_cue` (ver 4).

## 3. PlaylistSong (ítem de setlist)

Campos v1 que se mantienen: `id`, `orderIndex`, `title`, `artist`, `bpm`, `key`,
`showKey`, `camelot`, `durationSec`, `transitionMode`, `countInBars`, `notes`.

```
songId         string NUEVO, obligatorio en v2: id de la Song de la librería de la
               misma banda.
bpm            BPM de este show; reemplaza a Song.bpm si difiere.
showKey        tono de este show (informativo en la Fase 1; la transposición
               automática de acordes es opcional en el hub).
transitionMode "manual_cue" | "auto_count_in" | "gapless" (ver 4)
countInBars    integer 0..4: compases de conteo antes del compás 1.
countInVoice   boolean NUEVO, true por defecto: conteo hablado en esos compases.
gapSec         number NUEVO, 0..30, 0 por defecto: pausa antes de un auto_count_in.
```

`title`, `artist` y `key` quedan como copia de respaldo para mostrar; la fuente de verdad
es la Song referida por `songId`.

**Orden:** el orden del setlist es el de `orderIndex` ascendente. El hub numera desde 1 y
el fixture desde 0: los lectores **no deben asumir la base**, solo ordenar. Ante un empate
manda el orden del arreglo.

## 4. Transiciones (las ejecuta el líder; normativo en CONTRACT_V3 §9)

| Modo | Qué hace al terminar la canción anterior |
|---|---|
| `manual_cue` | El transporte se detiene al terminar el último compás; la siguiente queda en cola y el director pulsa PLAY. |
| `auto_count_in` | Tras `gapSec`, arranca solo con `countInBars` de conteo y luego el compás 1. |
| `gapless` | La siguiente canción empieza en el compás inmediatamente posterior al último, sin conteo, con su propio BPM. |

El modo de un ítem describe **cómo se entra a ese ítem**. El primer ítem del setlist
siempre espera PLAY, aunque tenga `countInBars > 0`: PLAY dispara su conteo. Si la canción
anterior no tiene `total_bars` (sin secciones), el líder trata la entrada como
`manual_cue` y lo avisa.

## 5. VoiceConfig (por banda)

```
enabled       boolean
provider      "azure"
voice         "es-CO-SalomeNeural" | "es-CO-GonzaloNeural" (otras voces es-* permitidas)
rate          string de prosodia SSML, "+0%".."+50%"
countIn       boolean: decir los números durante el conteo
sectionCues   boolean: decir el aviso de cada sección
cueLeadBars   1 | 2: cuántos compases antes de la sección suena el aviso
output        "drummer" | "all_in_ear": salida del líder donde suenan (ver CONTRACT_V3 §9)
```

### 5.1 Palabras del conteo

Una palabra por beat, generadas **una por una**: no se sintetiza la frase completa,
porque "Uno. Dos. Tres. Cuatro." dura unos 5.3 s y a 120 BPM los cuatro beats duran 2 s.
Esto se midió con Azure F0 el 2026-10-01. Números "uno".."doce" según `beatsPerBar`.

Duración de la voz recortada, medida el 2026-10-01 (ms):

| Voz / velocidad | Uno | Dos | Tres | Cuatro | Cabe hasta |
|---|---|---|---|---|---|
| Salomé +0% | 259 | 431 | 305 | 392 | ~139 BPM |
| Salomé +35% | 193 | 314 | 226 | 290 | ~191 BPM |
| Gonzalo +0% | 255 | 368 | 356 | 338 | ~163 BPM |
| Gonzalo +35% | 185 | 265 | 260 | 252 | ~226 BPM |

Regla de velocidad:
- Se generan dos variantes de cada palabra: la `rate` configurada y `+35%`.
- En cada conteo, el líder usa la primera variante cuya palabra más larga quepa en el 85 % de un beat.
- Si ninguna cabe, cuenta solo las palabras de los beats impares y deja el clic en los pares.
- El silencio inicial (~100-150 ms) se recorta, para que cada palabra arranque exactamente en su beat.

### 5.2 Aviso por defecto según `kind`

| kind | aviso | kind | aviso |
|---|---|---|---|
| intro | "Intro" | solo | "Solo" |
| verse | "Estrofa" | interlude | "Interludio" |
| pre_chorus | "Pre coro" | outro | "Final" |
| chorus | "Coro" | break | "Corte" |
| bridge | "Puente" | custom | el `label` |

## 6. Migración v1 → v2 (la hace el hub al cargar; debe ser idempotente)

Para cada banda y cada `PlaylistSong` sin `songId`:
1. Buscar en `songsMap[bandId]` una Song con el mismo `title` y `artist` (sin
   distinguir mayúsculas ni espacios extremos).
2. Si no existe, crearla copiando `title`, `artist`, `bpm` (acotado a 40..260),
   `key`, `camelot` y `durationSec`, con `beatsPerBar 4`, `beatUnit 4` y `sections []`.
   - Su `id` es **determinista**: se deriva de banda, título y artista, con formato
     UUID v4.
   - Así dos dispositivos que migran los mismos datos v1 producen el mismo v2, sin falsos
     conflictos de sincronización.
   - Un `songId` que apunta a una canción inexistente se repara recreando la canción con
     ese mismo `id`.
3. Poner `songId`. Completar `countInVoice: true` y `gapSec: 0` si faltan.

Luego `schemaVersion = 2` y `voiceMap[bandId]` por defecto si falta:
`enabled false`, voz Salomé, `+0%`, `countIn true`, `sectionCues true`,
`cueLeadBars 1`, `output "drummer"`.

El líder acepta también v1: trata cada `PlaylistSong` como una canción sin secciones.

## 7. Bandas compartidas

Una banda compartida se guarda en `public.bandait_bands.content` como un documento de
este mismo formato con **una sola banda**: `bands[0].id` es el id (UUID) de la fila, y los
mapas solo traen esa clave. `membersMap[id]` va vacío: la pertenencia vive en
`bandait_band_members`, con RLS por correo y rol (docs/DEPLOY.md, sección 3.11). `stemsMap`
va vacío: los stems son de cada cuenta.

El hub y el líder leen cada fila por separado y la agregan a la lista de bandas del
workspace personal. Una banda compartida cuyo id coincide con el de una personal se ignora.
El líder nunca escribe en estas tablas.

## 8. UiPreferences (apariencia del músico; opcional)

Fecha: 2026-11-25 (Web 3.0, `docs/REQUERIMIENTOS_WEB_3.0.md` sección 1). Campo de la raíz,
solo del hub; el líder lo conserva como campo desconocido y no lo usa.

```
uiPreferences {
  version   2                                   entero; un hub más nuevo puede subirlo
  theme     "dark-grafito" | "light-estudio"     por defecto "dark-grafito"
  accent    "#RRGGBB" | null                     null = el acento del tema
  radius    entero 8..999                        redondez de los botones en px (999 = píldora)
  waveform  Waveform                             OPCIONAL (v2, 2026-11-26): forma de onda
  font      Font                                 OPCIONAL (2026-11-27, sin cambiar la versión):
                                                tipografía
}

Font {
  version   1                                   entero; propio del bloque
  ui        "plex" | "inter" | "dm-sans" |      por defecto "plex" (IBM Plex Sans). Letra de
            "jakarta" | "manrope" | "geist"     textos, títulos y botones
  labels    "mono" | "geist-mono" | "sans"      por defecto "mono" (IBM Plex Mono). Letra de
                                                etiquetas y cifras; "sans" usa la de la
                                                interfaz con cifras tabulares
}

Waveform {
  version   1                                   entero; propio del bloque
  style     "bars" | "filled" | "line"          por defecto "filled". Barras redondeadas,
                                                relleno continuo o solo el contorno
  layout    "mirrored" | "bottom"               por defecto "mirrored" (espejo sobre el
                                                centro); "bottom" crece desde la base
  data      "peak" | "rms" | "peak-rms"         por defecto "peak". "peak-rms": dos capas,
                                                RMS opaco sobre el pico translúcido
  scale     "linear" | "db"                     por defecto "linear". "db": logarítmica,
                                                0 dBFS arriba y piso de -48 dBFS
  color     "track" | "accent" | "neutral"      por defecto "track" (color de la pista)
  gain      número 0.5..3                       por defecto 1. Zoom vertical solo visual
                                                (no cambia el audio), dos decimales
  barWidth  entero 1..6                         por defecto 2. Ancho de barra en px (solo "bars")
  barGap    entero 0..4                         por defecto 1. Separación en px (solo "bars")
}
```

- Los valores por defecto de `waveform` reproducen el aspecto que tenía el Estudio antes de la
  opción (relleno, espejo, pico, lineal, color de la pista, sin zoom).
- `waveform` ausente (documento v1) = valores por defecto. Lectura tolerante campo por campo,
  igual que el resto: un valor fuera de rango se acota o toma su valor por defecto y
  `validateWorkspace` lo informa como advertencia.
- Un hub v1 lee un documento v2 con los campos que conoce; si el músico cambia la apariencia en
  ese hub, el bloque `waveform` se pierde (vuelve a los valores por defecto). No hay migración:
  el hub v2 lo escribe la próxima vez que el músico cambia algo.
- Es solo visual y solo del hub: no viaja al líder ni a los followers.
- `font` ausente o con un id desconocido = tipografía de fábrica (campo por campo, con
  advertencia). Un hub sin el bloque lo pierde si el músico cambia la apariencia allí, igual que
  `waveform`. Las familias que no son IBM Plex se descargan de Google Fonts al elegirlas.

- Es del músico, no de la banda: vive **solo** en el workspace personal
  (`bandait_workspaces`). Nunca se escribe en `bandait_bands.content` (sección 7), así que un
  integrante con rol de solo lectura en una banda compartida puede cambiarla.
- Ausente = valores por defecto. Un documento sin el campo migra sin agregarlo (no provoca
  escrituras).
- Lectura tolerante: un valor dañado (tema desconocido, color inválido, radio fuera de rango)
  toma su valor por defecto campo por campo; `validateWorkspace` lo informa como advertencia,
  nunca como error.
- `accent` guarda el color elegido. La tinta de contraste y, si hace falta, el acento ajustado
  (ninguna tinta llega a 4,5:1) se calculan al aplicarlo (`services/appearance.ts`).
- Importar un JSON conserva la apariencia de quien importa.

## 9. vcsMap (versiones de canciones y setlists; opcional)

Fecha: 2026-11-27 (Web 3.0, ola 3). Campo de la raíz, solo del hub; el líder lo conserva como
campo desconocido y no lo usa. Implementación: `bandait-leader-web/src/services/versionControl.ts`.

```
vcsMap { [bandId]: BandVcs }

BandVcs {
  songs      { [songId]: EntityHistory<Song> }
  playlists  { [playlistId]: EntityHistory<Playlist> }
}

EntityHistory<T> {
  activeBranch  string                  rama ^[A-Za-z0-9_-]{1,40}$; por defecto "main"
  branches      { [rama]: commitId }     cabeza de cada rama
  commits       EntityCommit<T>[]       del más nuevo al más viejo
}

EntityCommit<T> {
  id          string                    "v_<AAAAMMDDhhmmss>_<8 hex aleatorios>", único en su historial
  branch      string
  parentId    string | null
  message     string                    hasta 160 caracteres
  authorName  string                    hasta 80 caracteres
  createdAt   string                    ISO 8601
  snapshot    T                         copia COMPLETA de la canción o del setlist
}
```

- Vive en el mismo documento que la banda: en `bandait_workspaces.workspace` para las bandas
  personales y en `bandait_bands.content` (sección 7, solo la clave de esa banda) para las
  compartidas. Como cada commit es una copia completa, el historial tiene topes:
  - **12 commits por entidad** (las cabezas de rama se conservan aunque queden fuera);
  - **256 KiB por banda** (UTF-8 de `BandVcs`);
  - **1 MiB por workspace personal**: el tope por banda baja a `1 MiB / bandas con historial`
    cuando hay más de 4.
  Al pasarse se expulsan, en este orden, los commits más viejos que no son cabeza, las cabezas
  más viejas que no son la rama activa y, por último, las cabezas activas más viejas (si era el
  último commit de una entidad, su historial desaparece).
- Borrar una canción o un setlist borra su historial. Los historiales de entidades que ya no
  existen se descartan también al escribir (`pruneWorkspaceVcs`) y al armar el documento de una
  banda compartida (`sliceBand`).
- Ausente = sin historial. Un documento sin el campo no lo agrega hasta el primer commit.
- Lectura tolerante: un commit sin `id`, `branch` o `snapshot` objeto se descarta; una rama que
  apunta a un commit inexistente se descarta; un historial sin commits válidos se descarta. Los
  campos desconocidos de cada commit se conservan. Nunca es un error de `validateWorkspace`.
- Un hub anterior a esta sección escribía hasta 48 commits por entidad sin tope en bytes; el
  primero que escribe con esta versión lo recorta. No hay migración aparte.
- Es solo del hub: no viaja al líder ni a los followers.

## 10. EquipmentItem (equipo y rider; campos opcionales desde 2026-12-03)

```
id              string
bandId          string
category        "interface" | "in_ear" | "mic" | "cabling" | "instrument"
name            string
model           string
assignedTo      string    texto libre (histórico): puesto o persona
channelRouting  string    texto libre: conectores y canales
rfFrequency     string    opcional
notes           string    opcional
memberId        string    OPCIONAL: BandMember.id del integrante que usa el equipo
output          string    OPCIONAL: salida del líder por la que recibe la señal
```

`output`:

| Valor   | Significado                                                          |
|---------|----------------------------------------------------------------------|
| `pa`    | Salidas 1-2 de la interfaz: PA / FOH                                 |
| `click` | Salida 3: clic (y voz con `VoiceConfig.output = "drummer"`) del baterista |
| `aux`   | Auxiliar o monitor de la consola (in-ear de los demás)               |
| `none`  | No recibe nada del líder (micrófono, DI, instrumento)                |

- Ausentes = sin integrante / salida sin indicar. Los datos anteriores siguen válidos: el hub
  muestra `assignedTo` cuando no hay `memberId`, o cuando el `memberId` ya no existe
  (integrante quitado). Al elegir un integrante el hub escribe también su nombre en
  `assignedTo`, para que un hub anterior lo siga mostrando.
- En una banda compartida los integrantes vienen de `bandait_band_members` con id
  `mem_<correo>` (sección 7). Al compartir una banda personal el hub reescribe cada `memberId`
  a ese id; si el integrante no tiene correo (no queda invitado) quita `memberId` y deja su
  nombre en `assignedTo`.
- La parte del integrante (voz, batería, bajo...) no es un campo: se reconoce en el texto de
  `BandMember.instrument` con las palabras clave de `fixtures/stem_names.json`
  (`bandait-leader-web/src/services/memberRoles.ts`).
- Un valor de `output` desconocido se conserva tal cual y el hub lo trata como "sin indicar".
  Nunca es un error de `validateWorkspace`.
- Es solo del hub: el líder de escritorio no lee `equipmentMap` (su ruteo ASIO, Out 1-2 PA y
  Out 3 baterista, se configura en el propio líder).

## 11. Escritura de letras (campos opcionales desde 2026-12-31)

Diseño: `docs/PLAN_CANCION_CUATRO_MODOS.md`. La letra sigue viviendo solo en
`sections[].chordpro`; el modo Escribir la edita línea por línea y no guarda otra copia.

- `Song.intent`, `Song.purpose` y `Song.looseLines` (ver 2): ausentes = sin definir. Un
  `purpose` desconocido se trata como ausente. El líder no los usa y los conserva.
- `Band.writing` (esencia de escritura de la banda):

```
style       string, hasta 1000: cómo escribe la banda
avoid       string, hasta 1000: qué evitar
references  string[]: hasta 3 Song.id de la misma banda que sirven de referencia
```

Va dentro de `Band`, no en un mapa aparte, porque `Band` viaja completa en el documento
de una banda compartida (7): un hub anterior la conserva sin conocerla. Un id de
`references` que ya no existe se ignora.

El **permiso para que la IA lea las letras no vive aquí**: lo guarda y lo comprueba el
Worker (STUDIO_V2.md 8.1).
