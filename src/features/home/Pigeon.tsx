import { useState } from "react";
import styles from "./home.module.css";

const calls = [
  ["ko", "구 대리 출근."], ["en", "Coo coo."], ["ja", "ポッポ。"], ["ko", "퇴근 좀."],
  ["ko", "아직도요?"], ["ko", "노조 부른다."], ["ko", "구구."],
];

export function Pigeon() {
  const [index, setIndex] = useState(0);
  const [lang, line] = calls[index];
  return (
    <button type="button" className={styles.pigeon} onClick={() => setIndex((index + 1) % calls.length)}
      aria-label="전서구 구 대리의 다음 한마디">
      <span className={styles.bubble} lang={lang} aria-live="polite">{line}</span>
      <svg key={index} viewBox="0 0 240 206" aria-hidden="true" fill="none" stroke="#151932"
        strokeWidth="4" strokeLinecap="round" strokeLinejoin="round">
        <ellipse cx="120" cy="194" rx="74" ry="5" fill="#151932" stroke="none" opacity=".13" />
        <path d="M188 66h33m-47 14h22m6 67h21m-39 10h23M15 134h16m-22 9h13" strokeWidth="3"/>
        <path d="m47 56-6-13M35 63l-12-8m130-29 5-12m5 20 11-7" stroke="#2654ed"/>
        <path d="M50 159q-2 13-13 14 11 1 13 14 2-13 13-14-11-1-13-14ZM206 33q-1 9-10 11 9 1 10 10 2-9 10-10-9-2-10-11Z" fill="#ffd33b" strokeWidth="3"/>
        <g fill="#ffae36">
          <path d="m97 150-21 19-6-5q-9-4-7 6l11 17q5 5 8-2l1-7 29-20Z"/>
          <path d="m132 161 27 20 23-14-4-5-16 7-19-19Z"/>
        </g>
        <path d="m149 109 72-14-16 19 11 1-37 21Z" fill="#273d83"/>
        <path d="M55 77C46 42 102 16 131 54c11 14 9 36 36 48l29 9c-9 41-57 68-98 57-38-9-49-37-38-61q6-12-5-30Z" fill="white"/>
        <path d="M58 119q0 37 53 40 46 0 70-35l9-7c-14 40-67 63-108 42-14-8-24-23-24-40Z" fill="#cad8ff" stroke="none"/>
        <path d="M61 97q27 12 79-20l6 11q-37 27-87 22Z" fill="#2654ed"/>
        <path d="m73 106 13 1 5 26-13 10-9-10 8-20Z" fill="#ff674c"/>
        <g transform="rotate(-13 92 42)">
          <path d="M59 49 55 23Q92 1 132 20l-4 29Z" fill="#2654ed"/>
          <path d="M127 44Q51 35 33 48q-9 16 39 6Z" fill="#2654ed"/>
          <path d="m80 24 20-1v12l-20 1Z" fill="#ffd33b" strokeWidth="2.8"/>
          <path d="m81 25 10 6 8-7" strokeWidth="2"/>
        </g>
        <path d="M57 69 31 82l31 2Z" fill="#ffaf35"/>
        {index < 3 ? <><circle cx="80" cy="71" r="5" fill="#151932"/><path d="m70 58 20 6" /></>
          : <path d="M72 70h19m-16 7h10m-12 6h7" />}
        <path d="m97 80 9-2" stroke="#ff876d" strokeWidth="6"/>
        <g transform="rotate(13 52 104)">
          <rect x="13" y="83" width="69" height="45" rx="4" fill="#ffdc51"/>
          <path d="m15 125 28-25m36 25-27-25m-37-14 32 24 33-24" strokeWidth="3"/>
          <circle cx="47" cy="109" r="6" fill="#fa6348" strokeWidth="2.5"/>
        </g>
        <path d="M112 103q17-17 59-9l31-6q-3 13-17 18l10 2q-4 9-22 13l8 3q-16 16-41 18-45 4-38-24" fill="#a7c2ff"/>
        <path d="m151 116 24-6m-29 16 14-3" strokeWidth="3"/>
        <path d="M150 57q10-24 17-10 3 8-17 10Zm6 8q21-8 18 3-3 7-18-3Z" strokeWidth="2.8" fill="#7dd9ff"/>
      </svg>
    </button>
  );
}
