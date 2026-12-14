# Identidad de Marca: Bandait

## 1. Esencia de Marca (Core)

**Bandait** (*The Live Band Operating System*) es el sistema operativo de escenario en tiempo real disenado para alinear a una agrupacion musical completa durante ensayos y presentaciones en vivo.

- **Concepto Central:** **"Sincronizacion de Relojes, no de Audio."** En lugar de luchar contra la latencia variable de enviar audio comprimido por Wi-Fi, Bandait sincroniza relojes con precision de milisegundos y deja que cada dispositivo genere o dispare su pulso y guias localmente.
- **Origen y Ecosistema:** Proyecto tecnologico del **Colectivo Releven** (`https://releven.cc`, `https://bandait.releven.cc`) respaldado por la infraestructura en la nube, workers de audio y servicios compartidos de **URiT** (`https://urit.services`).
- **Naturaleza del Producto:** Herramienta de ingenieria musical y rigor escenico compuesta por una Estacion Central Lider (desktop ASIO), un Web Admin Hub colaborativo (preparacion, estudio DAW, setlists y stems) y un Terminal Seguidor PWA para los musicos en tarima.

---

## 2. Mision

Eliminar la friccion tecnica, el desorden de papeles y la desincronizacion en tarima para que la banda pueda concentrarse por completo en tocar. Bandait entrega tiempo exacto, direccion visual clara y retorno seguro incluso cuando la red del recinto falla.

---

## 3. Arquetipo: El Roadie Digital

Bandait encarna al **tecnico de escenario e ingeniero de audio confiable**:
- **Confiable bajo presion:** Asume que el Wi-Fi se va a caer, que habra humo, poca luz y manos ocupadas.
- **Directo y funcional:** No adorna ni estorba; muestra lo necesario en el instante exacto.
- **Protector del musico:** Cuida el oido (limitador a -0.5 dBFS), cuida la vista (Grafito v3 / Modo Tarima OLED) y protege el show (Slide-to-Panic y Flywheel autonomo).

---

## 4. Pilares de Identidad

1. **Precision Temporal:** Reloj maestro monotónico, calibracion NTP local y arranque en fase en el primer pulso del compas.
2. **Resiliencia en Escenario:** Arquitectura *offline-first* y motor Flywheel autonomo; si cae el enlace de red, el tempo sigue sonando sin cortes.
3. **Claridad Cognitiva:** En tarima, cero ruido visual. Cada integrante ve lo propio de su rol: pulso, compas, seccion, letra y acordes en ChordPro.
4. **Control Compartido y Seguro:** Mando concurrente entre la consola FOH y el smartphone del director, con protecciones mecanicas ante toques accidentales.

---

## 5. Tono de Voz

- **Tecnico pero pragmatico:** Habla el idioma real de la tarima (`BPM`, `compas`, `in-ear`, `PA`, `FOH`, `salida 3`, `retorno`, `clic`).
- **Sobrio y directo:** Frases cortas, verificables, sin promesas comerciales vacias ni tecnicismos internos expuestos al usuario final.
- **Cero Emojis:** Identidad estrictamente tipografica y vectorial. Toda senal visual usa iconografia tecnica SVG o texto monoespaciado normalizado.

---

## 6. Relacion en el Ecosistema

| Entidad | Rol | Relacion con Bandait |
| :--- | :--- | :--- |
| **Colectivo Releven** (`releven.cc`) | Colectivo sonoro y casa creativa | Origen de las necesidades reales en escenario (bandas del colectivo) y marca publica bajo `bandait.releven.cc`. |
| **URiT** (`urit.services`) | Casa matriz tecnologica e infraestructura | Proveedor de arquitectura edge en Cloudflare, Workers de stems/audio, integracion de IA y estandares de ingenieria. |
| **Bandait** (`bandait.releven.cc`) | Plataforma operativa en vivo | Ecosistema integrado: Desktop Leader, Web Admin Hub, Follower PWA y Worker de Stems/Estudio. |
