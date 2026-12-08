"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { requireBusiness } from "@/lib/business";
import { isSystemAdmin } from "@/lib/system-admin-policy";

const schema = z
  .object({
    businessId: z.number().int().positive(),
    expectedName: z.string(),
    name: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .refine(
        (name) =>
          !/[\u0000-\u001f\u007f]/.test(name) &&
          name.replace(/\p{Default_Ignorable_Code_Point}/gu, "").trim().length >
            0
      ),
  })
  .strict();

export type BusinessNameResult =
  | { ok: true; name: string }
  | { ok: false; message: string; refresh?: boolean };

/** Change only the selected shop's display name. IDs, slug, integrations and
 * financial rows remain intact. Live authorization and the prior name are
 * checked inside the same transaction as the compare-and-set update. */
export async function renameOwnBusiness(
  input: z.input<typeof schema>
): Promise<BusinessNameResult> {
  try {
    const session = await auth();
    if (!session || session.user.role !== "OWNER") {
      return {
        ok: false,
        message: "เฉพาะเจ้าของธุรกิจเท่านั้นที่แก้ไขชื่อร้านได้",
      };
    }
    const parsed = schema.safeParse(input);
    if (!parsed.success) {
      return {
        ok: false,
        message: "กรุณาระบุชื่อร้านที่ถูกต้อง ความยาวไม่เกิน 80 ตัวอักษร",
      };
    }
    const data = parsed.data;
    const selected = await requireBusiness();
    if (selected.id !== data.businessId) {
      return {
        ok: false,
        message: "ธุรกิจที่เลือกเปลี่ยนไปแล้ว กรุณาปิดหน้าต่างนี้แล้วลองใหม่",
        refresh: true,
      };
    }
    const name = await prisma.$transaction(
      async (tx) => {
        const actor = await tx.user.findUnique({
          where: { id: session.user.id },
          select: { id: true, email: true, role: true },
        });
        if (!actor || actor.role !== "OWNER") throw Error("NOT_OWNER");
        const scope = isSystemAdmin(actor)
          ? {}
          : {
              users: {
                some: { userId: actor.id, user: { role: "OWNER" as const } },
              },
            };
        const business = await tx.business.findFirst({
          where: { id: selected.id, active: true, ...scope },
          select: { id: true, name: true },
        });
        if (!business) throw Error("NOT_OWNER");
        if (business.name !== data.expectedName) throw Error("STALE_NAME");
        if (business.name === data.name) return data.name;
        const updated = await tx.business.updateMany({
          where: {
            id: business.id,
            active: true,
            name: data.expectedName,
            ...scope,
          },
          data: { name: data.name },
        });
        if (updated.count !== 1) throw Error("STALE_NAME");
        return data.name;
      },
      { isolationLevel: "Serializable", timeout: 10000 }
    );
    revalidatePath("/", "layout");
    return { ok: true, name };
  } catch (error) {
    if (
      (error as { code?: string })?.code === "P2034" ||
      (error as Error)?.message === "STALE_NAME"
    ) {
      return {
        ok: false,
        message: "ชื่อร้านมีการเปลี่ยนแปลงแล้ว กรุณาปิดหน้าต่างนี้แล้วลองใหม่",
        refresh: true,
      };
    }
    if ((error as Error)?.message === "NOT_OWNER") {
      return {
        ok: false,
        message: "เฉพาะเจ้าของธุรกิจเท่านั้นที่แก้ไขชื่อร้านได้",
        refresh: true,
      };
    }
    return { ok: false, message: "บันทึกชื่อร้านไม่สำเร็จ กรุณาลองใหม่" };
  }
}
