"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { fetchAll, peso, fmtDate, todayISO } from "@/lib/fetch-all";
import { SOA_TEMPLATES, fillTemplate, DEFAULT_SOA_NOTE } from "@/lib/soa-templates";
import { Field, Notice } from "@/components/ui";
import { Printer, Mail, Copy, Check, History, AlertTriangle, FileSpreadsheet, Download, Send } from "lucide-react";
import * as XLSX from "xlsx";
import { useUnit } from "@/lib/use-unit";
import { monthGroups, unitLabel, unitTitle, type MonthGroup } from "@/lib/business-unit";

const BUCKETS = [
  { key: "Current", label: "Current" }, { key: "1-30", label: "1–30 days" }, { key: "31-60", label: "31–60 days" },
  { key: "61-90", label: "61–90 days" }, { key: "91-120", label: "91–120 days" }, { key: "120+", label: "Over 120 days" },
];
const n = (v: any) => Number(v ?? 0);
const money = (v: any) => peso(v);

export default function SOAPage() {
  const supabase = createClient();
  const unit = useUnit();
  const [customers, setCustomers] = useState<any[]>([]);
  const [uploads, setUploads] = useState<MonthGroup[]>([]);
  const [company, setCompany] = useState<any>(null);
  const [me, setMe] = useState<{ id: string; name: string }>({ id: "", name: "" });
  const [customerId, setCustomerId] = useState("");
  const [uploadId, setUploadId] = useState("");
  const [items, setItems] = useState<any[]>([]);
  const [history, setHistory] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const [templateKey, setTemplateKey] = useState<string>(SOA_TEMPLATES[0].key);
  const [email, setEmail] = useState({ to: "", cc: "", subject: "", body: "" });
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    (async () => {
      const [{ data: { user } }, cust, { data: ups }, { data: co }] = await Promise.all([
        supabase.auth.getUser(),
        fetchAll((f, t) => (unit === "All" ? supabase.from("ar_customer_summary").select("customer_id, customer_code, name, net_balance, open_items")
          : supabase.from("ar_customer_unit_summary").select("customer_id, customer_code, name, net_balance, open_items").eq("business_unit", unit)).order("customer_id").range(f, t)),
        supabase.from("ar_upload_totals").select("*").eq("status", "Active").order("as_of_date", { ascending: false }),
        supabase.from("company_settings").select("*").maybeSingle(),
      ]);
      const { data: prof } = user ? await supabase.from("profiles").select("full_name").eq("id", user.id).single() : { data: null };
      setMe({ id: user?.id ?? "", name: prof?.full_name && !prof.full_name.includes("@") ? prof.full_name : "" });
      setCustomers(cust.sort((a: any, b: any) => String(a.customer_code).localeCompare(String(b.customer_code))));
      const groups = monthGroups(ups ?? [], unit);
      setUploads(groups);
      setUploadId((cur) => groups.some((g) => g.key === cur) ? cur : groups[0]?.key ?? "");
      setCompany(co);
      const pre = new URLSearchParams(window.location.search).get("customer");
      if (pre) setCustomerId(pre);
    })();
  }, [supabase, unit]);

  const [customer, setCustomer] = useState<any>(null);
  useEffect(() => {
    if (!customerId) { setCustomer(null); return; }
    supabase.from("customers").select("*").eq("id", customerId).single().then(({ data }) => setCustomer(data));
    supabase.from("soa_statements").select("*, profiles(full_name)").eq("customer_id", customerId).order("created_at", { ascending: false }).limit(10)
      .then(({ data }) => setHistory(data ?? []));
  }, [supabase, customerId]);

  const upload = uploads.find((g) => g.key === uploadId);
  const idsKey = upload?.ids.join(",") ?? "";
  useEffect(() => {
    if (!customerId || !idsKey) { setItems([]); return; }
    setLoading(true);
    fetchAll((f, t) => supabase.from("invoice_aging")
      .select("id, transaction_type, invoice_date, invoice_number, due_date, days_outstanding, aging_bucket, amount, balance, business_unit")
      .in("upload_id", idsKey.split(",")).eq("customer_id", customerId).neq("balance", 0)
      .order("business_unit").order("invoice_date").order("invoice_number").range(f, t))
      .then(setItems).catch((e) => setMessage({ kind: "error", text: e.message })).finally(() => setLoading(false));
  }, [supabase, customerId, idsKey]);

  const cutoff = upload?.asOf ?? todayISO();
  const totals = useMemo(() => {
    const charges = items.filter((i) => n(i.balance) > 0).reduce((s, i) => s + n(i.balance), 0);
    const credits = items.filter((i) => n(i.balance) < 0).reduce((s, i) => s + n(i.balance), 0);
    const aging = Object.fromEntries(BUCKETS.map((b) => [b.key, items.filter((i) => n(i.balance) > 0 && i.aging_bucket === b.key).reduce((s, i) => s + n(i.balance), 0)]));
    return { charges, credits, net: charges + credits, aging };
  }, [items]);

  const companyName = company?.company_name && company.company_name !== "Your Company" ? company.company_name : "";
  // Bill to = corporate name, with "Account: <company / branch name>" underneath; the code shows on the right.
  const corporate = customer?.registered_name?.trim() || "";
  const customerName = corporate || customer?.name || "";
  const emailName = corporate && customer?.name && corporate.toLowerCase() !== customer.name.toLowerCase() ? `${corporate} (${customer.name})` : customerName;

  // Refill the email whenever the template, customer or amounts change.
  useEffect(() => {
    if (!customer) return;
    const t = SOA_TEMPLATES.find((x) => x.key === templateKey)!;
    const values = {
      "Customer Name": emailName, "Cutoff Date": fmtDate(cutoff), "Amount Due": money(totals.net),
      "Sender Name": me.name || "", "Company Name": companyName,
    };
    setEmail({
      to: customer.email ?? "", cc: customer.cc_emails ?? "",
      subject: fillTemplate(t.subject, values),
      body: fillTemplate(t.body, values).replace(/\n\n\n+/g, "\n\n").replace(/\n+$/, ""),
    });
  }, [templateKey, customer, emailName, cutoff, totals.net, me.name, companyName]);

  async function log(action: string, withEmail = false) {
    if (!customer) return;
    const { error } = await supabase.from("soa_statements").insert({
      customer_id: customer.id, upload_id: upload?.ids.length === 1 ? upload.ids[0] : null, business_unit: unit, as_of_date: cutoff, net_balance: Math.round(totals.net * 100) / 100,
      open_items: items.length, action, template: withEmail ? templateKey : null,
      email_to: withEmail ? email.to : null, email_cc: withEmail ? email.cc : null,
      subject: withEmail ? email.subject : null, body: withEmail ? email.body : null, generated_by: me.id,
    });
    if (!error) {
      const { data } = await supabase.from("soa_statements").select("*, profiles(full_name)").eq("customer_id", customer.id).order("created_at", { ascending: false }).limit(10);
      setHistory(data ?? []);
    }
  }

  function printSOA() {
    const old = document.title;
    document.title = `SOA ${unit === "All" ? "" : unit + " "}${customer?.customer_code ?? ""} ${cutoff}`; // becomes the PDF file name
    log("Printed");
    window.print();
    setTimeout(() => (document.title = old), 500);
  }

  async function copyEmail() {
    await navigator.clipboard.writeText(`To: ${email.to}\nCc: ${email.cc}\nSubject: ${email.subject}\n\n${email.body}`);
    setCopied(true); setTimeout(() => setCopied(false), 1500);
    log("Email drafted", true);
  }

  function openMail() {
    const q = new URLSearchParams();
    if (email.cc) q.set("cc", email.cc);
    q.set("subject", email.subject);
    q.set("body", email.body);
    log("Email opened", true);
    window.location.href = `mailto:${encodeURIComponent(email.to).replace(/%40/g, "@").replace(/%2C/g, ",")}?${q.toString().replace(/\+/g, "%20")}`;
  }

  // ---- Phase 4: email sending ----
  // The SOA as an Excel workbook (also used as the .eml attachment)
  function soaWorkbook() {
    const aoa: any[][] = [
      [companyName || "Company"], [company?.address ?? ""], [company?.tin ? `TIN: ${company.tin}` : ""], [],
      ["STATEMENT OF ACCOUNT"], [`Bill to: ${customerName}`], [`Account: ${customer?.name ?? ""}`], [`Customer code: ${customer?.customer_code ?? ""}`],
      [`Business unit: ${unitTitle(unit)}`], [`Cutoff: As of ${fmtDate(cutoff)}`], [],
      [...(unit === "All" ? ["Unit"] : []), "Date", "Type", "Document No.", "Due Date", "Days", "Original Amount", "Balance"],
      ...items.map((i) => [...(unit === "All" ? [i.business_unit === "Vehicle" ? "CBU" : "Parts"] : []), i.invoice_date, i.transaction_type ?? "Invoice", i.invoice_number, i.due_date,
        n(i.balance) > 0 && i.days_outstanding > 0 ? i.days_outstanding : "", n(i.amount), n(i.balance)]),
      [], ["Total open charges", totals.charges], ["Less: unapplied payments / credits", totals.credits], ["AMOUNT DUE", totals.net], [],
      ["Aging of open charges"], [...BUCKETS.map((b) => b.label), "Total"], [...BUCKETS.map((b) => totals.aging[b.key]), totals.charges],
    ];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws["!cols"] = [{ wch: 14 }, { wch: 16 }, { wch: 18 }, { wch: 14 }, { wch: 8 }, { wch: 18 }, { wch: 18 }, { wch: 16 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "SOA");
    return wb;
  }
  const soaFileName = () => `SOA ${unit === "All" ? "" : unit + " "}${customer?.customer_code ?? ""} ${cutoff}`.replace(/[^\w\- ]+/g, "");
  function downloadSoaExcel() { XLSX.writeFile(soaWorkbook(), `${soaFileName()}.xlsx`); log("Excel SOA downloaded"); }

  const b64 = (text: string) => btoa(unescape(encodeURIComponent(text))).replace(/.{76}/g, "$&\r\n");
  // .eml draft with the Excel SOA attached — opens as an unsent draft in Outlook / Apple Mail / Thunderbird
  function downloadEml() {
    const xlsx = XLSX.write(soaWorkbook(), { type: "base64", bookType: "xlsx" }).replace(/.{76}/g, "$&\r\n");
    const boundary = "----avar" + Date.now();
    const enc = (t: string) => `=?UTF-8?B?${btoa(unescape(encodeURIComponent(t)))}?=`;
    const eml = [
      `To: ${email.to}`, ...(email.cc ? [`Cc: ${email.cc}`] : []), `Subject: ${enc(email.subject)}`, "X-Unsent: 1", "MIME-Version: 1.0",
      `Content-Type: multipart/mixed; boundary="${boundary}"`, "", `--${boundary}`,
      "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", b64(email.body), "", `--${boundary}`,
      `Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet; name="${soaFileName()}.xlsx"`,
      "Content-Transfer-Encoding: base64", `Content-Disposition: attachment; filename="${soaFileName()}.xlsx"`, "", xlsx, "", `--${boundary}--`, "",
    ].join("\r\n");
    const url = URL.createObjectURL(new Blob([eml], { type: "message/rfc822" }));
    const a = document.createElement("a"); a.href = url; a.download = `${soaFileName()}.eml`; a.click(); URL.revokeObjectURL(url);
    log("Email draft (.eml) with SOA", true);
  }
  function openWebMail(kind: "gmail" | "outlook") {
    const p = new URLSearchParams();
    if (kind === "gmail") { p.set("view", "cm"); p.set("fs", "1"); p.set("to", email.to); if (email.cc) p.set("cc", email.cc); p.set("su", email.subject); p.set("body", email.body); }
    else { p.set("to", email.to); if (email.cc) p.set("cc", email.cc); p.set("subject", email.subject); p.set("body", email.body); }
    log(kind === "gmail" ? "Email opened (Gmail)" : "Email opened (Outlook web)", true);
    window.open(kind === "gmail" ? `https://mail.google.com/mail/?${p}` : `https://outlook.office.com/mail/deeplink/compose?${p}`, "_blank", "noopener");
  }
  async function markSent() {
    await log("Emailed — sent", true);
    setMessage({ kind: "ok", text: `Logged as sent to ${email.to || "the customer"}. It shows in SOA history and the SOA Sending History report.` });
  }

  const missing = customer ? [!customer.registered_name && "corporate name (Bill to)", !customer.email && "email", !customer.address && "address", !customer.tin && "TIN"].filter(Boolean) : [];

  return (
    <div className="flex flex-col gap-4">
      {/* Controls */}
      <div className="no-print card p-4 grid grid-cols-1 md:grid-cols-3 gap-2.5 items-end">
        <div className="md:col-span-2">
          <Field label="Customer">
            <select className="input" value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
              <option value="">Choose a customer…</option>
              {customers.map((c) => <option key={c.customer_id} value={c.customer_id}>{c.customer_code} {c.name}{n(c.open_items) ? ` — ${peso(c.net_balance, 0)}` : ""}</option>)}
            </select>
          </Field>
        </div>
        <Field label="Cutoff (NetSuite aging as of)">
          <select className="input" value={uploadId} onChange={(e) => setUploadId(e.target.value)}>
            {uploads.map((g) => <option key={g.key} value={g.key}>{fmtDate(g.asOf)} — {g.label}{unit === "All" ? ` (${g.units.map((x) => x === "Vehicle" ? "CBU" : x).join(" + ")})` : ""}</option>)}
          </select>
        </Field>
      </div>

      <Notice message={message} onClose={() => setMessage(null)} />

      {!customerId && <div className="no-print card p-8 text-center text-sm" style={{ color: "var(--sub)" }}>Choose a customer to prepare their Statement of Account.</div>}

      {customer && (
        <div className="grid grid-cols-1 xl:grid-cols-[1fr_420px] gap-4 items-start">
          {/* ---------- SOA document ---------- */}
          <div>
            <div className="no-print flex flex-wrap gap-2 mb-2.5">
              <button onClick={printSOA} disabled={loading} className="btn-accent"><Printer size={14} /> Print / Save as PDF</button>
              <Link href={`/dashboard/customers/${customer.id}`} className="btn-ghost">Customer profile</Link>
            </div>
            {missing.length > 0 && (
              <div className="no-print text-xs rounded-lg p-2.5 mb-2.5 bg-amber-50 text-amber-700 flex gap-1.5">
                <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                Customer {missing.join(", ")} missing — add in <Link href={`/dashboard/customers/${customer.id}`} className="underline">Customer profile → Edit</Link>.
              </div>
            )}
            {!companyName && (
              <div className="no-print text-xs rounded-lg p-2.5 mb-2.5 bg-amber-50 text-amber-700">Your company name and address aren't set — add them in <Link href="/dashboard/settings" className="underline">Settings → Company</Link>.</div>
            )}

            <div className="soa-paper bg-white text-black rounded-xl p-6 md:p-8 shadow-sm" style={{ color: "#111", background: "#fff" }}>
              <div className="flex justify-between gap-6 border-b-2 border-black pb-3 mb-4">
                <div>
                  <div className="text-lg font-bold uppercase">{companyName || "Company name"}</div>
                  {company?.address && <div className="text-xs">{company.address}</div>}
                  <div className="text-xs">{[company?.phone, company?.contact_email].filter(Boolean).join(" · ")}</div>
                  {company?.tin && <div className="text-xs">TIN: {company.tin}</div>}
                </div>
                <div className="text-right">
                  <div className="text-xl font-bold tracking-wide">STATEMENT OF ACCOUNT</div>
                  <div className="text-xs mt-1">Statement date: <b>{fmtDate(todayISO())}</b></div>
                  <div className="text-xs">Cutoff: <b>As of {fmtDate(cutoff)}</b></div>
                  <div className="text-xs">Business unit: <b>{unitTitle(unit)}</b></div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-6 text-xs mb-4">
                <div>
                  <div className="font-bold uppercase text-[10px] text-gray-500">Bill to</div>
                  <div className="font-bold text-sm">{customerName}</div>
                  <div>Account: <b>{customer.name}</b></div>
                  {customer.address && <div>{customer.address}</div>}
                  {customer.tin && <div>TIN: {customer.tin}</div>}
                  {(customer.accounting_contact || customer.contact_person) && <div>Attention: {customer.accounting_contact || customer.contact_person}</div>}
                </div>
                <div className="text-right">
                  <div>Customer code: <b>{customer.customer_code}</b></div>
                  {unit !== "Vehicle" && customer.payment_terms && <div>Terms{unit === "All" ? " (Parts)" : ""}: {customer.payment_terms}</div>}
                  {unit !== "Parts" && customer.vehicle_payment_terms && <div>Terms{unit === "All" ? " (CBU)" : ""}: {customer.vehicle_payment_terms}</div>}
                  <div className="mt-2 inline-block border-2 border-black px-3 py-1.5 text-left">
                    <div className="text-[10px] uppercase">Amount due</div>
                    <div className="text-lg font-bold">{money(totals.net)}</div>
                  </div>
                </div>
              </div>

              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-y border-black">
                    {unit === "All" && <th className="text-left py-1.5 pr-2">Unit</th>}<th className="text-left py-1.5 pr-2">Date</th><th className="text-left py-1.5 pr-2">Type</th><th className="text-left py-1.5 pr-2">Document No.</th>
                    <th className="text-left py-1.5 pr-2">Due Date</th><th className="text-right py-1.5 pr-2">Days</th>
                    <th className="text-right py-1.5 pr-2">Original Amount</th><th className="text-right py-1.5">Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {loading && <tr><td colSpan={unit === "All" ? 8 : 7} className="py-4 text-center">Loading…</td></tr>}
                  {!loading && items.length === 0 && <tr><td colSpan={unit === "All" ? 8 : 7} className="py-4 text-center">No open items as of {fmtDate(cutoff)}.</td></tr>}
                  {items.map((i) => (
                    <tr key={i.id} className="border-b border-gray-200">
                      {unit === "All" && <td className="py-1 pr-2">{i.business_unit === "Vehicle" ? "CBU" : "Parts"}</td>}
                      <td className="py-1 pr-2 whitespace-nowrap">{fmtDate(i.invoice_date)}</td>
                      <td className="py-1 pr-2">{i.transaction_type ?? "Invoice"}</td>
                      <td className="py-1 pr-2">{i.invoice_number}</td>
                      <td className="py-1 pr-2 whitespace-nowrap">{fmtDate(i.due_date)}</td>
                      <td className="py-1 pr-2 text-right">{n(i.balance) > 0 && i.days_outstanding > 0 ? i.days_outstanding : "—"}</td>
                      <td className="py-1 pr-2 text-right whitespace-nowrap">{money(i.amount)}</td>
                      <td className="py-1 text-right whitespace-nowrap font-semibold">{money(i.balance)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="flex justify-end mt-3">
                <table className="text-xs w-72">
                  <tbody>
                    <tr><td className="py-0.5">Total open charges</td><td className="text-right">{money(totals.charges)}</td></tr>
                    <tr><td className="py-0.5">Less: unapplied payments / credits</td><td className="text-right">{money(totals.credits)}</td></tr>
                    <tr className="border-t-2 border-black font-bold text-sm"><td className="py-1">AMOUNT DUE</td><td className="text-right">{money(totals.net)}</td></tr>
                  </tbody>
                </table>
              </div>

              <div className="mt-4">
                <div className="font-bold uppercase text-[10px] text-gray-500 mb-1">Aging of open charges</div>
                <table className="w-full text-xs border border-gray-300">
                  <thead><tr className="bg-gray-100">{BUCKETS.map((b) => <th key={b.key} className="py-1 px-1 text-center border border-gray-300">{b.label}</th>)}<th className="py-1 px-1 border border-gray-300">Total</th></tr></thead>
                  <tbody><tr>{BUCKETS.map((b) => <td key={b.key} className="py-1 px-1 text-center border border-gray-300 whitespace-nowrap">{money(totals.aging[b.key])}</td>)}<td className="py-1 px-1 text-center border border-gray-300 font-bold whitespace-nowrap">{money(totals.charges)}</td></tr></tbody>
                </table>
              </div>

              <p className="text-[11px] mt-4 leading-snug">{company?.soa_note || DEFAULT_SOA_NOTE}</p>

              <div className="grid grid-cols-2 gap-10 mt-8 text-xs">
                <div><div className="border-t border-black pt-1">Prepared by{me.name ? `: ${me.name}` : ""}</div><div className="text-gray-500">Accounts Receivable Department</div></div>
                <div><div className="border-t border-black pt-1">Received / confirmed by (signature over printed name, date)</div></div>
              </div>
            </div>
          </div>

          {/* ---------- Email draft ---------- */}
          <div className="no-print flex flex-col gap-4">
            <div className="card p-4 flex flex-col gap-2.5">
              <div className="flex items-center gap-2"><Mail size={16} style={{ color: "var(--accent)" }} /><div className="font-display text-lg font-bold">Draft email</div></div>
              <Field label="Template">
                <select className="input" value={templateKey} onChange={(e) => setTemplateKey(e.target.value)}>
                  {SOA_TEMPLATES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
                </select>
              </Field>
              <Field label="To"><input className="input" value={email.to} onChange={(e) => setEmail({ ...email, to: e.target.value })} placeholder="customer@email.com" /></Field>
              <Field label="CC"><input className="input" value={email.cc} onChange={(e) => setEmail({ ...email, cc: e.target.value })} /></Field>
              <Field label="Subject"><input className="input" value={email.subject} onChange={(e) => setEmail({ ...email, subject: e.target.value })} /></Field>
              <Field label="Message"><textarea className="input min-h-[300px] leading-relaxed" value={email.body} onChange={(e) => setEmail({ ...email, body: e.target.value })} /></Field>
              <div className="text-[11px]" style={{ color: "var(--faint)" }}>
                <b>Best:</b> “Outlook draft with SOA” downloads an email that opens in Outlook with the Excel SOA already attached. For a PDF, use <b>Print / Save as PDF</b> and attach it yourself.
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button onClick={downloadEml} disabled={!email.to || !items.length} className="btn-accent col-span-2" title={email.to ? "" : "Add the customer's email first"}><Download size={14} /> Outlook draft with SOA attached (.eml)</button>
                <button onClick={openMail} disabled={!email.to} className="btn-ghost"><Mail size={14} /> Email app</button>
                <button onClick={() => openWebMail("outlook")} disabled={!email.to} className="btn-ghost"><Mail size={14} /> Outlook web</button>
                <button onClick={() => openWebMail("gmail")} disabled={!email.to} className="btn-ghost"><Mail size={14} /> Gmail</button>
                <button onClick={downloadSoaExcel} disabled={!items.length} className="btn-ghost"><FileSpreadsheet size={14} /> Excel SOA</button>
                <button onClick={copyEmail} className="btn-ghost">{copied ? <Check size={14} /> : <Copy size={14} />} {copied ? "Copied" : "Copy text"}</button>
                <button onClick={markSent} disabled={!customer} className="btn-ghost"><Send size={14} /> Mark as sent</button>
              </div>
            </div>

            <div className="card p-4">
              <div className="flex items-center gap-2 mb-2"><History size={15} /><div className="font-semibold text-sm">SOA history</div></div>
              {history.length === 0 && <div className="text-xs" style={{ color: "var(--faint)" }}>No SOA printed or emailed yet.</div>}
              {history.map((h) => (
                <div key={h.id} className="text-xs py-1.5 border-b last:border-0" style={{ borderColor: "var(--line)" }}>
                  <div className="flex justify-between"><b>{h.action}</b><span style={{ color: "var(--faint)" }}>{new Date(h.created_at).toLocaleString("en-PH", { dateStyle: "medium", timeStyle: "short" })}</span></div>
                  <div style={{ color: "var(--sub)" }}>As of {fmtDate(h.as_of_date)} · {money(h.net_balance)}{h.email_to ? ` · to ${h.email_to}` : ""} · {h.profiles?.full_name ?? ""}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
