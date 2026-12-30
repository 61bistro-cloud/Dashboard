import Link from "next/link";
import { InlineHelp } from "@/components/inline-help";
import type { Ui } from "@/lib/i18n/core";

/** Guidance only: actual records and the existing forms remain the checkpoints. */
export function OwnerTrialGuide({
  ui,
  source,
  month,
  cashMonthId,
}: {
  ui: Ui;
  source: "POS" | "MANUAL";
  month: { id: number; calendarYear: number };
  cashMonthId: number;
}) {
  const steps = [
    {
      title: source === "POS" ? "trial.salesPos" : "trial.salesManual",
      hint: source === "POS" ? "trial.salesPosHint" : "trial.salesManualHint",
      href: `/pos-sales?month=${month.id}`,
    },
    {
      title: "trial.bank",
      hint: "trial.bankHint",
      href: `/bank?month=${month.id}`,
    },
    {
      title: "trial.evidence",
      hint: "trial.evidenceHint",
      href: `/bank/evidence?month=${month.id}`,
      upload: true,
    },
    {
      title: "trial.costs",
      hint: "trial.costsHint",
      href: `/cost-setup?month=${month.id}`,
    },
    {
      title: "trial.cash",
      hint: "trial.cashHint",
      href: `/cash-review?month=${cashMonthId}`,
    },
    {
      title: "trial.report",
      hint: "trial.reportHint",
      href: `/monthly-pl?month=${month.id}&period=calendar&year=${month.calendarYear}`,
    },
  ];
  return (
    <div data-testid="owner-trial-guide" className="min-w-0">
      <InlineHelp title={ui("trial.title")}>
        <p>{ui("trial.intro")}</p>
        <ol className="mt-3 list-decimal space-y-3 pl-5">
          {steps.map((step) => (
            <li key={step.href} className="pl-1">
              <Link
                href={step.href}
                className="inline-flex min-h-11 items-center font-medium text-ink underline underline-offset-4"
              >
                {ui(step.title)}
              </Link>
              <p className="text-xs leading-6">{ui(step.hint)}</p>
              {step.upload && (
                <Link
                  href="/admin/google"
                  className="inline-flex min-h-11 items-center text-xs underline underline-offset-4"
                >
                  {ui("trial.upload")}
                </Link>
              )}
            </li>
          ))}
        </ol>
        <p className="mt-4 border-t border-hairline pt-3 text-xs leading-6">
          {ui("trial.checkpoint")}
        </p>
      </InlineHelp>
    </div>
  );
}
