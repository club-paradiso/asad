export function Courier({ mode }: { mode: "type" | "hear" | "wait" | "off" }) {
  return <svg className="gu-courier" data-mode={mode} viewBox="0 0 74 60" width="52" height="44" aria-hidden="true"
    stroke="#151932" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" fill="none">
    <ellipse cx="38" cy="54" rx="29" ry="3" fill="#c9cef0" stroke="none" />
    <g className="gu-head">
      <path d="M17 50c3-5 2-11 1-18C11 1 57 0 56 30q0 12 8 20Z" fill="white"/>
      <path d="M18 28 7 35l12 1" fill="#ffb537"/>
      <path d="M20 40q16 6 35-3l2 5q-17 10-37 4Z" fill="#2654ed" />
      <path d="m26 44 6 1-1 6h-7Z" fill="#ff674c"/>
      <circle cx="29" cy="28" r="2.2" fill="#151932"/>
      <path d="M25 22h9m3 11h4"/>
      <path d="M17 28C12 1 59-5 57 31h-6C53 3 19 8 21 27Z" fill="#ffda40"/>
      <rect x="46" y="23" width="14" height="17" rx="5" fill="#ffda40"/>
      <path d="M51 28v7m4-7v7"/>
    </g>
    {mode === "type" ? <>
      <g className="gu-paper"><rect x="8" y="32" width="26" height="14" rx="2" fill="white"/><path d="M13 36h16m-16 4h11" /></g>
      <path d="M5 43h33l4 11H2Z" fill="#416afb"/><path d="M10 48h22" stroke="white" strokeDasharray="2 4" />
    </> : mode === "off" ? <g fill="#ffac53">
      <path d="M12 44v-5h11v5" /><rect x="4" y="43" width="28" height="13" rx="3"/><path d="M5 48h26m-14 0v3"/>
    </g> : <path d="m63 19 5-6m-3 13 6-1" stroke="#2654ed"/>}
  </svg>;
}
