"use client";

import { Field, Input, Select, Textarea } from "@/components/ui/Field";
import { codesText } from "@/lib/request";
import type { AuthRequest, CodeSystem, Payer } from "@/lib/types";

/** What staff type into the request form. Codes are typed one per line: "M54.16 Radiculopathy, lumbar region". */
export type RequestForm = {
  payerName: string;
  memberId: string;
  groupId: string;
  serviceSystem: CodeSystem;
  servicesText: string;
  diagnosesText: string;
  quantity: string;
  start: string;
  end: string;
  siteOfService: string;
  priority: "standard" | "expedited";
};

export function emptyRequestForm(start: string): RequestForm {
  return { payerName: "", memberId: "", groupId: "", serviceSystem: "CPT", servicesText: "", diagnosesText: "", quantity: "", start, end: "", siteOfService: "", priority: "standard" };
}

export function requestFormFrom(payer: Payer, r: AuthRequest): RequestForm {
  return {
    payerName: payer.name,
    memberId: payer.memberId,
    groupId: payer.groupId ?? "",
    serviceSystem: r.services[0]?.system ?? "CPT",
    servicesText: codesText(r.services),
    diagnosesText: codesText(r.diagnoses),
    quantity: r.quantity,
    start: r.start,
    end: r.end ?? "",
    siteOfService: r.siteOfService ?? "",
    priority: r.priority,
  };
}

/** The JSON body the API reads with parseRequestBody. */
export function requestBody(f: RequestForm) {
  return {
    payer: { name: f.payerName, memberId: f.memberId, groupId: f.groupId },
    request: { serviceSystem: f.serviceSystem, servicesText: f.servicesText, diagnosesText: f.diagnosesText, quantity: f.quantity, start: f.start, end: f.end, siteOfService: f.siteOfService, priority: f.priority },
  };
}

export function RequestFields({ form, setForm, idPrefix = "rq" }: { form: RequestForm; setForm: (f: RequestForm) => void; idPrefix?: string }) {
  const set = (k: keyof RequestForm) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });
  const id = (k: string) => `${idPrefix}-${k}`;
  return (
    <div className="flex flex-col gap-5">
      <div className="grid gap-5 md:grid-cols-[1.4fr_1fr_1fr]">
        <Field label="Health plan" htmlFor={id("payer")}>
          <Input id={id("payer")} value={form.payerName} onChange={set("payerName")} maxLength={120} placeholder="e.g. Prairie Health Plan" />
        </Field>
        <Field label="Member ID" htmlFor={id("member")}>
          <Input id={id("member")} value={form.memberId} onChange={set("memberId")} maxLength={40} />
        </Field>
        <Field label="Group (optional)" htmlFor={id("group")}>
          <Input id={id("group")} value={form.groupId} onChange={set("groupId")} maxLength={40} />
        </Field>
      </div>
      <div className="grid gap-5 md:grid-cols-[160px_1fr]">
        <Field label="Code type" htmlFor={id("system")}>
          <Select id={id("system")} value={form.serviceSystem} onChange={set("serviceSystem")}>
            <option value="CPT">CPT</option>
            <option value="HCPCS">HCPCS</option>
            <option value="NDC">NDC</option>
          </Select>
        </Field>
        <Field label="Service codes" htmlFor={id("services")} hint="One per line: the code, then a description. Typed by staff, never generated.">
          <Textarea id={id("services")} rows={2} value={form.servicesText} onChange={set("servicesText")} placeholder="72148 MRI lumbar spine without contrast" />
        </Field>
      </div>
      <Field label="Diagnosis codes (ICD-10-CM)" htmlFor={id("diagnoses")} hint="One per line, for example: M54.16 Radiculopathy, lumbar region">
        <Textarea id={id("diagnoses")} rows={2} value={form.diagnosesText} onChange={set("diagnosesText")} placeholder="M54.16 Radiculopathy, lumbar region" />
      </Field>
      <div className="grid gap-5 md:grid-cols-4">
        <Field label="Quantity" htmlFor={id("qty")}>
          <Input id={id("qty")} value={form.quantity} onChange={set("quantity")} maxLength={80} placeholder="1 study" />
        </Field>
        <Field label="First date of service" htmlFor={id("start")}>
          <Input id={id("start")} type="date" value={form.start} onChange={set("start")} />
        </Field>
        <Field label="Last date (optional)" htmlFor={id("end")}>
          <Input id={id("end")} type="date" value={form.end} onChange={set("end")} />
        </Field>
        <Field label="Review type" htmlFor={id("priority")}>
          <Select id={id("priority")} value={form.priority} onChange={set("priority")}>
            <option value="standard">Standard</option>
            <option value="expedited">Expedited (urgent)</option>
          </Select>
        </Field>
      </div>
      <Field label="Site of service (optional)" htmlFor={id("site")}>
        <Input id={id("site")} value={form.siteOfService} onChange={set("siteOfService")} maxLength={120} placeholder="Outpatient imaging center" />
      </Field>
    </div>
  );
}
