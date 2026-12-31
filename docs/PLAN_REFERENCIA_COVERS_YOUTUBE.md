# Referencia de YouTube para estudiar covers

- **Estado:** APROBADO por Daniel Castaneda el 2026-12-30
- **Fecha:** 2026-12-30
- **Autor:** Claude Code (Opus 5.5), con decisiones de Daniel Castaneda

## Problema

Para ensayar un cover, los musicos estudian una grabacion de una cancion ajena que no esta en Bandait ni en
Releven. Hoy hay que buscarla fuera, descargarla y subirla, o estudiarla en otra app sin relacion con el
setlist. Se quiere encontrar la grabacion desde Bandait y estudiarla (bucles y velocidad) en la ficha de la
cancion, en Ensayo y en el telefono de cada musico, sin descargar ni volver a subir.

## Usuarios

Integrantes de la banda que preparan covers del setlist, por su cuenta, antes del ensayo.

## Premisas (confirmadas)

1. Spotify no entrega el audio de una cancion (DRM); un enlace de Spotify solo aporta metadatos.
2. Descargar audio de YouTube (yt-dlp) viola sus terminos de servicio y es fragil desde Cloudflare. No se hace.
3. El reproductor embebido de YouTube (IFrame Player API) cumple los terminos: no copia el audio y permite
   saltar, hacer bucles por codigo y cambiar la velocidad (0,25x a 2x).
4. Los stems (minus-one, aislar un instrumento) exigen el archivo dentro de Bandait. Solo se ofrecen sobre un
   archivo que la banda ya tenga y suba (o importe desde un enlace directo de Drive o Dropbox).

## Alcance

- Campo de referencia de YouTube en la cancion: uno por cancion, la version que la banda acordo tocar.
- Buscador en la ficha de la cancion con la YouTube Data API (`search.list`, type=video), prellenado con
  titulo y artista. Se elige un video y queda guardado.
- Reproductor embebido en la ficha y en Ensayo (Hub) y en el follower (telefono), con bucle A-B y velocidad.
- Importar audio para stems desde un enlace directo (Drive o Dropbox) en la interfaz del Hub, usando el
  `source_url` que el Worker ya tiene (`bandait-stems-worker/src/mcp.ts:982`).

## Fuera de alcance

- Descargar o extraer audio de YouTube o Spotify.
- Reproductor de Spotify (exige Premium por musico y no cambia la velocidad).
- Varias referencias por cancion.
- Sincronizar el video de YouTube con el click o el transporte en vivo.

## Decisiones

| Decision | Quien | Por que |
|---|---|---|
| Caso de uso: estudiar covers ajenos | Daniel Castaneda | Es el dolor real; el audio propio ya tiene vias |
| Escuchar con bucle y velocidad, y stems solo con archivo propio | Daniel Castaneda | Cubre el estudio sin descargar de YouTube |
| Donde: ficha de cancion y Ensayo, mas telefono | Daniel Castaneda | Cada musico estudia por su cuenta desde el setlist |
| Busqueda desde Bandait con YouTube Data API | Daniel Castaneda | Evita salir a buscar y pegar enlaces |
| Una referencia por cancion | Daniel Castaneda | Todos estudian la misma version acordada |
| Enfoque completo con telefono | Daniel Castaneda | El follower es donde el musico estudia |

## Diseno

- **Datos:** `youtubeRef?: { videoId: string; title: string; channel: string; startS?: number }` en la cancion del
  Hub (`bandait-leader-web/src/types/hub.ts`), junto a `spotifyUrl`, y en su tabla de Supabase. Se guarda el
  `videoId`, no la URL.
- **Contrato:** el campo se agrega primero a `bandait-protocol/WORKSPACE_V2.md` y a
  `fixtures/workspace_v2.json`, y despues al Hub y al follower (regla del repo: contrato y fixtures antes que
  codigo).
- **Busqueda:** la llamada a `search.list` va por un endpoint del Worker `bandait-stems`, para no exponer la
  clave en el navegador. Clave nueva de la YouTube Data API como secreto del Worker. Cupo gratis: 10.000
  unidades al dia; una busqueda cuesta 100 (unas 100 busquedas al dia).
- **Reproductor:** componente compartido sobre la IFrame Player API (`youtube-nocookie.com`), con bucle A-B
  (`seekTo` al llegar a B) y velocidad (`setPlaybackRate`). En el follower se carga solo al abrir el estudio
  de la cancion, nunca en la vista de tarima ni en el camino del metronomo.
- **Escenario:** el follower servido por el lider en la LAN (`http://<ip>:4040/`) necesita internet para el
  video; sin conexion se muestra "sin conexion" y no afecta al click.

## Riesgos

- Videos con la insercion desactivada por el dueno: el reproductor da error 101/150. Se muestra el aviso y un
  enlace para abrirlo en YouTube.
- Cupo de la Data API agotado: queda la opcion de pegar el enlace a mano.
- Un iframe en el follower puede afectar el rendimiento en telefonos viejos: solo se monta en la vista de estudio.

## Criterio de terminado

- Buscar un cover desde la ficha, elegirlo y verlo guardado en otro dispositivo de la banda.
- En Ensayo y en el telefono: reproducir, marcar A-B, repetir en bucle y bajar a 0,75x.
- Importar un audio desde un enlace directo de Drive y separarlo en stems desde la interfaz.
- E2E de Playwright para la ficha y para el follower; contrato y fixtures actualizados.

## Preguntas abiertas

- Quien crea la clave de la YouTube Data API y en que proyecto de Google Cloud.
- Si el bucle A-B se guarda por musico o es compartido por la banda.

## Siguientes pasos

1. Contrato y fixtures (`WORKSPACE_V2`).
2. Hub: campo, buscador (endpoint del Worker) y reproductor en ficha y Ensayo.
3. Follower: reproductor en la vista de estudio de la cancion.
4. Importar desde enlace directo en la interfaz.
5. Coordinar con redisenar-lider-bandait, que trabaja en el mismo repo.
