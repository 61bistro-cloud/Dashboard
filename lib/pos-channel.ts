/** Platform labels take priority over how the customer paid within the app. */
const paymentLabel = (value: string | null) =>
  (value ?? "")
    .normalize("NFKC")
    .replace(/[\u200B-\u200F\u2060\uFEFF]/g, "")
    .toLowerCase();
export function isGrabBill(b: {
  paymentType: string | null;
  channel: string | null;
}): boolean {
  return /grab|แกร็บ/.test(
    `${paymentLabel(b.channel)} ${paymentLabel(b.paymentType)}`
  );
}
export function classifyBill(b: {
  paymentType: string | null;
  channel: string | null;
}): string | null {
  const pay = paymentLabel(b.paymentType),
    ch = paymentLabel(b.channel);
  if (isGrabBill(b)) return "GRAB";
  if (/line\s*man|lineman|ไลน์\s*แมน/.test(pay + " " + ch)) return "LINEMAN";
  if (pay.includes("cash") || /เงิน\s*สด/.test(pay)) return "CASH";
  if (
    /visa|master|jcb|alipay|promptpay|qr|bank transfer|พร้อมเพย์|พร้อมเปย์|โอนเงิน|โอนผ่านธนาคาร|บัตรเครดิต|บัตรเดบิต|^โอน$/.test(
      pay
    )
  )
    return "EDC_PROMPTPAY";
  return null;
}
