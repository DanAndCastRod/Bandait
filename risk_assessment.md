# Risk Assessment & Mitigation Strategies

Este documento rastrea los riesgos tecnicos y de producto de alto nivel para el proyecto Bandait, junto con las estrategias para mitigarlos.

## [CRITICO] Riesgo Critico: iOS Background Execution & WebSocket Death
**Nivel de Riesgo:** ALTO
**Impacto:** Perdida de sincronizacion en dispositivos "Seguidores" si el musico bloquea la pantalla o cambia de app. iOS cierra conexiones socket agresivamente en background.

### Descripcion
El sistema operativo iOS suspende la ejecucion de apps en background despues de unos segundos, cortando la conexion WebSocket con el Lider. Esto rompe la continuidad del metronomo o la recepcion de comandos.

### Estrategias de Mitigacion

#### 1. Wakelock (Prevencion de Bloqueo)
* **Estrategia:** Mantener la pantalla encendida siempre que el "Modo Escenario" este activo.
* **Implementacion:** Screen Wake Lock API en contextos seguros y video mudo `playsinline` (`keepawake`) en HTTP LAN (`wakeLock.ts`).
* **Trade-off:** Mayor consumo de bateria (aceptable en gigs de 1-2 horas; mitigado en pantallas OLED con Modo Tarima `#000000`).

#### 2. Web Audio Armado por Gesto del Usuario
* **Estrategia:** Desbloquear `AudioContext` dentro del gesto de entrada y ofrecer banner explicito `ACTIVAR AUDIO` cuando la sesion arranca por `auto=1` sin gesto previo.
* **Implementacion:** `flywheelClock.armAudio()` y `AudioArmButton.tsx`.

#### 3. Reconexion Agresiva y Motor Flywheel ("Catch-up")
* **Estrategia:** Si la app pierde red o vuelve de segundo plano, mantener el pulso local por inercia y resincronizar el estado y fase al reconectar.
* **Implementacion:** Oscilador/programador Web Audio local (`flywheelClock.ts`) con soft phase-alignment y reconexion Socket.IO.

#### 4. Guided Access (Solucion Operativa)
* **Estrategia:** Educar al usuario para usar "Guided Access" (Acceso Guiado) en iOS durante el show.
* **Implementacion:** Documentar la recomendacion en el manual de escenario para evitar interrupciones por notificaciones o gestos accidentales.

---

## [MEDIO] Riesgo Medio: Sincronizacion en Redes Congestionadas
**Nivel de Riesgo:** MEDIO
**Impacto:** Jitter alto en entornos con mucha interferencia RF (bares, escenarios con muchos moviles).

### Estrategias de Mitigacion
1. **Clock Drift Smoothing:** No confiar en un solo paquete NTP. Usar filtro de minimo retardo sobre ventana de muestras recientes (`clockSync.ts`).
2. **Beacon UI (Color + Forma):** Si el Jitter o perdida de enlace sube, mostrar alerta visual clara (`LOCKED`, `DEGRADED`, `UNSTABLE`, `FLYWHEEL`, `LOST`) combinando color y forma para accesibilidad.
3. **Local "Flywheel":** El metronomo de audio corre con su propio reloj de audio local (`AudioContext.currentTime`) una vez iniciado, usando la red solo para anclaje y correcciones suaves acotadas, no para disparar cada beat individualmente.
