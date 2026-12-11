// Geometric pictures drawn in the page: a grid of circles, quarter circles, triangles, stripes and rings in a fixed
// palette. Each picture is worked out from its seed (a section, group or question id), so the same question always
// gets the same picture and nothing has to be generated or downloaded.

// Restrained on purpose: bone and grey carry every picture, and each one gets a single muted accent.
const NEUTRAL = ['#e6e2d9', '#8a8a86', '#3a3a38']
const ACCENT = ['#c8553d', '#d2a03c', '#4a67c9', '#5f9e8f']
const GROUND = '#0b0b0b'

function rng(seed: string) {
  let h = 2166136261
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619)
  return () => {
    h += 0x6d2b79f5
    let t = h
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function GeoArt({ seed, cols = 4, rows = 3, className }: { seed: string; cols?: number; rows?: number; className?: string }) {
  const next = rng(seed)
  const pick = <T,>(list: T[]) => list[Math.floor(next() * list.length)]
  const accent = pick(ACCENT)
  const colours = [...NEUTRAL, NEUTRAL[0], accent]
  const cells = []
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      const a = pick(colours)
      const b = pick([...colours.filter((c) => c !== a), GROUND, GROUND])
      const turn = pick([0, 90, 180, 270])
      const kind = next() < 0.18 ? 9 : Math.floor(next() * 9) // some cells stay empty, so the picture can breathe
      const key = `${x}-${y}`
      const g = (children: React.ReactNode, ground = b) => (
        <g key={key} transform={`translate(${x} ${y}) rotate(${turn} 0.5 0.5)`}>
          <rect width="1" height="1" fill={ground} />
          {children}
        </g>
      )
      if (kind === 0) cells.push(g(<circle cx="0.5" cy="0.5" r="0.5" fill={a} />))
      else if (kind === 1) cells.push(g(<path d="M0 0H1A1 1 0 0 1 0 1Z" fill={a} />))
      else if (kind === 2) cells.push(g(<path d="M0 0H1A0.5 0.5 0 0 1 0 0Z M0 1A0.5 0.5 0 0 1 1 1Z" fill={a} />))
      else if (kind === 3) cells.push(g(<path d="M0 0H1L0 1Z" fill={a} />))
      else if (kind === 4)
        cells.push(
          g(
            [0, 1, 2].map((i) => <rect key={i} x="0" y={i * 0.4} width="1" height="0.2" fill={a} />),
            GROUND,
          ),
        )
      else if (kind === 5)
        cells.push(
          g(
            <>
              <circle cx="0.5" cy="0.5" r="0.5" fill={a} />
              <circle cx="0.5" cy="0.5" r="0.32" fill={b === a ? GROUND : b} />
              <circle cx="0.5" cy="0.5" r="0.14" fill={a} />
            </>,
            GROUND,
          ),
        )
      else if (kind === 6) cells.push(g(<path d="M0 1A1 1 0 0 1 1 0V1Z" fill={a} />))
      else if (kind === 7)
        cells.push(
          g(
            [0.25, 0.75].flatMap((cx) => [0.25, 0.75].map((cy) => <circle key={`${cx}${cy}`} cx={cx} cy={cy} r="0.13" fill={a} />)),
            GROUND,
          ),
        )
      else if (kind === 9) cells.push(g(null, GROUND))
      else cells.push(g(<rect x="0.25" y="0.25" width="0.5" height="0.5" fill={a} />, GROUND))
    }
  return (
    <svg className={className} viewBox={`0 0 ${cols} ${rows}`} preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false" shapeRendering="geometricPrecision">
      {cells}
    </svg>
  )
}
