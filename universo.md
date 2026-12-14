# Universo de Bandait: "El Escenario Conectado"

## 1. Premisa del Universo

El universo de **Bandait** transcurre entre dos mundos complementarios de toda agrupacion musical: el **taller de preparacion** (casa, sala de ensayo, estudio compartido) y la **tarima en vivo** (escenario a oscuras, consola FOH, monitores in-ear y presion de concierto).

- **Atmosfera:** Industrial, precisa y pragmatica. Superficies de grafito mate en el estudio y negro absoluto OLED en la tarima nocturna, atravesadas por pulsos de luz turquesa o cian que marcan cada compas.
- **Conflicto Central:** El caos fisico del directo frente a la necesidad de precision matematica. Redes congestionadas, cambios improvisados de repertorio, cables sueltos y poca visibilidad. Bandait existe para absorber esa friccion sin que el publico lo note.

---

## 2. Los Tres Espacios Operativos

### 2.1. El Estudio y Web Hub (`bandait.releven.cc/hub/`)
El cuarto de maquina previo al show. Desde aqui la banda organiza su repertorio, edita letras y cifrados en ChordPro, separa stems multipista en la nube mediante Workers de Cloudflare e infraestructura URiT IA, arma setlists con transiciones y conteos, y ensaya maquetas en el Estudio DAW compartido desde cada casa.

### 2.2. La Mesa FOH: Estacion Central Lider (`bandait-leader`)
La laptop junto a la consola de sonido. Corre el reloj maestro monotónico, separa el ruteo fisico de audio por interfaz ASIO (mezcla al PA por salidas 1-2 y clic dedicado cableado para el baterista por salida 3) y levanta la red local del escenario mediante codigos QR para que ningun telefono dependa de internet durante el concierto.

### 2.3. El Terminal de Tarima: Seguidor PWA (`bandait-follower`)
Cada telefono sobre el atril o el pedestal. Se conecta escaneando el QR del lider en segundos. Opera con su propio reloj sincronizado y motor Flywheel: si el Wi-Fi cae, el musico conserva el pulso por inercia y se realinea en fase al volver la senal. El Director Musical dispone del mando de transporte concurrente directamente en su mano, mientras cada integrante adapta su visibilidad con **Grafito** o **Modo Tarima OLED (`#000000`)**.

---

## 3. Evolucion del Sistema

### Fase I: El Pulso Compartido (v1)
Concepcion inicial del reloj distribuido por NTP y eliminacion de transmision de audio por Wi-Fi para evitar jitter.

### Fase II: Protocolo v3, ChordPro y Seguridad en Vivo
Consolidacion del contrato `CONTRACT_V3.md`, reloj monotónico en nanosegundos, deduplicacion de comandos, mando concurrente LWW y autenticacion verificada en Supabase con RLS por cuenta.

### Fase III: Bandait 3.0 — Grafito, Estudio DAW e Infraestructura URiT
Adopcion del **Sistema Grafito v3** en todas las superficies, conservando **Modo Tarima OLED** para escenario nocturno; Estudio DAW multipista colaborativo, separacion de stems y analisis asistido sobre Cloudflare Workers/R2 y URiT IA dentro del **Colectivo Releven**.

---

## 4. Elementos Canonicos del Sistema

- **Las Dos Barras (`Bandait Mark`):** El uno fuerte (`#5CC8C2`) y el pulso siguiente (`#E4E7EB`). Simbolo del alineamiento ritmico de toda la banda en el uno.
- **El Motor Flywheel:** Volante de inercia ritmico en Web Audio que impide que la musica se detenga por un corte de red.
- **El Umbral `-0.5 dBFS`:** Techo de seguridad auditiva integrado en el monitoreo personal.
- **La Barra Slide-to-Panic:** Mecanismo intencional de retencion que separa un error accidental de una detencion de emergencia real.
