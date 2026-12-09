"use client";

import { useUi } from "@/lib/i18n/use-ui";
import {
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
  type FormEvent,
} from "react";
import { useRouter } from "next/navigation";
import { Building2, ChevronDown, Check, Pencil, X } from "lucide-react";
import { switchBusiness } from "@/app/(app)/business-actions";
import { renameOwnBusiness } from "@/app/(app)/business-name-actions";

type BizOpt = { id: number; name: string; slug: string };

export function BusinessSwitcher({
  businesses,
  currentId,
  canRename = false,
}: {
  businesses: BizOpt[];
  currentId: number;
  canRename?: boolean;
}) {
  const { ui } = useUi();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [saving, startSave] = useTransition();
  const [editing, setEditing] = useState<BizOpt | null>(null);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const router = useRouter();
  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const menuId = useId();
  const titleId = useId();
  const inputId = useId();
  const errorId = useId();
  const current = businesses.find((b) => b.id === currentId);
  const editable = canRename && !!current;

  useEffect(() => {
    function outside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node))
        setOpen(false);
    }
    document.addEventListener("mousedown", outside);
    return () => document.removeEventListener("mousedown", outside);
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (editing) {
      if (!dialog.open) dialog.showModal();
      inputRef.current?.focus();
      inputRef.current?.select();
    } else if (dialog.open) dialog.close();
  }, [editing]);

  // Read-only users keep a simple label for their single business.
  if (
    businesses.length === 0 ||
    (businesses.length === 1 && current && !editable)
  ) {
    return (
      <div className="flex min-w-0 items-center gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-card bg-ink text-canvas">
          <Building2 className="h-5 w-5" strokeWidth={1.75} />
        </div>
        <div className="min-w-0">
          <div
            title={current?.name}
            className="truncate text-[15px] font-semibold leading-tight tracking-tight"
          >
            {current?.name ?? ui("ธุรกิจ")}
          </div>
          <div className="text-xs text-muted">Kamlai P&amp;L Tracker</div>
        </div>
      </div>
    );
  }

  function editName() {
    if (!current || !editable) return;
    setDraft(current.name);
    setError("");
    setOpen(false);
    setEditing({ ...current });
  }

  function onPick(id: number) {
    if (pending || saving) return;
    if (id === currentId) {
      setOpen(false);
      return;
    }
    startTransition(async () => {
      await switchBusiness(id);
      setOpen(false);
      router.refresh();
    });
  }

  function onSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing || saving) return;
    setError("");
    startSave(async () => {
      try {
        const result = await renameOwnBusiness({
          businessId: editing.id,
          expectedName: editing.name,
          name: draft,
        });
        if (!result.ok) {
          setError(result.message);
          if (result.refresh) router.refresh();
          return;
        }
        setEditing(null);
        router.refresh();
      } catch {
        setError("บันทึกชื่อร้านไม่สำเร็จ กรุณาลองใหม่");
      }
    });
  }

  return (
    <div className="relative min-w-0" ref={ref}>
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={ui("ตัวเลือกร้าน {v0}", {
          v0: current?.name ?? ui("เลือกธุรกิจ"),
        })}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false);
        }}
        disabled={pending || saving}
        className="flex w-full items-center gap-3 rounded-card px-1 py-1 transition-colors hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink disabled:opacity-60"
      >
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-card bg-ink text-canvas">
          <Building2 className="h-5 w-5" strokeWidth={1.75} />
        </div>
        <div className="min-w-0 flex-1 text-left">
          <div
            title={current?.name}
            className="truncate text-[15px] font-semibold leading-tight tracking-tight"
          >
            {current?.name ?? ui("เลือกธุรกิจ")}
          </div>
          <div className="text-xs text-muted">
            {ui(editable ? "จัดการชื่อร้าน" : "แตะเพื่อสลับธุรกิจ")}
          </div>
        </div>
        <ChevronDown
          className={
            "h-4 w-4 shrink-0 text-muted-soft transition-transform " +
            (open ? "rotate-180" : "")
          }
          strokeWidth={2}
        />
      </button>

      {open && (
        <div
          id={menuId}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setOpen(false);
              triggerRef.current?.focus();
            }
          }}
          className="absolute left-0 right-0 top-full z-20 mt-1 overflow-hidden rounded-card border border-hairline bg-canvas shadow-lg"
        >
          {businesses.length > 1 || !current
            ? businesses.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => onPick(b.id)}
                  disabled={pending || saving}
                  className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm hover:bg-surface disabled:opacity-60"
                >
                  <span title={b.name} className="flex-1 truncate">
                    {b.name}
                  </span>
                  {b.id === currentId && (
                    <Check
                      className="h-4 w-4 shrink-0 text-ink"
                      strokeWidth={2.5}
                    />
                  )}
                </button>
              ))
            : null}
          {editable && (
            <button
              type="button"
              onClick={editName}
              disabled={pending || saving}
              className={
                "flex w-full items-center gap-2 px-3 py-3 text-left text-sm hover:bg-surface disabled:opacity-60 " +
                (businesses.length > 1 ? "border-t border-hairline" : "")
              }
            >
              <Pencil className="h-4 w-4 shrink-0" strokeWidth={1.75} />
              {ui("แก้ไขชื่อร้าน")}
            </button>
          )}
        </div>
      )}

      <dialog
        ref={dialogRef}
        aria-labelledby={titleId}
        aria-busy={saving}
        onKeyDown={(event) => {
          if (
            event.key !== "Tab" ||
            event.ctrlKey ||
            event.altKey ||
            event.metaKey
          )
            return;
          const controls = Array.from(
            event.currentTarget.querySelectorAll<HTMLElement>(
              "button:not(:disabled), input:not(:disabled)"
            )
          );
          const first = controls[0],
            last = controls[controls.length - 1];
          if (!first) {
            event.preventDefault();
            return;
          }
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
          }
        }}
        onCancel={(e) => {
          if (saving) e.preventDefault();
          else setEditing(null);
        }}
        onClose={() => {
          setEditing(null);
          triggerRef.current?.focus();
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget && !saving) setEditing(null);
        }}
        className="fixed inset-0 m-auto max-h-[calc(100dvh_-_2rem)] w-[calc(100%_-_2rem)] max-w-md overflow-y-auto rounded-block border border-hairline bg-canvas p-0 text-ink shadow-2xl backdrop:bg-black/50"
      >
        <form onSubmit={onSave} className="p-5 sm:p-6">
          <div className="mb-4 flex items-start justify-between gap-4">
            <div>
              <h2 id={titleId} className="text-lg font-semibold">
                {ui("แก้ไขชื่อร้าน")}
              </h2>
              <p className="mt-1 text-sm text-muted">
                {ui("ชื่อร้านจะแสดงในเมนูและรายงานของธุรกิจนี้")}
              </p>
            </div>
            <button
              type="button"
              aria-label={ui("ปิดหน้าต่าง")}
              onClick={() => setEditing(null)}
              disabled={saving}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full hover:bg-surface disabled:opacity-50"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <label htmlFor={inputId} className="mb-2 block text-sm font-medium">
            {ui("ชื่อร้าน")}
          </label>
          <input
            ref={inputRef}
            id={inputId}
            name="businessName"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            autoComplete="organization"
            required
            maxLength={80}
            disabled={saving}
            aria-invalid={!!error}
            aria-describedby={error ? errorId : undefined}
            className="w-full min-w-0 rounded-input border border-hairline bg-canvas px-3 py-2.5 text-base text-ink outline-none focus:border-ink disabled:opacity-60"
          />
          <p className="mt-2 text-xs text-muted">{ui("สูงสุด 80 ตัวอักษร")}</p>
          {error && (
            <p id={errorId} role="alert" className="mt-3 text-sm text-danger">
              {ui(error)}
            </p>
          )}
          <div className="mt-6 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditing(null)}
              disabled={saving}
              className="rounded-pill border border-hairline px-4 py-2 text-sm hover:bg-surface disabled:opacity-50"
            >
              {ui("ยกเลิก")}
            </button>
            <button
              type="submit"
              disabled={saving || !draft.trim()}
              className="rounded-pill bg-ink px-4 py-2 text-sm font-medium text-canvas disabled:opacity-50"
            >
              {ui(saving ? "กำลังบันทึก..." : "บันทึกชื่อร้าน")}
            </button>
          </div>
        </form>
      </dialog>
    </div>
  );
}
