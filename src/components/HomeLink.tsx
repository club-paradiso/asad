"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { useOnline } from "@/hooks/useOnline";

// The service worker saves the home document, not Next router payloads.
export function HomeLink(props: {
  href: "/" | "/#express" | "/#travel";
  className?: string;
  target?: "_blank";
  rel?: "noopener";
  "aria-label"?: string;
  children: ReactNode;
}) {
  return useOnline() ? <Link prefetch={false} {...props} /> : <a {...props} />;
}
