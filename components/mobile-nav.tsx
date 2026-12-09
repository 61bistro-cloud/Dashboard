"use client";

import { useUi } from "@/lib/i18n/use-ui";
import { useState, useEffect, useRef, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { Menu, X, ChartNoAxesCombined } from "lucide-react";

/** Native modal drawer keeps focus and touch interactions inside the menu. */
export function MobileNav({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  const { ui } = useUi();
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const pathname = usePathname();
  useEffect(() => {
    setOpen(false);
  }, [pathname]);
  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (!open) {
      el.close();
      return;
    }
    el.showModal();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const desktop = window.matchMedia("(min-width: 768px)");
    const closeOnDesktop = () => {
      if (desktop.matches) setOpen(false);
    };
    desktop.addEventListener("change", closeOnDesktop);
    closeOnDesktop();
    return () => {
      document.body.style.overflow = previousOverflow;
      desktop.removeEventListener("change", closeOnDesktop);
      el.close();
    };
  }, [open]);
  return (
    <>
      <header className="sticky top-0 z-30 border-b border-hairline bg-canvas pt-safe md:hidden print:hidden">
        <div className="flex h-14 items-center gap-3 px-3">
          <button
            type="button"
            onClick={() => setOpen(true)}
            aria-label={ui("เปิดเมนู")}
            aria-expanded={open}
            aria-haspopup="dialog"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-pill hover:bg-surface focus-visible:outline-2"
          >
            <Menu className="h-6 w-6" strokeWidth={1.75} />
          </button>
          <div className="flex min-w-0 items-center gap-2">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-input bg-ink text-canvas">
              <ChartNoAxesCombined className="h-4 w-4" />
            </div>
            <span className="truncate text-sm font-semibold">{title}</span>
          </div>
        </div>
      </header>
      <dialog
        ref={dialog}
        aria-label={ui("เมนูหลัก")}
        onClose={(event) => {
          if (event.target === event.currentTarget) setOpen(false);
        }}
        onKeyDown={(event) => {
          if (
            event.key !== "Tab" ||
            event.altKey ||
            event.ctrlKey ||
            event.metaKey ||
            event.defaultPrevented
          )
            return;
          const controls = Array.from(
            event.currentTarget.querySelectorAll<HTMLElement>(
              "a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), summary, [tabindex='0']"
            )
          ).filter((el) => el.getClientRects().length > 0);
          const first = controls[0],
            last = controls.at(-1);
          if (
            first &&
            last &&
            ((event.shiftKey && document.activeElement === first) ||
              (!event.shiftKey && document.activeElement === last))
          ) {
            event.preventDefault();
            (event.shiftKey ? last : first).focus();
          }
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget) setOpen(false);
        }}
        className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none bg-transparent p-0 text-ink backdrop:bg-black/40 md:hidden"
      >
        <aside
          onClick={(event) => {
            if ((event.target as Element).closest("a[href]")) setOpen(false);
          }}
          className="flex h-full w-[84%] max-w-[330px] flex-col border-r border-hairline bg-canvas pt-safe pb-safe pl-safe shadow-2xl"
        >
          <div className="flex justify-end px-2 pt-2">
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label={ui("ปิดเมนู")}
              className="flex h-11 w-11 items-center justify-center rounded-pill hover:bg-surface focus-visible:outline-2"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
          {children}
        </aside>
      </dialog>
    </>
  );
}
