import type { ReactNode } from "react";
import { HomeLink } from "@/components/HomeLink";
import { Wordmark } from "./Wordmark";

export function LauncherBar({ reading, home = false, express = false }: {
  reading: ReactNode;
  home?: boolean;
  express?: boolean;
}) {
  return (
    <header className="gu-masthead">
      <div>
        {home ? (
          <a href="#modes" aria-label={express ? "홈으로 · 다른 방식 선택" : "ASAD 홈"}>
            <Wordmark variant="compact" />
            {express ? <span>홈으로</span> : <span className="gu-edition">2.0</span>}
          </a>
        ) : (
          <HomeLink href="/" aria-label="ASAD 홈으로">
            <Wordmark variant="compact" /> 홈으로
          </HomeLink>
        )}
        {reading}
      </div>
    </header>
  );
}
