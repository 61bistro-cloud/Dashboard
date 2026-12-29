import { getUi } from "@/lib/i18n/server";
import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { SidebarNav } from "@/components/sidebar-nav";
import { UserMenu } from "@/components/user-menu";
import { BusinessSwitcher } from "@/components/business-switcher";
import { MobileNav } from "@/components/mobile-nav";
import { MobileBottomNav } from "@/components/mobile-bottom-nav";
import { getAccessibleBusinesses, getCurrentBusiness } from "@/lib/business";
import { inboxEnabled } from "@/lib/inbox-domain";
import { getNavigationPeriod } from "@/lib/workflow-navigation-server";
import { WorkflowTaskNav } from "@/components/workflow-task-nav";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { ui } = await getUi();
  const session = await auth();
  if (!session) redirect("/sign-in");

  const [businesses, current] = await Promise.all([
    getAccessibleBusinesses(),
    getCurrentBusiness(),
  ]);
  const period = await getNavigationPeriod(current?.id ?? null);
  const documentInboxEnabled = inboxEnabled();

  // Shared between the desktop sidebar and the mobile drawer
  const navBody = (
    <>
      <div className="shrink-0 border-b border-hairline px-4 py-4 md:py-5">
        <BusinessSwitcher
          businesses={businesses}
          currentId={current?.id ?? 0}
          canRename={!!current && session.user.role === "OWNER"}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <SidebarNav
          role={session.user.role}
          systemAdmin={session.user.isSystemAdmin}
          documentInboxEnabled={documentInboxEnabled}
          period={period}
        />
      </div>
      <UserMenu
        email={session.user.email}
        name={session.user.name}
        role={session.user.role}
        systemAdmin={session.user.isSystemAdmin}
        period={period}
      />
    </>
  );

  return (
    <div className="min-h-dvh bg-canvas md:pl-64 print:pl-0">
      {/* Desktop sidebar */}
      <aside
        aria-label={ui("แถบเมนูหลัก")}
        className="fixed inset-y-0 left-0 z-40 hidden w-64 flex-col border-r border-hairline bg-canvas md:flex print:hidden"
      >
        {navBody}
      </aside>

      {/* Mobile content column */}
      <div className="min-h-dvh min-w-0 flex flex-col">
        <MobileNav title={current?.name ?? ui("เลือกธุรกิจ")}>
          {navBody}
        </MobileNav>
        <main className="flex-1 min-w-0 pb-[calc(5rem+env(safe-area-inset-bottom))] md:pb-0 print:pb-0">
          {!current && businesses.length > 0 ? (
            <div
              role="alert"
              className="m-6 rounded-card border border-hairline bg-surface p-6 text-sm"
            >
              {ui(
                "ธุรกิจที่เลือกไว้ไม่พร้อมใช้งาน กรุณาเลือกธุรกิจจากเมนูอีกครั้ง ระบบจะไม่สลับข้อมูลไปอีกร้านให้อัตโนมัติ"
              )}
            </div>
          ) : (
            <>
              <WorkflowTaskNav
                role={session.user.role}
                systemAdmin={session.user.isSystemAdmin}
                documentInboxEnabled={documentInboxEnabled}
                period={period}
              />
              {children}
            </>
          )}
        </main>
        <MobileBottomNav
          role={session.user.role}
          systemAdmin={session.user.isSystemAdmin}
          documentInboxEnabled={documentInboxEnabled}
          period={period}
        />
      </div>
    </div>
  );
}
