export type ChordInstrument = 'guitar' | 'keys'

/**
 * Misma clave que la vista LETRA del Estudio: el instrumento de los diagramas es una preferencia
 * del navegador, no de la vista (elegir TECLADO en el Estudio lo deja en TECLADO en Ensayo).
 */
const CHORD_INSTRUMENT_KEY = 'bandait_studio_chord_instrument'
/** Diagramas visibles en el prompter de ENSAYO (encendidos salvo que el musico los oculte). */
const CHORD_PANEL_KEY = 'bandait_rehearsal_chord_diagrams'

export function readChordInstrument(): ChordInstrument {
  try {
    return localStorage.getItem(CHORD_INSTRUMENT_KEY) === 'keys' ? 'keys' : 'guitar'
  } catch {
    return 'guitar'
  }
}

export function writeChordInstrument(value: ChordInstrument): void {
  try {
    localStorage.setItem(CHORD_INSTRUMENT_KEY, value)
  } catch {
    // Sin almacenamiento: dura lo que la pestana.
  }
}

export function readChordPanel(): boolean {
  try {
    return localStorage.getItem(CHORD_PANEL_KEY) !== 'off'
  } catch {
    return true
  }
}

export function writeChordPanel(on: boolean): void {
  try {
    localStorage.setItem(CHORD_PANEL_KEY, on ? 'on' : 'off')
  } catch {
    // Sin almacenamiento: dura lo que la pestana.
  }
}
