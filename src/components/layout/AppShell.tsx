"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { useRouter } from "next/navigation";
import LocaleToggle from "@/components/i18n/LocaleToggle";
import { useI18n } from "@/components/i18n/LocaleProvider";
import type { MessageKey } from "@/lib/i18n";

interface NavItem {
  href: string;
  labelKey: MessageKey;
  icon: string;
}

const NAV: NavItem[] = [
  { href: "/dashboard", labelKey: "nav.dashboard", icon: "⚡" },
  { href: "/pipeline", labelKey: "nav.pipeline", icon: "🔭" },
  { href: "/tracker", labelKey: "nav.tracker", icon: "📋" },
  { href: "/salary", labelKey: "nav.salary", icon: "💼" },
  { href: "/settings", labelKey: "nav.settings", icon: "⚙️" },
];

const ADMIN_NAV: NavItem[] = [
  { href: "/admin", labelKey: "nav.adminOverview", icon: "📊" },
  { href: "/admin/users", labelKey: "nav.adminUsers", icon: "👥" },
  { href: "/admin/companies", labelKey: "nav.adminCompanies", icon: "🏢" },
  { href: "/admin/defaults", labelKey: "nav.adminDefaults", icon: "🎛️" },
  { href: "/admin/submissions", labelKey: "nav.adminSubmissions", icon: "📬" },
];

interface Props {
  children: React.ReactNode;
  isAdmin?: boolean;
  userEmail?: string;
}

export default function AppShell({ children, isAdmin, userEmail }: Props) {
  const pathname = usePathname();
  const router = useRouter();
  const { t } = useI18n();

  async function handleSignOut() {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push("/");
  }

  return (
    <div className="flex min-h-screen flex-col overflow-x-hidden bg-canvas font-sans text-ink md:flex-row">
      <MobileNavigation
        isAdmin={isAdmin}
        pathname={pathname}
        userEmail={userEmail}
        onSignOut={handleSignOut}
      />

      <aside className="hidden w-[220px] shrink-0 flex-col border-r border-line bg-panel py-6 md:flex">
        <div className="mb-4 border-b border-line px-5 pb-6">
          <div className="flex items-center gap-2 text-lg font-bold tracking-tight text-accent-soft">
            <Image src="/icon-192.png" alt="" width={20} height={20} className="h-5 w-5" />
            Job Radar
          </div>
          <div className="mt-0.5 text-[11px] text-faint">{t("nav.brandSubtitle")}</div>
        </div>

        <nav className="flex-1 px-3" aria-label={t("nav.mainAria")}>
          {NAV.map((item) => (
            <NavLink key={item.href} item={item} active={(pathname || "") === item.href} />
          ))}

          {isAdmin && (
            <>
              <div className="mx-2 mb-2 mt-5 text-[11px] uppercase tracking-wider text-faint">
                {t("nav.adminSection")}
              </div>
              {ADMIN_NAV.map((item) => (
                <NavLink
                  key={item.href}
                  item={item}
                  active={
                    item.href === "/admin"
                      ? (pathname || "") === "/admin"
                      : (pathname || "").startsWith(item.href)
                  }
                />
              ))}
            </>
          )}
        </nav>

        <div className="border-t border-line px-5 py-4">
          {userEmail && <div className="mb-2 truncate text-xs text-dim">{userEmail}</div>}
          <div className="mb-3 flex items-center justify-between gap-2">
            <span className="text-[11px] text-faint">{t("locale.label")}</span>
            <LocaleToggle />
          </div>
          <button
            onClick={handleSignOut}
            className="w-full rounded-md border border-line bg-transparent py-1.5 text-center text-[13px] text-muted cursor-pointer"
          >
            {t("nav.signOut")}
          </button>
        </div>
      </aside>

      <main className="min-w-0 flex-1 overflow-x-auto">{children}</main>
    </div>
  );
}

function MobileNavigation({
  isAdmin,
  pathname,
  userEmail,
  onSignOut,
}: {
  isAdmin?: boolean;
  pathname: string | null;
  userEmail?: string;
  onSignOut: () => void;
}) {
  const { t } = useI18n();
  const navItems = isAdmin ? [...NAV, ...ADMIN_NAV] : NAV;

  return (
    <header className="sticky top-0 z-30 border-b border-line bg-panel/95 backdrop-blur md:hidden">
      <div className="flex items-center gap-2 px-4 py-3">
        <div className="flex min-w-0 flex-1 items-center gap-2 text-base font-bold tracking-tight text-accent-soft">
          <Image src="/icon-192.png" alt="" width={20} height={20} className="h-5 w-5 shrink-0" />
          <span>Job Radar</span>
          {userEmail && (
            <span className="truncate text-[11px] font-normal text-dim">{userEmail}</span>
          )}
        </div>
        <LocaleToggle />
        <button
          onClick={onSignOut}
          className="shrink-0 rounded-md border border-line px-2.5 py-1.5 text-xs text-muted cursor-pointer"
        >
          {t("nav.signOut")}
        </button>
      </div>
      <nav className="flex gap-1 overflow-x-auto px-2 pb-2" aria-label={t("nav.mobileAria")}>
        {navItems.map((item) => (
          <MobileNavLink
            key={item.href}
            item={item}
            active={
              item.href === "/admin"
                ? pathname === "/admin"
                : item.href.startsWith("/admin/")
                  ? Boolean(pathname?.startsWith(item.href))
                  : pathname === item.href
            }
          />
        ))}
      </nav>
    </header>
  );
}

function NavLink({ item, active }: { item: NavItem; active: boolean }) {
  const { t } = useI18n();
  return (
    <Link
      href={item.href}
      className={`mb-0.5 flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm no-underline transition-all duration-150 ${
        active ? "bg-accent/10 font-semibold text-accent-soft" : "font-normal text-muted"
      }`}
    >
      <span className="text-base">{item.icon}</span>
      {t(item.labelKey)}
    </Link>
  );
}

function MobileNavLink({ item, active }: { item: NavItem; active: boolean }) {
  const { t } = useI18n();
  return (
    <Link
      href={item.href}
      className={`flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs no-underline transition-colors ${
        active ? "bg-accent/15 font-semibold text-accent-soft" : "text-muted"
      }`}
    >
      <span aria-hidden="true">{item.icon}</span>
      {t(item.labelKey)}
    </Link>
  );
}
