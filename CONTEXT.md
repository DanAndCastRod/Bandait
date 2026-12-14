# CONTEXT.md - Bandait

## Vision del Proyecto
**Bandait** es un sistema multiplataforma de sincronizacion en tiempo real para musicos en vivo, desarrollado dentro del **Colectivo Releven** (`https://releven.cc`) sobre infraestructura **URiT** (`https://urit.services`). Su proposito es eliminar el caos en el escenario manteniendo a toda la banda alineada mediante tecnologia de ultra-baja latencia.

**Problema:** Enviar audio por Wi-Fi causa latencia variable (jitter), haciendo imposible un metronomo compartido preciso.
**Solucion:** "Sincronizacion de Relojes, no de Audio." Los dispositivos acuerdan el tiempo de referencia (reloj monotónico / NTP) y ejecutan comandos en tiempo absoluto ("Tocar beat en T=1000500").

---

## Arquitectura Tecnica

### Topologia Actual (Bandait 3.0)
- **Estacion Central Lider (`bandait-leader`):** Aplicacion Python PySide6 con ruteo de hardware ASIO (salidas 1-2 a PA/FOH, salida 3 cableada para baterista), servidor Socket.IO en la LAN y codigos QR para conexion sin internet.
- **Seguidores y Control Remoto (`bandait-follower`):** PWA React + TypeScript + Vite con reloj Flywheel autonomo en Web Audio API, teleprompter ChordPro, mando concurrente del Director Musical y selector Grafito / Modo Tarima OLED (`#000000`).
- **Web Admin Hub (`bandait-leader-web`):** Plataforma React + TypeScript con Estudio DAW multipista, librerias ChordPro, setlists con transiciones, sincronizacion Supabase (Google OAuth + RLS) y separacion/analisis de stems en Cloudflare Workers + R2 (`bandait-stems-worker`).
- **Contrato de Red:** Especificado en [`bandait-protocol/CONTRACT_V3.md`](bandait-protocol/CONTRACT_V3.md).

*(Nota historica: el prototipo inicial en Flutter/Dart y `flutter_soloud` fue archivado en `_archive/flutter_legacy/`).*

---

## Estructura de Datos Clave (JSON)

### Estado de Sesion (State Object)
```json
{
  "sessionId": "x7z9-b3a1",
  "leaderIp": "192.168.1.15",
  "status": "PLAYING",
  "currentSongId": "song_05",
  "nextEventTimestamp": 1715000500123,
  "bpm": 120
}
```

### Cancion (LRC / Estructura)
```json
{
  "id": "song_05",
  "title": "Medianoche en Pereira",
  "bpm": 124,
  "segments": [
    {"label": "Intro", "bars": 8},
    {"label": "Verso A", "bars": 16}
  ],
  "lyrics": [
    {"time": 12.500, "text": "Las luces de la ciudad..."}
  ]
}
```

---

## Principios de Diseno (UX/UI)
1. **Grafito v3 + Modo Tarima OLED:** Sistema Grafito de baja fatiga por defecto (`#111316`/`#15181C` + `#5CC8C2`) y conmutador a Modo Tarima OLED (`#000000` puro + `#00FFFF`) en escenario.
2. **Fat Finger Friendly:** Botones amplios y controles seguros (`Slide-to-Stop` / `Slide-to-Panic`).
3. **Low Cognitive Load:** Informacion minima necesaria por rol.
4. **Feedback Sensorial y Cero Emojis:** Confirmacion visual y haptica de comandos criticos, 100% libre de iconos emoji.

---

## Documentos de Referencia del Proyecto
- [AGENTS.md](./AGENTS.md)
- [README.md](./README.md)
- [docs/PLAN_BANDAIT_3.0_MASTER.md](./docs/PLAN_BANDAIT_3.0_MASTER.md)
- [guia_diseño.md](./guia_diseño.md)
- [identidad.md](./identidad.md)
- [universo.md](./universo.md)
- [brand_core.md](./brand_core.md)
- [brand_voice.md](./brand_voice.md)
- [brand_aesthetic.md](./brand_aesthetic.md)
- [risk_assessment.md](./risk_assessment.md)
- [plans/](./plans)