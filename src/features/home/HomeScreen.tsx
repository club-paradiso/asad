"use client";

import Link from "next/link";
import { Pigeon } from "./Pigeon";
import { PhraseDesk } from "./PhraseDesk";
import { ChevronIcon } from "@/components/ui/icons";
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
    titleEn: "Counter",
    detail: "둘 다 끄덕였지만 혹시 모르니까. QR로 두 언어를 나란히 봐요.",
    action: "방문객과 대화 시작",
  },
  {
    href: "/live",
    title: "실시간 통역 보조",
    titleEn: "Live",
    detail: "연사는 계속 말하고 내 뇌는 하나일 때. 원문과 표현을 띄워 드려요.",
    action: "통역 보조 열기",
  },
  {
    href: "/listen",
    title: "이어폰으로 듣기",
    titleEn: "Listen · Beta",
    detail: "외국어를 한국어 자막과 음성으로 받아요. 실전 전에 꼭 시험해 보세요.",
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
    <div lang="ko" data-surface="launcher" className={styles.page}>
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
          <a href="#express" className={styles.headerAction}>한마디 특급</a>
        </div>
      </header>

      <main id="main-content" className={styles.main}>
        <section className={styles.intro} aria-labelledby="hero-title">
          <div>
            <h1 id="hero-title" className={styles.title}>
              아무튼 서로 <span>알아들었으면</span>{" "}
              <strong>된 거 아닌가요?</strong>
            </h1>
            <p className={styles.lede}>네. 여기까지가 서비스 이름입니다.</p>
          </div>
          <Pigeon />
        </section>

        <div className={styles.split}>
          <section id="modes" aria-label="통역 방식" className={styles.doors}>
            {workflows.map((workflow, index) => (
              <Link
                href={workflow.href}
                key={workflow.href}
                className={index === 0 ? `${styles.door} ${styles.doorLead}` : styles.door}
              >
                <span className={styles.number} aria-hidden="true">0{index + 1}</span>
                <span className={styles.doorBody}>
                  <span className={styles.doorTitle}>
                    <span>{workflow.title}</span>
                    <span lang="en">{workflow.titleEn}</span>
                  </span>
                  <span className={styles.doorDetail}>
                    {workflow.detail}
                  </span>
                </span>
                <span className={styles.doorAction}>
                  <span className="sr-only">{workflow.action}</span><ChevronIcon size={22} />
                </span>
              </Link>
            ))}
          </section>

          <PhraseDesk />
        </div>

        <section className={styles.toolkit} id="toolkit" aria-labelledby="toolkit-heading">
          <h2 id="toolkit-heading" className={styles.sectionTitle}>통역 준비와 기록</h2>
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
            <span>전서구 구 대리 · 비둘기어 전담</span>
          </div>
        </div>
      </footer>
    </div>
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
