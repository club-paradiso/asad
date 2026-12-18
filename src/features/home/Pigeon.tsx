import { useState } from "react";
import styles from "./home.module.css";

const calls = ["구구.", "Coo coo.", "ポッポ。", "퇴근 좀."];

/** Launcher-only postal mark. Never appears beside a live translation. */
export function Pigeon() {
  const [index, setIndex] = useState(0);
  return (
    <button className={styles.pigeon} type="button" onClick={() => setIndex((index + 1) % calls.length)}>
      <span className="sr-only">전서구 구 대리의 한마디</span>
      <span className={styles.bubble} lang={["ko", "en", "ja", "ko"][index]} aria-live="polite">{calls[index]}</span>
      <svg viewBox="0 0 310 180" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="4" strokeLinejoin="round" strokeLinecap="round">
        <g strokeWidth="3" strokeDasharray="5 9">
          <path d="M303 64Q250 21 238 45T278 55Q309 34 281 9"/>
        </g>
        <ellipse cx="172" cy="165" rx="95" ry="6" fill="#d2ddf5" stroke="none"/>
        <path d="M148 130l-11 30h-18m18 0-9 5m61-36 8 31h-18m18 0-8 5" strokeWidth="5"/>
        <path fill="currentColor" d="m200 112 76-35-6 14 18 2-71 42Z"/>
        <path fill="#fff" d="M139 29c-32 0-46 24-45 59 0 44 40 61 80 59 30-1 61-19 70-38-37 4-52-7-62-43-7-25-19-37-43-37Z"/>
        <path fill="#bfd1ff" d="M182 66q-40-9-32 26c9 37 72 38 98 12q-36 0-66-38Z"/>
        <path d="M187 75q-10 16-12 27m24-17q-6 11-7 19M105 87l48-22"/>
        <path fill="currentColor" d="M100 62 75 73l24 2Z"/>
        <circle cx="121" cy="60" r="4.5" fill="currentColor" stroke="none"/>
        <path d="M115 48h12"/>
        <g transform="rotate(-9 128 30)">
          <path fill="currentColor" d="M99 33 92 14q35-12 79 2l-7 20Z"/>
          <path fill="#fff" d="m99 32-25 8q34 6 63-6Z"/>
          <path d="M121 21h17m-12 5h7" stroke="white" strokeWidth="2.5"/>
        </g>
        <g transform="rotate(-14 107 110)">
          <rect x="68" y="86" width="80" height="51" rx="2" fill="white"/>
          <path d="m69 88 39 28 39-28m-78 46 25-23m52 23-25-23" strokeWidth="3"/>
          <circle cx="108" cy="115" r="6" fill="currentColor" stroke="none"/>
        </g>
        <path d="M237 137h35m-42 10h21m-36-16h15" strokeWidth="3"/>
      </svg>
    </button>
  );
}
