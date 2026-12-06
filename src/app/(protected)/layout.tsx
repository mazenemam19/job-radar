import { redirect } from "next/navigation";
import { getUser, getUserProfile } from "@/lib/supabase/server";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import type { UserProfile } from "@/lib/types";
import AppShell from "@/components/layout/AppShell";
import OnboardingGuard from "./OnboardingGuard";

export default async function ProtectedLayout({ children }: { children: React.ReactNode }) {
  const user = await getUser();

  if (!user) redirect("/login");

  const profile: UserProfile | null = await getUserProfile(user.id);

  if (profile && !profile.is_active) {
    const cookieStore = await cookies();
    const supabase = createServerClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      {
        cookies: {
          getAll() {
            return cookieStore.getAll();
          },
          setAll() {},
        },
      },
    );
    await supabase.auth.signOut({ scope: "global" });
    redirect("/login?error=blocked");
  }

  const isAdmin = profile?.role === "admin";
  const userEmail: string | undefined = profile?.email ?? user.email;

  return (
    <AppShell isAdmin={isAdmin} userEmail={userEmail}>
      <OnboardingGuard profile={profile}>{children}</OnboardingGuard>
    </AppShell>
  );
}
