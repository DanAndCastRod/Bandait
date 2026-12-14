# Brand Core: Bandait

## Proposito
Este documento establece el nucleo estrategico de marca de **Bandait**. Reune la esencia conceptual, mision, arquetipo, posicionamiento y principios que deben sostenerse de forma consistente en codigo, interfaces web y de escritorio, documentacion tecnica, sitio publico y comunicacion con musicos.

## Esencia de Marca
**Bandait** es el sistema operativo para bandas en vivo que convierte el tiempo compartido en infraestructura confiable.

La marca opera en el equilibrio entre:
- precision de ingenieria y simplicidad de escenario
- preparacion colaborativa en la nube y autonomia total sin internet en tarima
- control maestro centralizado y libertad individual para cada musico

## Concepto Central
**"Toda la banda en el uno."**
El eje de Bandait es sincronizar relojes y estados musicales con exactitud determinista en lugar de transmitir flujos pesados de audio por redes inestables.

## Mision
Dar a bandas independientes, directores musicales e ingenieros de sonido una plataforma unificada —desde el estudio de maquetas hasta el ultimo compas del concierto— que funcione de forma predecible, legible y segura bajo presion real de tarima.

## Arquetipo
**El Roadie Digital / Ingeniero de FOH**

Rasgos fundamentales:
- previene fallos antes de que ocurran
- disena para la desconexion y la baja visibilidad
- prioriza la funcion verificada sobre la decoracion
- protege la audicion, la atencion y el flujo del concierto

## Pilares de Marca

### 1. Precision y Baja Latencia
Sincronizacion de reloj monotónico, calculo de RTT/jitter, compensacion de salida y disparo de eventos en tiempo absoluto.

### 2. Resiliencia Operativa
Funcionamiento local en la LAN del escenario, cache local en IndexedDB y motor Flywheel autonomo frente a microcortes Wi-Fi.

### 3. Ergonomia en Condiciones Hostiles
Controles amplios, tipografia tabular estable, paleta Grafito anti-fatiga y Modo Tarima OLED `#000000` para visibilidad sin deslumbramiento.

### 4. Soberania del Musico y de la Banda
Workspace *local-first* exportable en JSON, autenticacion verificada en Supabase con aislamiento por cuenta/banda e infraestructura escalable sobre Cloudflare y URiT.

## Posicionamiento
Bandait se posiciona como un **sistema operativo tecnico para ejecucion musical en vivo**, creado desde las necesidades reales del **Colectivo Releven** (`releven.cc`) y construido sobre la arquitectura tecnologica de **URiT** (`urit.services`). No es un metronomo casual de telefono ni un juguete social: es herramienta de trabajo de tarima.

## Promesa de Marca
Cada punto de contacto con Bandait debe sentirse:
- preciso
- sobrio
- legible a distancia
- resiliente ante fallos de red
- honesto respecto a lo que esta implementado y operativo

## Lo Que La Marca No Es
- no es un reproductor musical generico ni una red social para musicos
- no es decorativa, festiva ni infantil (cero emojis, cero colores pastel sin funcion)
- no es dependiente de internet durante el show en vivo
- no oculta riesgos tecnicos ni promete funciones no implementadas

## Aplicacion
Este documento sirve como referencia base para:
- copy de `landing/` y pagina de privacidad
- microcopy de interfaces en `bandait-leader-web`, `bandait-follower` y `bandait-leader`
- manuales de usuario y documentacion tecnica
- comunicacion del proyecto dentro del Colectivo Releven y URiT
