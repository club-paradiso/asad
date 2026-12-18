export function ModeArt({ href }: { href: string }) {
  return (
    <svg viewBox="0 0 56 56" aria-hidden="true" stroke="#151932" strokeWidth="2.7" strokeLinecap="round" strokeLinejoin="round" fill="none">
      {href === "/counter" ? <g transform="rotate(-9 28 28)">
        <rect x="12" y="4" width="31" height="48" rx="6" fill="#9ebaff"/>
        <rect x="16" y="10" width="23" height="30" rx="2" fill="white" strokeWidth="2"/>
        <path d="M21 16h4v4h-4zm9 0h4v4h-4zm-9 10h4v4h-4zm10-1v3h3m-5 5h2m-6 13h5"/>
        <path d="m46 11 5-4m-4 10h6M8 32H3"/>
      </g> : href === "#express" ? <>
        <path d="M48 21H22q-5 0-5 5v13q0 5 5 5h13l10 7-1-7h4q5 0 5-5V26q0-5-5-5Z" fill="#ff957c"/>
        <path d="M8 7h26q5 0 5 5v15q0 5-5 5H21L10 40l1-8H8q-5 0-5-5V12q0-5 5-5Z" fill="white"/>
        <path d="M14 20h.1m7 0h.1m7 0h.1" strokeWidth="4"/>
      </> : <g transform="rotate(28 28 28)">
        <path d="M21 26h14l-3 24h-8Z" fill="#ffcf32"/>
        <circle cx="28" cy="17" r="13" fill="white"/>
        <path d="M16 17h24M6 16h4m-4-8 5 2m35 6h4m-5-6 4-3M28 35v3"/>
      </g>}
    </svg>
  );
}
