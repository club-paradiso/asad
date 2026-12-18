import type { ReactNode } from "react";
import styles from "./desk.module.css";

const lines = {
  travel: "구 대리, 해외 출장 중.",
  listen: "귀에 쏙, 구구!",
  qr: "전서구도 QR 씁니다.",
  live: "마이크 먹지 마세요.",
  express: "목 아끼세구.",
  prep: "벼락치기 환영.",
  check: "아, 아, 구구.",
  archive: "새라서 적어 둡니다.",
};

type Desk = keyof typeof lines;

// The aside is separate from headings, instructions, and translated content.
export function DeskTitle({ desk, children }: { desk: Desk; children: ReactNode }) {
  const audio = desk === "listen" || desk === "check";
  const mic = desk === "live" || desk === "check";
  const paper = desk === "travel" || desk === "archive" || desk === "prep";
  return (
    <div className={styles.title} lang="ko">
      <div>
        <p className={styles.quip}><span className="sr-only">구 대리의 한마디. </span>{lines[desk]}</p>
        {children}
      </div>
      <svg viewBox="0 0 120 90" aria-hidden="true" stroke="#151932" strokeWidth="3.4" fill="none"
        strokeLinejoin="round" strokeLinecap="round">
        <path d="M13 80h97m-85 6h65" strokeWidth="2.4"/>
        <path d="M33 79q9-12 6-29C27 5 95 4 95 45q0 19 12 34Z" fill="#fff"/>
        <path d="M37 63q25 10 59-7l3 8q-30 19-64 7Z" fill="#2654ed"/>
        <path d="m51 68 10 1-1 10H48Z" fill="#ff7057"/>
        <path d="m37 42-18 10 20 1Z" fill="#ffb52d"/>
        <circle cx="55" cy="43" r="3.6" fill="#151932"/>
        <path d="M46 34h17m4 18h5" />
        {audio ? <g fill="#ffd339">
          <path d="M34 41C32-7 101-4 96 47H84C89 5 43 6 41 40Z"/>
          <rect x="79" y="31" width="23" height="28" rx="9"/>
          <path d="M86 38v14m5-14v14" strokeWidth="2"/>
          <path d="M10 36V18l13-3v15M9 36h-5m18-6h-5"/>
        </g> : <g transform="rotate(-9 67 23)">
          <path d="M39 28 37 11Q65 0 94 12l-3 18Z" fill="#2654ed"/>
          <path d="M84 27q-35 10-62 2 4-8 62-2Z" fill="#2654ed"/>
          <path d="M57 16h10" stroke="#ffd339" strokeWidth="5"/>
        </g>}
        {mic ? <g transform="rotate(-20 21 63)">
          <rect x="18" y="64" width="7" height="18" fill="#a9beff"/>
          <circle cx="21" cy="62" r="10" fill="#ff7857"/>
          <path d="M14 60h14" strokeWidth="2"/>
        </g> : paper ? <g fill="#ffd339">
          <path d="M6 80V52h17l5 6h16v22Z"/><path d="m6 79 6-15h38l-7 15Z"/>
        </g> : desk === "qr" ? <g transform="rotate(-12 24 66)" fill="#fff">
          <rect x="8" y="47" width="28" height="34" rx="3"/>
          <path d="M15 54h2v2h-2Zm11 0h2v2h-2ZM15 64h2v2h-2Zm10 0v4h4m-9 6h5"/>
        </g> : desk === "express" ? <path d="M5 19h25v16h-6l3 6-11-6H5Z" fill="#ffd339"/> : null}
        <path d="M80 79q-2-13 14-12l15 12Z" fill="#a7c2ff"/>
        <path d="m102 22 7-10m-3 18 10-4" stroke="#2654ed"/>
      </svg>
    </div>
  );
}
