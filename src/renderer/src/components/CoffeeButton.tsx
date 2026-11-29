import { useEffect, useState } from 'react'

/** A cup of coffee for the Mac: while it is on, `caffeinate -d` keeps the display (and so the Mac) awake. */
export function CoffeeButton() {
  const [on, setOn] = useState(false)

  useEffect(() => {
    void window.api.awake.get().then(setOn)
    return window.api.awake.onChange(setOn)
  }, [])

  return (
    <button
      className={`coffee-btn${on ? ' on' : ''}`}
      title={on ? 'Keeping the Mac awake (caffeinate -d). Click to let it sleep' : 'Keep the Mac awake (caffeinate -d)'}
      aria-pressed={on}
      onClick={() => void window.api.awake.set(!on).then(setOn)}
    >
      <svg width="18" height="18" viewBox="0 0 20 20" aria-hidden>
        <g className="coffee-steam" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
          <path d="M7 6.5c-.8-.9-.8-1.8 0-2.7s.8-1.8 0-2.7" />
          <path d="M10.5 6.5c-.8-.9-.8-1.8 0-2.7s.8-1.8 0-2.7" />
        </g>
        <path
          d="M3.5 8.5h11v4.25a4.25 4.25 0 0 1-4.25 4.25h-2.5a4.25 4.25 0 0 1-4.25-4.25z"
          className="coffee-cup"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinejoin="round"
        />
        <path d="M14.5 9.75h1a2 2 0 0 1 0 4h-1.2" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    </button>
  )
}
