"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
import { ModeArt } from "./ModeArt";
import { Pigeon } from "./Pigeon";
import { PhraseDesk } from "./PhraseDesk";
import { ChevronIcon } from "@/components/ui/icons";
import { Wordmark } from "@/components/brand/Wordmark";
import styles from "./home.module.css";

const modes = [
  { href: "/counter", title: "QR로 대화하기", hint: "각자 휴대폰으로 말하거나 입력해요." },
  { href: "#express", title: "한 화면으로 대화하기", hint: "한 기기에서 질문과 답을 골라요." },
  { href: "/live", title: "발표 통역하기", hint: "원문과 번역을 보며 직접 통역해요." },
];

const tools = [
  { href: "/prep", title: "발표 자료와 용어 준비" },
  { href: "/booth-preflight", title: "마이크 점검" },
  { href: "/sessions", title: "지난 통역 기록" },
];

function subscribe(listener: () => void) {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
}

// Keep the existing shortcut and offline cache key. Back returns to the choices
// and unmounts the desk, clearing the previous visitor's answer.
export function HomeScreen() {
  const express = useSyncExternalStore(subscribe, () => location.hash === "#express", () => false);
  return (
    <div lang="ko" data-surface="launcher" className={styles.page}>
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <a href="#modes" aria-label="ASAD 홈"><Wordmark variant="compact" /></a>
          {express ? <a href="#modes">다른 방식 선택</a> : <Link href="/listen" className={styles.listen}>
            <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4">
              <path d="M3 16v-4a9 9 0 0 1 18 0v4"/><rect x="2" y="12" width="6" height="9" rx="2"/><rect x="16" y="12" width="6" height="9" rx="2"/>
            </svg>
            이어폰 통역 ↗
          </Link>}
        </div>
      </header>
      <main className={styles.main} id="main-content">
        {express ? <PhraseDesk /> : (
          <>
            <div className={styles.intro}>
              <h1 className={styles.title}>
                아무튼 서로 <span>알아들었으면</span>{" "}
                <strong>된 거 아닌가요?</strong>
              </h1>
              <Pigeon />
            </div>
            <nav id="modes" aria-label="통역 방식" className={styles.doors}>
              {modes.map(({ href, title, hint }) => {
                const content = (
                  <>
                    <ModeArt href={href} />
                    <span><strong>{title}</strong><span>{hint}</span></span>
                    <ChevronIcon size={22} />
                  </>
                );
                return href.startsWith("#")
                  ? <a href={href} key={href}>{content}</a>
                  : <Link href={href} key={href}>{content}</Link>;
              })}
            </nav>
            <details id="toolkit" className={styles.tools}>
              <summary>통역 준비 · 기록</summary>
              {tools.map(({ href, title }) => <Link key={href} href={href}>{title}<ChevronIcon /></Link>)}
            </details>
          </>
        )}
        <p className={styles.note}>이름·날짜·금액과 부정 표현은 반드시 사람이 확인하세요.</p>
      </main>
    </div>
  );
}
