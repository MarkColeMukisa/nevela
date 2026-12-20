import { AccountNav } from "@/components/account/account-nav";
import { PageHeader } from "@/components/dashboard/page-header";
import { authConfig, twoFactorAvailable } from "@/lib/auth-config";
import { enabledSocialProviders } from "@/lib/social";
import { requireSession } from "@/lib/session";

/** The frame the account's pages share: one header, one set of links. */
export default async function AccountLayout({ children }: { children: React.ReactNode }) {
  const { user } = await requireSession("/dashboard/account");
  // AI agents are for staff, for now (Laravel's Mcp\AgentKeys::mayHave). Missing from an older API: taken as staff.
  const staff = user.staff !== false;
  const security = twoFactorAvailable || authConfig.passkeys || (await enabledSocialProviders()).length > 0;

  return (
    <>
      <PageHeader
        title="Account"
        description="Your profile, how you sign in, and where you're signed in."
        crumbs={[{ label: "Dashboard", href: "/dashboard" }, { label: "Account" }]}
      />
      <AccountNav
        links={[
          { href: "/dashboard/account", label: "Profile" },
          { href: "/dashboard/account/password", label: "Password" },
          ...(security ? [{ href: "/dashboard/account/security", label: "Security" }] : []),
          { href: "/dashboard/account/sessions", label: "Devices" },
          ...(staff ? [{ href: "/dashboard/account/agents", label: "AI agents" }] : []),
          ...(user.chat === true ? [{ href: "/dashboard/account/chat", label: "Chat apps" }] : []),
        ]}
      />
      <div className="flex max-w-3xl flex-col gap-6">{children}</div>
    </>
  );
}
