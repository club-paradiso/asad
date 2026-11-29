"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Wordmark } from "@/components/brand/Wordmark";
import { COUNTER_LANGUAGES, findLanguage } from "@/counter/languages";
import { counterPreferencesStore } from "@/features/counter/preferences";
import { useLocalStore } from "@/lib/local-store";
import { BRAND } from "@/lib/brand";
import styles from "./home.module.css";

const workflows = [
  {
    href: "/counter",
    title: "창구 대화",
    titleEn: "Counter conversation",
    context: "민원 창구 · 안내 데스크 · 상담",
    detail: "직원이 QR 코드를 띄우면 방문객이 자기 휴대폰으로 들어옵니다. 앱 설치 없이 25개 언어로 말하거나 입력하고, 양쪽 화면에 두 언어가 함께 나옵니다.",
    action: "방문객과 대화 시작",
  },
  {
    href: "/live",
    title: "실시간 통역 보조",
    titleEn: "Live interpretation assist",
    context: "예배 · 강연 · 회의",
    detail: "통역사가 직접 말하는 동안 원문 흐름, 용어, 성경 구절, 표현 제안을 정리합니다. 통역을 대신 말하지는 않습니다.",
    action: "통역 보조 화면 열기",
  },
  {
    href: "/listen",
    title: "이어폰으로 듣기",
    titleEn: "Earbud listening · beta",
    context: "베타 · 실제 기기에서 먼저 시험",
    detail: "외국어 발화를 한국어 자막과 이어폰 음성으로 받습니다. 현장에서 쓰기 전에 쓸 기기로 먼저 시험하세요.",
    action: "베타 시험하기",
  },
] as const;

const prepTools = [
  { href: "/prep", title: "준비 시트", detail: "설교 본문, 화자, 용어를 미리 넣어 둡니다" },
  { href: "/booth-preflight", title: "부스 사전 점검", detail: "마이크와 믹서 입력, 신호 크기를 확인합니다" },
  { href: "/sessions", title: "지난 세션", detail: "통역 기록을 다시 보고 내보냅니다" },
] as const;

export function HomeScreen() {
  return (
    <div data-surface="launcher" className={styles.page}>
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <Link href="/" aria-label="ASAD 홈" className={styles.logo}>
            <Wordmark variant="compact" />
            <span className={styles.logoDetail}>{BRAND.descriptor}</span>
          </Link>
          <nav className={styles.nav} aria-label="주 메뉴">
            <a href="#modes">통역 방식</a>
            <a href="#toolkit">준비 도구</a>
            <Link href="/sessions">지난 세션</Link>
          </nav>
          <Link href="/counter" className={styles.headerAction}>
            대화 시작
          </Link>
        </div>
      </header>

      <main id="main-content" className={styles.main}>
        <section className={styles.intro} aria-labelledby="hero-title">
          <h1 id="hero-title" className={styles.title}>어떤 통역이 필요하세요?</h1>
          <p className={styles.lede}>
            ASAD는 통역을 대신하지 않습니다. 오간 말을 두 언어로 나란히 보여 주고, 이름·숫자·날짜·금액은 따로 표시해
            사람이 한 번 더 확인하게 합니다.
          </p>
        </section>

        <div className={styles.split}>
          <section id="modes" aria-label="통역 방식" className={styles.doors}>
            {workflows.map((workflow, index) => (
              <Link
                href={workflow.href}
                key={workflow.href}
                className={index === 0 ? `${styles.door} ${styles.doorLead}` : styles.door}
              >
                <span className={styles.doorBody}>
                  <span className={styles.doorTitle}>
                    <span>{workflow.title}</span>
                    <span lang="en">{workflow.titleEn}</span>
                  </span>
                  <span className={styles.doorDetail}>
                    <span className={styles.doorContext}>{workflow.context}.</span> {workflow.detail}
                  </span>
                </span>
                <span className={styles.doorAction}>{workflow.action}</span>
              </Link>
            ))}
          </section>

          <Specimen />
        </div>

        <section className={styles.toolkit} id="toolkit" aria-labelledby="toolkit-heading">
          <h2 id="toolkit-heading" className={styles.sectionTitle}>통역 전에 준비할 것</h2>
          <div className={styles.toolkitGrid}>
            <ul className={styles.toolList}>
              {prepTools.map((tool) => (
                <li key={tool.href}>
                  <Link href={tool.href} className={styles.tool}>
                    <strong>{tool.title}</strong>
                    <span>{tool.detail}</span>
                  </Link>
                </li>
              ))}
            </ul>
            <DefaultLanguageSetting />
          </div>
        </section>

        <aside className={styles.caution} aria-label="사용 전 안내">
          <p>
            AI가 옮긴 문장은 참고용입니다. ASAD가 상자로 표시한 값, 예를 들어{" "}
            <span className="declared">12월 9일</span> <span className="declared">60,000원</span>{" "}
            같은 이름·날짜·숫자·금액과 부정 표현은 <strong>반드시 사람이 확인하세요.</strong>
          </p>
        </aside>
      </main>

      <footer className={styles.footer}>
        <div className={styles.footerInner}>
          <div>
            <span className={styles.footerName}>{BRAND.wordmark}</span>
            <p>{BRAND.secondaryMark}</p>
          </div>
          <div className={styles.footerRight}>
            <span>창구 대화 기록은 대화가 열려 있는 동안만 보관됩니다.</span>
            <span>사람이 말하고, 사람이 최종 확인합니다.</span>
          </div>
        </div>
      </footer>
    </div>
  );
}

