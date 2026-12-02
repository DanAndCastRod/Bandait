import React from 'react'
import { chordPitchClasses, parseChordName, type GuitarShape } from '../../services/chordShapes'

const STRINGS = 6
const FRETS = 5

/**
 * Diagrama de guitarra: 6 cuerdas (de la 6a a la 1a, izquierda a derecha) y 5 trastes desde
 * `baseFret`. X = no suena, O = al aire; la cejilla es una barra. Colores del tema del Estudio.
 */
export const GuitarDiagram: React.FC<{ name: string; shape: GuitarShape | null; size?: number }> = ({ name, shape, size = 132 }) => {
  if (!shape) {
    return (
      <div className="stu-chord-none" style={{ width: size }}>
        Sin diagrama para {name}
      </div>
    )
  }
  const w = 100
  const h = 118
  const left = 16
  const right = 84
  const top = 26
  const fretH = 17
  const stringX = (i: number) => left + (i * (right - left)) / (STRINGS - 1)
  const fretY = (k: number) => top + k * fretH
  const rel = (fret: number) => fret - shape.baseFret + 1
  return (
    <svg className="stu-chord-guitar" viewBox={`0 0 ${w} ${h}`} width={size} height={(size * h) / w} role="img" aria-label={`Digitación de ${name} en guitarra`} data-testid="chord-guitar">
      {shape.baseFret === 1 ? (
        <rect x={left - 1} y={top - 3} width={right - left + 2} height={3} className="stu-chord-nut" />
      ) : (
        <text x={left - 5} y={fretY(0) + fretH * 0.7} className="stu-chord-base" textAnchor="end">
          {shape.baseFret}
        </text>
      )}
      {Array.from({ length: FRETS + 1 }, (_, k) => (
        <line key={`f${k}`} x1={left} x2={right} y1={fretY(k)} y2={fretY(k)} className="stu-chord-line" />
      ))}
      {Array.from({ length: STRINGS }, (_, i) => (
        <line key={`s${i}`} x1={stringX(i)} x2={stringX(i)} y1={top} y2={fretY(FRETS)} className="stu-chord-line" />
      ))}
      {shape.frets.map((fret, i) =>
        fret <= 0 ? (
          <text key={`m${i}`} x={stringX(i)} y={top - 8} className="stu-chord-mark" textAnchor="middle">
            {fret === 0 ? 'O' : 'X'}
          </text>
        ) : null
      )}
      {shape.barre && (
        <rect
          x={stringX(shape.barre.from) - 5}
          y={fretY(rel(shape.barre.fret) - 1) + fretH / 2 - 5}
          width={stringX(shape.barre.to) - stringX(shape.barre.from) + 10}
          height={10}
          rx={5}
          className="stu-chord-dot"
        />
      )}
      {shape.frets.map((fret, i) => {
        if (fret <= 0) return null
        const r = rel(fret)
        if (r < 1 || r > FRETS) return null
        if (shape.barre && fret === shape.barre.fret && i >= shape.barre.from && i <= shape.barre.to) return null
        return <circle key={`d${i}`} cx={stringX(i)} cy={fretY(r - 1) + fretH / 2} r={5.2} className="stu-chord-dot" />
      })}
    </svg>
  )
}

const WHITE_PCS = [0, 2, 4, 5, 7, 9, 11]
const BLACK_PCS = [1, 3, 6, 8, 10]
/** Posicion de cada negra en unidades de tecla blanca, dentro de una octava. */
const BLACK_X: Record<number, number> = { 1: 0.65, 3: 1.75, 6: 3.6, 8: 4.7, 10: 5.8 }

/**
 * Teclado de dos octavas desde Do con las notas del acorde marcadas (la raiz en el acento). Las
 * notas van a partir de la raiz, en la primera octava que la contiene.
 */
export const KeyboardDiagram: React.FC<{ name: string; size?: number }> = ({ name, size = 196 }) => {
  const chord = parseChordName(name)
  if (!chord) {
    return (
      <div className="stu-chord-none" style={{ width: size }}>
        Sin teclado para {name}
      </div>
    )
  }
  const pcs = chordPitchClasses(chord)
  // Semitonos absolutos (0..23) desde Do: la raiz en la primera octava y cada nota encima de la anterior.
  const notes: number[] = []
  let prev = -1
  for (const pc of pcs) {
    let n = pc
    while (n <= prev) n += 12
    notes.push(n)
    prev = n
  }
  const lit = new Set(notes.filter((n) => n < 24))
  const root = notes[0]
  const keyW = 10
  const whites = 14
  const w = whites * keyW
  const h = 46
  return (
    <svg className="stu-chord-keys" viewBox={`0 0 ${w} ${h}`} width={size} height={(size * h) / w} role="img" aria-label={`Notas de ${name} en el teclado`} data-testid="chord-keyboard">
      {Array.from({ length: whites }, (_, k) => {
        const octave = Math.floor(k / 7)
        const n = octave * 12 + WHITE_PCS[k % 7]
        return (
          <rect
            key={`w${k}`}
            x={k * keyW + 0.5}
            y={0.5}
            width={keyW - 1}
            height={h - 1}
            rx={1.5}
            className={lit.has(n) ? (n === root ? 'stu-key-white stu-key-root' : 'stu-key-white stu-key-on') : 'stu-key-white'}
          />
        )
      })}
      {[0, 1].flatMap((octave) =>
        BLACK_PCS.map((pc) => {
          const n = octave * 12 + pc
          return (
            <rect
              key={`b${n}`}
              x={(octave * 7 + BLACK_X[pc]) * keyW}
              y={0}
              width={keyW * 0.7}
              height={h * 0.6}
              rx={1.2}
              className={lit.has(n) ? (n === root ? 'stu-key-black stu-key-root' : 'stu-key-black stu-key-on') : 'stu-key-black'}
            />
          )
        })
      )}
    </svg>
  )
}
