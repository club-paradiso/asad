import { HomeScreen } from "@/features/home/HomeScreen";
import { HOME_TITLE } from "@/lib/brand";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: HOME_TITLE,
};

export default function HomePage() {
  return <HomeScreen />;
}