/**
 * One delivered message, shown the way a counter screen shows it: the staff
 * line, the visitor's language under it, and the two values a person must
 * check declared on their own fields. It arrives "in transit" (chevron border)
 * and is delivered once. Under reduced motion it is shown delivered.
 */
function Specimen() {
  const [delivered, setDelivered] = useState(false);

  useEffect(() => {
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const timer = window.setTimeout(() => setDelivered(true), reduce ? 0 : 1400);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <figure className={styles.specimen} aria-label="창구 대화 화면 예시">
      <figcaption className={styles.specimenCaption}>창구 대화 화면 예시 · 실제 대화가 아닙니다</figcaption>
      <div className={delivered ? styles.message : `${styles.message} in-transit`}>
        <div className={styles.messageMeta}>
          <span>직원 → 방문객</span>
          <span className={styles.messageState}>{delivered ? "번역됨" : "번역 중"}</span>
        </div>
        <p className={styles.messageSource}>
          수수료는 <span className="declared" data-declared>60,000원</span>이고,{" "}
          <span className="declared" data-declared>12월 9일 오후 3시</span>까지 오시면 됩니다.
        </p>
        <p className={styles.messageTarget} lang="vi">
          {delivered ? (
            <>
              Lệ phí là <span className="declared" data-declared>60.000 won</span>, vui lòng đến trước{" "}
              <span className="declared" data-declared>15:00 ngày 9/12</span>.
            </>
          ) : (
            <span className={styles.pending}>베트남어로 옮기는 중</span>
          )}
        </p>
        <p className={styles.messageCheck}>확인할 값 2개: 금액, 날짜와 시간</p>
      </div>
    </figure>
  );
}

function DefaultLanguageSetting() {
  const [preferences, setPreferences] = useLocalStore(counterPreferencesStore);
  const selected = findLanguage(preferences.hostLang) ?? COUNTER_LANGUAGES[0];

  return (
    <section className={styles.language} aria-labelledby="default-language-label">
      <h3 id="default-language-label">창구 대화에서 직원이 쓰는 언어</h3>
      <label className={styles.languageField}>
        <span className="sr-only">기본 언어 선택</span>
        <select
          value={selected.code}
          onChange={(event) => setPreferences({ ...preferences, hostLang: event.target.value })}
        >
          {COUNTER_LANGUAGES.map((language) => (
            <option key={language.code} value={language.code}>{language.ko} · {language.endonym}</option>
          ))}
        </select>
        <svg aria-hidden="true" viewBox="0 0 20 20" width="18" height="18" fill="none">
          <path d="m5 7.5 5 5 5-5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </label>
      <p className={styles.languageStatus}>1:1 대화 통역의 직원 언어: {selected.ko} · 발표 통역 언어는 통역 보조 화면에서 선택</p>
    </section>
  );
}
