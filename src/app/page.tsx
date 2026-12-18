import { HomeScreen } from "@/features/home/HomeScreen";
import { HOME_TITLE } from "@/lib/brand";
import type { Metadata, Viewport } from "next";

export const metadata: Metadata = {
  title: HOME_TITLE,
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  userScalable: true,
};

export default function HomePage() {
  return <HomeScreen />;
}
