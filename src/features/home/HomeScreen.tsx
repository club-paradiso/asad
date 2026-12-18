"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
import { ModeArt } from "./ModeArt";
import { Pigeon } from "./Pigeon";
import { PhraseDesk } from "./PhraseDesk";
import { ChevronIcon } from "@/components/ui/icons";
import { Wordmark } from "@/components/brand/Wordmark";
import { useReadingSize } from "@/components/brand/ReadingSize";
import styles from "./home.module.css";

const modes = [
  { href: "/listen", title: "이어폰 통역", hint: "상대방의 말을 내 언어로 들어요." },
  { href: "/counter", title: "QR로 대화하기", hint: "두 사람이 각자 휴대폰을 써요." },
  { href: "#express", title: "한 화면으로 대화하기", hint: "한 휴대폰에서 질문과 답을 골라요." },
  { href: "/live", title: "발표 통역하기", hint: "발표를 들으며 번역을 읽어요." },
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
  const reading = useReadingSize();
  const express = useSyncExternalStore(subscribe, () => location.hash === "#express", () => false);
  return (
    <div lang="ko" data-surface="launcher" data-large-text={reading.large} className={styles.page}>
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <a href="#modes" aria-label="ASAD 홈"><Wordmark variant="compact" /></a>
          {express ? <a href="#modes">다른 방식 선택</a> : reading.control}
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
      </main>
    </div>
  );
}
