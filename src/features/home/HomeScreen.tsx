"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
import { ModeArt } from "./ModeArt";
import { Pigeon } from "./Pigeon";
import { TravelDesk } from "./TravelDesk";
import { PhraseDesk } from "./PhraseDesk";
import { ChevronIcon } from "@/components/ui/icons";
import { LauncherBar } from "@/components/brand/LauncherBar";
import { useReadingSize } from "@/components/brand/ReadingSize";
import { useOnline } from "@/hooks/useOnline";
import styles from "./home.module.css";

const modes = [
  { href: "/listen", title: "이어폰 통역", hint: "상대방의 말을 내 언어로 들어요." },
  { href: "/counter", title: "QR로 대화하기", hint: "각자 휴대폰으로 대화해요." },
  { href: "#express", title: "한 화면으로 대화하기", hint: "휴대폰 한 대로 묻고 답해요." },
  { href: "/live", title: "발표 통역하기", hint: "발표를 실시간 자막으로 봐요." },
];

const offlineModes = [
  { href: "#express", title: "한 화면으로 대화하기", hint: "17개 언어로 질문과 답을 골라요." },
  { href: "/listen", title: "글로 번역하기", hint: "준비된 문장 또는 받은 번역팩을 써요." },
  { href: "/live", title: "발표 통역하기", hint: "미리 받은 파일로 한국어를 영어로 바꿔요." },
];

function subscribe(listener: () => void) {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
}

// Keep the existing shortcut and offline cache key. Back returns to the choices
// and unmounts the desk, clearing the previous visitor's answer.
export function HomeScreen() {
  const online = useOnline();
  const reading = useReadingSize();
  const hash = useSyncExternalStore(subscribe, () => location.hash, () => "");
  const express = hash === "#express" || hash === "#travel";
  return (
    <div lang="ko" data-surface="launcher" data-large-text={reading.large} className={styles.page} data-home={!express}>
      <LauncherBar reading={reading.control} home express={express} />
      <main className={styles.main} id="main-content">
        {hash === "#travel" ? <TravelDesk /> : express ? <PhraseDesk /> : (
          <>
            <div className={styles.intro}>
              <h1 className={styles.title}>
                아무튼 서로 <span>알아들었으면</span>{" "}
                <strong>된 거 아닌가요?</strong>
              </h1>
              <Pigeon />
            </div>
            <div className="self-center">
              <nav id="modes" aria-label="통역 방식" className={styles.doors} data-offline={!online}>
                {!online && <p role="status" className="font-semibold">오프라인 · QR 대화는 인터넷이 필요해요.</p>}
                {(online ? modes : offlineModes).map(({ href, title, hint }) => {
                  const content = (
                    <>
                      <ModeArt href={href} textOnly={!online && href === "/listen"} />
                      <span><strong>{title}</strong><span>{hint}</span></span>
                      <ChevronIcon size={22} />
                    </>
                  );
                  return !online || href.startsWith("#")
                    ? <a href={href} key={href}>{content}</a>
                    : <Link href={href} key={href}>{content}</Link>;
                })}
              </nav>
              <a className={styles.travel} href="#travel">✈ 여행 회화 · 인터넷 없이 40문장</a>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
