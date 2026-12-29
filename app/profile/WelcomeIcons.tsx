const INK = '#111111'
const PAPER = '#ffffff'

const svgProps = {
  width: 44,
  height: 44,
  viewBox: '0 0 44 44',
  fill: 'none',
  strokeWidth: 1.2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
  style: { flexShrink: 0 },
} as const

/** A passport with a boarding pass tucked behind it. */
export function PassportIcon() {
  return (
    <svg {...svgProps}>
      <g transform="rotate(14 27 20)" stroke={INK}>
        <rect x="19" y="4" width="16" height="31" rx="1.5" fill={PAPER} />
        <path d="M31.5 9v3M31.5 15v6M31.5 24v2" />
      </g>
      <rect x="7" y="9" width="22" height="30" rx="2" fill={INK} stroke={PAPER} strokeWidth="2.4" />
      <rect x="7" y="9" width="22" height="30" rx="2" fill={INK} stroke={INK} />
      <g stroke={PAPER} strokeWidth="1">
        <circle cx="18" cy="21" r="6" />
        <ellipse cx="18" cy="21" rx="2.6" ry="6" />
        <path d="M12 21h12M13.5 32h9M15.5 35h5" />
      </g>
    </svg>
  )
}

/** Two credit cards, one black and one white. */
export function CardsIcon() {
  return (
    <svg {...svgProps}>
      <g transform="rotate(-12 22 18)">
        <rect x="7" y="7" width="30" height="19" rx="2" fill={INK} stroke={INK} />
        <path d="M11 11.5h7" stroke={PAPER} strokeWidth="1" />
      </g>
      <rect x="7" y="17" width="31" height="20" rx="2" fill={PAPER} stroke={PAPER} strokeWidth="3.6" />
      <rect x="7" y="17" width="31" height="20" rx="2" fill={PAPER} stroke={INK} />
      <g stroke={INK}>
        <rect x="11" y="21.5" width="6" height="4.6" rx="0.8" />
        <path d="M14 21.5v4.6M11 32h4M18 32h4" strokeWidth="1" />
        <circle cx="29.2" cy="31" r="2.6" fill={INK} />
        <circle cx="32.4" cy="31" r="2.6" strokeWidth="1" />
      </g>
    </svg>
  )
}
