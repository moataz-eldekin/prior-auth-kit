import { after, NextResponse } from "next/server";
import { requireVisitAccess } from "@/lib/auth";
import { isService } from "@/lib/criteria";
import { errorResponse, readJsonBody } from "@/lib/http";
import { claimRun, runLetter } from "@/lib/pipeline";
import { getVisit, updateVisit } from "@/lib/store";

export const maxDuration = 120;

/**
 * POST /api/visits/[id]/write: pull out the facts (Text to JSON, once per note),
 * judge the payer criteria (plain code), write the letter (M1) and check it.
 * Optional {service} changes the policy first. Returns at once; the page polls
 * GET /api/visits/[id]. Owner only. A second request while one is running gets 409.
 */
export async function POST(request: Request, ctx: RouteContext<"/api/visits/[id]/write">) {
  const access = await requireVisitAccess((await ctx.params).id, true);
  if (access instanceof NextResponse) return access;
  const body = (await readJsonBody(request)) ?? {};
  const service = typeof body.service === "string" && isService(body.service) ? body.service : undefined;
  if (!(await claimRun(access.visit.id))) return errorResponse({ title: "Already running", message: "This packet is already being built." }, 409);
  if (service) await updateVisit(access.visit.id, (v) => void (v.service = service));
  after(() => runLetter(access.visit.id));
  return NextResponse.json({ visit: await getVisit(access.visit.id) });
}
