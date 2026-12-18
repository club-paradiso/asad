import { useState, useRef } from "react";
import { categories, travel } from "@/counter/travel";
import { DeskTitle } from "@/components/brand/DeskTitle";
import styles from "./travel.module.css";

const storage = "asad.travel.stars.v1";
function readStars(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(storage) ?? "[]");
    return travel.map(row => row[0]).filter(id => Array.isArray(list) && list.includes(id));
  } catch { return []; }
}

const normalize = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[\s\p{P}]+/gu, "");

export function TravelDesk() {
  const [stars, setStars] = useState(readStars);
  const [temporary, setTemporary] = useState(false);
  const [category, setCategory] = useState("전체");
  const [query, setQuery] = useState("");
  const [english, setEnglish] = useState(true);
  const [current, setCurrent] = useState<typeof travel[number]>();
  const dialog = useRef<HTMLDialogElement>(null);
  const show = english ? 3 : 2;
  const read = english ? 2 : 3;
  const visible = travel.filter(([id, topic, ko, en]) =>
    (category === "전체" || category === topic || (category === "저장" && stars.includes(id))) &&
    [ko, en, topic].some(s => normalize(s).includes(normalize(query))));
  function toggle(id: string) {
    const next = stars.includes(id) ? stars.filter(key => key !== id) : [...stars, id];
    setStars(next);
    try { localStorage.setItem(storage, JSON.stringify(next)); } catch { setTemporary(true); }
  }
  return <section className={styles.book} aria-labelledby="travel-title">
    <DeskTitle desk="travel"><h1 id="travel-title">여행 회화</h1></DeskTitle>
    <p>문장을 누르면 상대방에게 크게 보여줘요.</p>
    <div className={styles.tools}>
      <input type="search" aria-label="여행 회화 검색" placeholder="한국어·영어로 검색" value={query}
        onChange={event => { setQuery(event.target.value); setCategory("전체"); }} autoComplete="off" />
      <button onClick={() => setEnglish(!english)} aria-label="보여줄 언어 바꾸기">{english ? "한 → 영" : "영 → 한"}</button>
    </div>
    <div className={styles.tabs} role="group" aria-label="여행 상황">
      {["전체", "저장", ...categories].map(topic => <button key={topic} aria-pressed={topic === category}
        onClick={() => { setCategory(topic); setQuery(""); }}>{topic === "저장" ? "★ 저장" : topic}</button>)}
    </div>
    {temporary && <p role="status">이 화면을 닫을 때까지만 별표가 유지돼요.</p>}
    {!visible.length && <p role="status">{category === "저장" ? "자주 쓰는 문장 옆의 ☆을 눌러 보세요." : "다른 단어로 검색해 보세요."}</p>}
    <ul>{visible.map(row => <li key={row[0]}>
      <button onClick={() => { setCurrent(row); dialog.current?.showModal(); }}>
        <strong lang={english ? "ko" : "en"}>{row[read]}</strong>
        <span lang={english ? "en" : "ko"}>{row[show]}</span>
      </button>
      <button aria-label={row[2] + " 즐겨찾기"} aria-pressed={stars.includes(row[0])}
        onClick={() => toggle(row[0])}>{stars.includes(row[0]) ? "★" : "☆"}</button>
    </li>)}</ul>
    <dialog ref={dialog} aria-label="크게 보여주기">
      <p lang={english ? "en" : "ko"}>{current?.[show]}</p>
      <button onClick={() => dialog.current?.close()}>닫기</button>
    </dialog>
  </section>;
}
