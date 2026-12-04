import { NextResponse } from "next/server";
import { requireVisitAccess } from "@/lib/auth";
import { errorResponse, readJsonBody } from "@/lib/http";
import { recheck } from "@/lib/pipeline";
import { parseRequestBody } from "@/lib/request";
import { updateVisit } from "@/lib/store";

/**
 * PATCH /api/visits/[id]/request: staff edit the request form (plan, member ID,
 * codes, quantity, dates, review type). The checks run again (plain code, free)
 * and any signature is cleared.
 */
export async function PATCH(request: Request, ctx: RouteContext<"/api/visits/[id]/request">) {
  const access = await requireVisitAccess((await ctx.params).id, true);
  if (access instanceof NextResponse) return access;
  if (access.visit.draft.status === "running") return errorResponse({ title: "Busy", message: "Wait for the packet to finish building." }, 409);
  const body = await readJsonBody(request);
  if (!body) return errorResponse({ title: "Check the form", message: "Send the request as JSON." });
  const { payer, request: req } = parseRequestBody(body);
  const visit = await updateVisit(access.visit.id, (v) => {
    v.payer = payer;
    v.request = req;
    if (v.draft.result) v.draft.result = recheck(v, v.draft.result.sections);
    v.approved = undefined;
    v.sent = undefined;
  });
  return NextResponse.json({ visit });
}
