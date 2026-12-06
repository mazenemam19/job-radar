"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";

interface OnboardingGuardProps {
  onboardingComplete: boolean | null;
  children: React.ReactNode;
}

/**
 * Client-side onboarding gate.
 * Redirects to /onboarding if the user hasn't completed onboarding yet.
 * Allows /onboarding itself to pass through.
 * null means no profile row yet, which must not redirect.
 */
export default function OnboardingGuard({ onboardingComplete, children }: OnboardingGuardProps) {
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    if (onboardingComplete === false && pathname && !pathname.startsWith("/onboarding")) {
      router.replace("/onboarding");
    }
  }, [onboardingComplete, pathname, router]);

  return <>{children}</>;
}
