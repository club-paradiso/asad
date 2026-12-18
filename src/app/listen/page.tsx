import { PublicListener } from "@/features/earbud/PublicListener";
import { publicEarbudProvider } from "@/features/earbud/public-provider";
import type { Metadata } from "next";
import { EarbudScreen } from "@/features/earbud/EarbudScreen";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "이어폰 실시간 통역 · ASAD",
  description: "짧은 대화를 한국어 또는 영어 자막과 이어폰 음성으로 들어보세요.",
};

export default function ListenPage() {
  return publicEarbudProvider() ? <PublicListener /> : <EarbudScreen />;
}
