"use client";
import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import { useUi } from "@/lib/i18n/use-ui";
export function RevenueDialog({
  title,
  onClose,
  busy = false,
  children,
}: {
  title: string;
  onClose: () => void;
  busy?: boolean;
  children: ReactNode;
}) {
  const { ui } = useUi();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    el?.showModal();
    return () => {
      el?.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        if (busy) e.preventDefault();
        else onClose();
      }}
      onClose={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) {
          const box = e.currentTarget.getBoundingClientRect();
          if (
            e.clientX < box.left ||
            e.clientX > box.right ||
            e.clientY < box.top ||
            e.clientY > box.bottom
          )
            onClose();
        }
      }}
      onKeyDown={(e) => {
        if (
          e.key !== "Tab" ||
          e.ctrlKey ||
          e.altKey ||
          e.metaKey ||
          e.defaultPrevented
        )
          return;
        const controls = Array.from(
          e.currentTarget.querySelectorAll<HTMLElement>(
            "button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], summary"
          )
        ).filter((x) => x.getClientRects().length > 0);
        const first = controls[0],
          last = controls.at(-1);
        if (
          first &&
          last &&
          ((e.shiftKey && document.activeElement === first) ||
            (!e.shiftKey && document.activeElement === last))
        ) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
        }
      }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-xl overflow-y-auto rounded-card border border-hairline bg-canvas p-0 text-ink backdrop:bg-black/50"
    >
      <header className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-hairline bg-canvas px-4 py-2">
        <h2 className="text-base font-semibold">{title}</h2>
        <button
          type="button"
          disabled={busy}
          onClick={onClose}
          aria-label={ui("ปิด")}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-pill hover:bg-surface disabled:opacity-40"
        >
          <X className="h-5 w-5" />
        </button>
      </header>
      <div className="p-4 sm:p-5">{children}</div>
    </dialog>
  );
}
export const inputClass =
  "mt-1 min-h-11 w-full rounded-input border border-hairline bg-canvas px-3 py-2 text-base disabled:opacity-50";
export const primaryClass =
  "inline-flex min-h-11 items-center justify-center rounded-pill bg-ink px-5 py-2 text-sm font-medium text-canvas disabled:opacity-50";
