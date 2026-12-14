# Brand Voice: Bandait

## Rol del Documento
Este archivo define como habla **Bandait** en su landing publica, interfaces del Web Hub, terminal del Follower en vivo, desktop Leader, alertas de error y documentacion tecnica.

## Tono Base
La voz de Bandait debe ser:
- directa y tecnica
- mecanica y precisa
- pragmatica, orientada a resolver en escenario
- sobria y respetuosa del tiempo del musico
- transparente sobre estados reales (conectado, sin red, no disponible, pendiente)

## Principios de Escritura
- explicar primero el beneficio operativo concreto ("Si se cae el Wi-Fi, el tempo sigue sonando").
- usar el vocabulario real de escenario y sonido en espanol neutro/latinoamericano natural.
- mantener microcopy breve en tarima (etiquetas en mayusculas o monoespaciadas claras para lectura rapida).
- nunca exponer nombres internos de variables de entorno, rutas de compilacion o jerga de depuracion en la interfaz publica (por ejemplo, evitar `VITE_*` en vistas de usuario final; explicar en lenguaje claro que accion tomar).
- prohibicion absoluta de emojis en textos, botones, alertas o documentos.

## Registro

### Si
- frases cortas con verbo de accion ("Escanea el QR", "Mantén presionado", "Abrir el Hub").
- explicaciones honestas de estado ("Sin red · sigue en tiempo", "Inicio con Google no disponible en este despliegue").
- datos tecnicos concretos cuando aportan certeza (`120 BPM`, `RTT`, `Jitter`, `-0.5 dBFS`, `Salida 3`).
- claridad sobre limites y privacidad ("Tus datos no salen de este navegador salvo al iniciar sesion en la nube").

### No
- adjetivos exagerados de marketing ("revolucionario", "magico", "increible").
- lenguaje informal excesivo o infantil.
- iconos emoji o simbolos decorativos innecesarios.
- mensajes ambiguos de error que no indican que puede hacer el musico a continuacion.

## Voz por Contexto

### Landing Publica (`bandait.releven.cc`)
Clara, visual y concreta. Muestra que hace Bandait en 3 segundos: preparacion en el Hub, montaje en un minuto con QR y estabilidad en tarima aunque falle la red.

### Web Admin Hub (`/hub/`)
Voz de consola de estudio y administracion. Etiquetas tecnicas claras (`SETLISTS`, `CANCIONES`, `ENSAYO`, `ESTUDIO`, `APARIENCIA`), confirmaciones explicitas antes de acciones destructivas y mensajes comprensibles cuando falta configuracion de nube.

### Terminal Follower (`/app/` y LAN)
Maxima economia de palabras. Lectura instantanea a un metro de distancia o en condiciones de poca luz (`ENLACE ACTIVO`, `FLYWHEEL ACTIVO`, `ACTIVAR AUDIO`, `SILENCIO LOCAL`, `PANIC`).

### Politica de Privacidad y Manuales
Lenguaje llano, verificable y sin rodeos. Explica exactamente que dato se guarda en el dispositivo, que dato viaja en red local y que proveedores operan la nube.

## Campos Semanticos Recomendados
- pulso, compas, tempo, entrada, conteo
- tarima, consola, FOH, retorno, in-ear
- lider, seguidor, directorio, setlist, stem
- enlace, realineacion, volante de inercia, respaldo, local

## Campos Semanticos a Evitar
- magia, vibra, energia cosmica, potencia ilimitada
- palabras vacias de software corporativo ("sinergia", "ecosistema disruptivo", "disfrutar la experiencia")
- acronimos internos de configuracion en mensajes de cara al usuario final

## Test de Consistencia
Un texto esta alineado con Bandait si:
- un musico nervioso antes de salir a tocar lo entiende en menos de dos segundos
- indica con honestidad que esta ocurriendo o que paso alternativo seguir
- no contiene ningun emoji ni adorno superfluo
- suena a manual de taller bien escrito y a mesa de sonido confiable
