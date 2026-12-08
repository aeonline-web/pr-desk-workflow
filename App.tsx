import { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent, ReactNode } from "react";
import { downloadXlsx, XS } from "./xlsx";
import type { XlsxSheet } from "./xlsx";

type Config = { url: string; publishableKey: string };
type Session = { accessToken: string; refreshToken: string; expiresAtMs: number };
type WorkType = "CHECK" | "REPAIR" | "SERVICE" | "OTHER";
type PrItem = { id: string; pr_id: string; line_no: number; description: string; work_type: WorkType; status: string; quoted_quantity?: number | null; quoted_unit?: string | null; quoted_unit_price?: number | null };
type PrRow = { id: string; pr_number: string; project_name?: string | null; quotation_no?: string | null; quotation_supplier?: string | null; opened_date: string; sap_no: string | null; closed_at: string | null; pr_items: PrItem[] };
type Allocation = { id: string; po_line_id: string; pr_item_id: string; allocated_quantity: number };
type PoLine = { id: string; po_id: string; line_no: number; description: string; unit_price: number; quantity: number; unit: string; total_price: number; po_line_pr_items: Allocation[] };
type PoRow = { id: string; po_number: string; po_date: string; supplier: string; expected_delivery_date: string | null; purchase_order_lines: PoLine[] };
type ReceiptLine = { id: string; po_line_pr_item_id: string; received_quantity: number; note: string | null };
type ReceiptRow = { id: string; po_id: string; receipt_date: string; delivery_note: string | null; notes: string | null; created_by: string; goods_receipt_items: ReceiptLine[] };
type LogRow = { id: number; pr_id: string | null; po_id: string | null; receipt_id: string | null; event_type: string; note: string; metadata: Record<string, unknown> | null; created_at: string; created_by: string | null };
type AuthPayload = { access_token: string; refresh_token: string; expires_in?: number; user?: { email?: string } };
type PrDraftItem = { description: string; work_type: WorkType; quantity: string; unit: string; unit_price: string };
type PoDraftLine = { pr_item_id: string; unit_price: string; quantity: string; unit: string };
type ReceiptDraftLine = { allocation_id: string; quantity_received: string; note: string };
type Tab = "dashboard" | "pr" | "po" | "receipt" | "logbook" | "reports" | "delivery";
type DeliveryStatus = "overdue" | "due7" | "later" | "undated" | "complete";
type DeliveryFilter = "open" | "all" | DeliveryStatus;
type DeliveryLineStatus = { line: PoLine; ordered: number; received: number; remaining: number };
type DeliveryMonitorRow = { po: PoRow; lines: DeliveryLineStatus[]; status: DeliveryStatus; daysUntilDue: number | null };
type Snapshot = { label: string; className: string };
type SearchOption = { value: string; label: string; detail?: string; meta?: string; searchText?: string };
type ActorRow = { id: string; display_name: string };
type ConfirmAction = { title: string; body: string; confirmLabel: string; success: string; failure: string; run: () => Promise<void> };
type WorkflowTone = "amber" | "violet" | "blue" | "emerald" | "slate";
type WorkflowGroupProps = { step: string; title: string; description: string; count: number; tone: WorkflowTone; children: ReactNode };

const workflowToneClasses: Record<WorkflowTone, string> = {
  amber: "border-amber-100 bg-amber-50 text-amber-900",
  violet: "border-violet-100 bg-violet-50 text-violet-900",
  blue: "border-blue-100 bg-blue-50 text-blue-900",
  emerald: "border-emerald-100 bg-emerald-50 text-emerald-900",
  slate: "border-slate-200 bg-slate-100 text-slate-700",
};

function WorkflowGroup({ step, title, description, count, tone, children }: WorkflowGroupProps) {
  return <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
    <header className={`flex items-center justify-between gap-3 border-b px-4 py-3 ${workflowToneClasses[tone]}`}>
      <div><p className="text-[10px] font-bold uppercase tracking-widest opacity-70">ขั้นตอน {step}</p><h3 className="font-bold">{title}</h3><p className="mt-0.5 text-xs opacity-80">{description}</p></div>
      <span className="shrink-0 rounded-full bg-white px-3 py-1 text-sm font-bold shadow-sm">{count}</span>
    </header>
    <div className="divide-y divide-slate-100">{children}</div>
  </section>;
}

const CONFIG_KEY = "prdesk.supabase.browser-config.v1";
const SESSION_KEY = "prdesk.supabase.session.v1";
const WORK_TYPES: WorkType[] = ["CHECK", "REPAIR", "SERVICE", "OTHER"];
const fieldClass = "mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-800 shadow-sm outline-none transition placeholder:text-slate-400 focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100";
const registerFieldClass = "mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3 text-sm font-medium text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-teal-500 focus:bg-white focus:ring-4 focus:ring-teal-100";

type SearchableComboboxProps = {
  id: string;
  label: string;
  value: string;
  options: SearchOption[];
  onChange: (value: string) => void;
  placeholder: string;
  emptyMessage?: string;
};
function SearchableCombobox({ id, label, value, options, onChange, placeholder, emptyMessage = "ไม่พบรายการที่ตรงกัน" }: SearchableComboboxProps) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const skipNextSync = useRef(false);
  const selected = options.find((option) => option.value === value);
  const normalized = query.trim().toLocaleLowerCase();
  const matches = options.filter((option) => `${option.label} ${option.detail ?? ""} ${option.searchText ?? ""}`.toLocaleLowerCase().includes(normalized)).slice(0, 8);

  useEffect(() => {
    if (skipNextSync.current) { skipNextSync.current = false; return; }
    setQuery(selected?.label ?? "");
  }, [value, selected?.label]);

  function choose(option: SearchOption) {
    setQuery(option.label);
    setOpen(false);
    setActiveIndex(0);
    onChange(option.value);
  }
  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" && matches.length) {
      event.preventDefault(); setOpen(true); setActiveIndex((index) => Math.min(index + 1, matches.length - 1));
    } else if (event.key === "ArrowUp" && matches.length) {
      event.preventDefault(); setOpen(true); setActiveIndex((index) => Math.max(index - 1, 0));
    } else if (event.key === "Enter" && open && matches.length) {
      event.preventDefault(); choose(matches[activeIndex] ?? matches[0]);
    } else if (event.key === "Escape") {
      setOpen(false); setQuery(selected?.label ?? "");
    }
  }
  return <label className="relative block text-sm font-semibold text-slate-700" htmlFor={id}>
    {label}
    <div className="relative">
      <input id={id} role="combobox" aria-autocomplete="list" aria-expanded={open} aria-controls={`${id}-listbox`} aria-activedescendant={open && matches.length ? `${id}-option-${activeIndex}` : undefined} autoComplete="off" className={`${fieldClass} pr-16`} value={query} placeholder={placeholder}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 120)}
        onChange={(event) => { setQuery(event.target.value); setOpen(true); setActiveIndex(0); if (value) { skipNextSync.current = true; onChange(""); } }}
        onKeyDown={handleKeyDown} />
      {(query || value) && <button type="button" aria-label={`ล้าง ${label}`} className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg px-2 py-1 text-xs font-bold text-slate-500 hover:bg-slate-100" onMouseDown={(event) => event.preventDefault()} onClick={() => { setQuery(""); setOpen(false); setActiveIndex(0); onChange(""); }}>ล้าง</button>}
    </div>
    {open && <div className="absolute left-0 right-0 top-full z-40 mt-1 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
      {matches.length ? <ul id={`${id}-listbox`} role="listbox" aria-label={`${label} suggestions`} className="max-h-72 overflow-y-auto py-1">
        {matches.map((option, index) => <li id={`${id}-option-${index}`} key={option.value} role="option" aria-selected={index === activeIndex} onMouseDown={(event) => event.preventDefault()} onClick={() => choose(option)} className={`cursor-pointer px-3.5 py-2.5 ${index === activeIndex ? "bg-indigo-50" : "hover:bg-slate-50"}`}>
          <span className="block text-sm font-bold text-slate-800">{option.label}</span>
          {option.detail && <span className="mt-0.5 block truncate text-xs font-normal text-slate-500">{option.detail}</span>}
        </li>)}
      </ul> : <p className="p-3 text-sm font-normal text-slate-500">{normalized ? emptyMessage : "เริ่มพิมพ์เพื่อค้นหา"}</p>}
      {options.length > matches.length && <p className="border-t bg-slate-50 px-3 py-2 text-[11px] font-normal text-slate-500">แสดงไม่เกิน 8 รายการ — พิมพ์เพิ่มเพื่อจำกัดผลลัพธ์</p>}
    </div>}
  </label>;
}
type PoItemPickerProps = { id: string; label: string; value: string; options: SearchOption[]; onChange: (value: string) => void; placeholder: string; emptyMessage?: string };
function PoItemPicker({ id, label, value, options, onChange, placeholder, emptyMessage = "ไม่พบ PR item ที่พร้อมลง PO" }: PoItemPickerProps) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const selected = options.find((option) => option.value === value);
  const normalized = query.trim().toLocaleLowerCase();
  const matches = options.filter((option) => `${option.label} ${option.meta ?? ""} ${option.detail ?? ""} ${option.searchText ?? ""}`.toLocaleLowerCase().includes(normalized)).slice(0, 8);

  function choose(option: SearchOption) {
    onChange(option.value);
    setQuery("");
    setOpen(false);
    setActiveIndex(0);
  }
  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" && matches.length) { event.preventDefault(); setOpen(true); setActiveIndex((index) => Math.min(index + 1, matches.length - 1)); }
    else if (event.key === "ArrowUp" && matches.length) { event.preventDefault(); setOpen(true); setActiveIndex((index) => Math.max(index - 1, 0)); }
    else if (event.key === "Enter" && open && matches.length) { event.preventDefault(); choose(matches[activeIndex] ?? matches[0]); }
    else if (event.key === "Escape") setOpen(false);
  }
  return <div className="space-y-2.5">
    <label htmlFor={id} className="flex items-center justify-between gap-2 text-xs font-extrabold text-slate-700"><span>{label}</span><span className="rounded-full bg-slate-100 px-2 py-1 text-[10px] font-bold text-slate-500">{options.length} รายการพร้อมลง PO</span></label>
    <div className="relative">
      <div className={`flex items-center gap-2 rounded-2xl border bg-white px-3.5 shadow-sm transition ${open ? "border-indigo-400 ring-4 ring-indigo-100" : "border-slate-200 hover:border-slate-300"}`}>
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-5 w-5 shrink-0 text-indigo-500"><circle cx="10.8" cy="10.8" r="6.8" stroke="currentColor" strokeWidth="1.8"/><path d="m16 16 4.2 4.2" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg>
        <input ref={inputRef} id={id} role="combobox" aria-autocomplete="list" aria-expanded={open} aria-controls={`${id}-listbox`} aria-activedescendant={open && matches.length ? `${id}-option-${activeIndex}` : undefined} autoComplete="off" className="min-w-0 flex-1 border-0 bg-transparent py-3 text-sm font-medium text-slate-800 outline-none placeholder:text-slate-400 focus:ring-0" value={query} placeholder={placeholder} onFocus={() => setOpen(true)} onBlur={() => window.setTimeout(() => setOpen(false), 140)} onChange={(event) => { setQuery(event.target.value); setOpen(true); setActiveIndex(0); if (value) onChange(""); }} onKeyDown={handleKeyDown} />
        {query ? <button type="button" aria-label="ล้างคำค้น" className="rounded-lg px-2 py-1 text-xs font-bold text-slate-400 hover:bg-slate-100" onMouseDown={(event) => event.preventDefault()} onClick={() => { setQuery(""); setOpen(true); inputRef.current?.focus(); }}>ล้าง</button> : <span className={`text-xs text-slate-400 transition ${open ? "rotate-180" : ""}`}>⌄</span>}
      </div>
      {open && <div className="absolute left-0 right-0 top-full z-50 mt-2 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl shadow-slate-900/15">
        <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-4 py-2.5"><p className="text-[10px] font-extrabold uppercase tracking-widest text-slate-500">เลือก PR item</p><p className="text-[10px] font-semibold text-slate-400">{normalized ? `${matches.length} ผลลัพธ์` : "รายการล่าสุด"}</p></div>
        {matches.length ? <ul id={`${id}-listbox`} role="listbox" aria-label={`${label} suggestions`} className="max-h-80 overflow-y-auto p-2">
          {matches.map((option, index) => <li id={`${id}-option-${index}`} key={option.value} role="option" aria-selected={option.value === value} onMouseDown={(event) => event.preventDefault()} onClick={() => choose(option)} className={`group mb-1 cursor-pointer rounded-xl border p-3 transition last:mb-0 ${index === activeIndex ? "border-indigo-300 bg-indigo-50 shadow-sm" : "border-transparent hover:border-slate-200 hover:bg-slate-50"}`}>
            <div className="flex items-start gap-3"><span className={`mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-xl text-[10px] font-black ${option.value === value ? "bg-emerald-100 text-emerald-700" : "bg-indigo-100 text-indigo-700"}`}>{option.value === value ? "✓" : "PR"}</span><div className="min-w-0 flex-1"><p className="text-xs font-extrabold leading-5 text-slate-800">{option.label}</p>{option.meta && <p className="mt-1 text-[10px] font-bold text-indigo-700">{option.meta}</p>}{option.detail && <p className="mt-1 truncate text-[10px] text-slate-500">อ้างอิงใบเสนอราคา: {option.detail}</p>}</div><span className={`shrink-0 rounded-lg px-2 py-1 text-[9px] font-extrabold ${option.value === value ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-500 group-hover:bg-white"}`}>{option.value === value ? "เลือกแล้ว" : "เลือก"}</span></div>
          </li>)}
        </ul> : <div className="px-5 py-8 text-center"><span className="mx-auto grid h-10 w-10 place-items-center rounded-2xl bg-slate-100 text-lg text-slate-400">⌕</span><p className="mt-2 text-xs font-bold text-slate-700">{normalized ? emptyMessage : "เริ่มพิมพ์เพื่อค้นหา"}</p><p className="mt-1 text-[10px] text-slate-500">ค้นหาได้จากเลข PR, SAP No. หรือรายละเอียดงาน</p></div>}
        {options.length > matches.length && <div className="border-t bg-slate-50 px-4 py-2 text-center text-[10px] font-medium text-slate-500">แสดงสูงสุด 8 รายการ · พิมพ์เพิ่มเพื่อกรองผลลัพธ์</div>}
      </div>}
    </div>
    {selected ? <div className="flex items-start gap-3 rounded-2xl border border-emerald-200 bg-gradient-to-r from-emerald-50 to-white p-3.5"><span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-emerald-100 text-sm font-black text-emerald-700">✓</span><div className="min-w-0 flex-1"><p className="text-[9px] font-extrabold uppercase tracking-widest text-emerald-700">เลือกรายการแล้ว</p><p className="mt-1 break-words text-xs font-extrabold leading-5 text-slate-800">{selected.label}</p>{selected.meta && <p className="mt-1 text-[10px] font-semibold text-slate-500">{selected.meta}</p>}</div><button type="button" className="shrink-0 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[10px] font-bold text-slate-600 hover:border-indigo-200 hover:text-indigo-700" onMouseDown={(event) => event.preventDefault()} onClick={() => { onChange(""); setQuery(""); setOpen(true); inputRef.current?.focus(); }}>เปลี่ยน</button></div> : <p className="rounded-xl border border-dashed border-slate-200 px-3 py-2 text-[10px] text-slate-500">เลือกรายการ PR ที่มี SAP No. และยังไม่ถูกลง PO</p>}
  </div>;
}
const tabs: { id: Tab; label: string }[] = [
  { id: "dashboard", label: "สรุปสถานะ" }, { id: "pr", label: "PR Register" },
  { id: "po", label: "Purchase Orders" }, { id: "receipt", label: "Goods Receipt" },
  { id: "logbook", label: "Logbook" }, { id: "reports", label: "Reports" },
  { id: "delivery", label: "กำหนดส่ง PO" },
];

// Default connection from a Vite .env file (VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY).
// Only the public project URL and publishable/anon key belong here, never a secret/service_role key.
function envConfig(): Config | null {
  const url = String(import.meta.env.VITE_SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
  const publishableKey = String(import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? "").trim();
  return url && publishableKey ? { url, publishableKey } : null;
}
// A value saved in the settings screen (localStorage) wins; otherwise fall back to the .env defaults.
function readConfig(): Config | null {
  try {
    const value = JSON.parse(localStorage.getItem(CONFIG_KEY) || "null") as Config | null;
    if (value?.url && value?.publishableKey) return value;
  } catch { /* ignore a corrupted saved value */ }
  return envConfig();
}
function readSession(): Session | null {
  try { return JSON.parse(localStorage.getItem(SESSION_KEY) || "null") as Session | null; } catch { return null; }
}
function storeSession(data: AuthPayload): Session {
  const value = { accessToken: data.access_token, refreshToken: data.refresh_token, expiresAtMs: Date.now() + Number(data.expires_in ?? 3600) * 1000 };
  localStorage.setItem(SESSION_KEY, JSON.stringify(value));
  return value;
}
class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}
class SessionExpiredError extends Error {
  constructor() { super("เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่"); }
}
async function responseData<T>(response: Response): Promise<T> {
  const text = await response.text();
  let payload: any = null;
  try { payload = text ? JSON.parse(text) : null; } catch { payload = text; }
  if (!response.ok) throw new ApiError(payload?.message || payload?.details || payload?.hint || String(payload || `HTTP ${response.status}`), response.status);
  return payload as T;
}
async function authFetch<T>(url: string, key: string, path: string, init: RequestInit = {}, token?: string): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("apikey", key);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (init.body) headers.set("Content-Type", "application/json");
  return responseData<T>(await fetch(`${url.replace(/\/+$/, "")}${path}`, { ...init, headers }));
}
let refreshInFlight: Promise<Session> | null = null;
function refreshSession(stored: Session): Promise<Session> {
  const config = readConfig();
  if (!config) return Promise.reject(new SessionExpiredError());
  if (!refreshInFlight) {
    refreshInFlight = authFetch<AuthPayload>(config.url, config.publishableKey, "/auth/v1/token?grant_type=refresh_token", { method: "POST", body: JSON.stringify({ refresh_token: stored.refreshToken }) })
      .then(storeSession)
      .catch(() => { throw new SessionExpiredError(); })
      .finally(() => { refreshInFlight = null; });
  }
  return refreshInFlight;
}
async function apiRequest<T>(path: string, session: Session, init: RequestInit = {}): Promise<T> {
  const config = readConfig();
  if (!config) throw new Error("ยังไม่ได้ตั้งค่า Supabase URL และ public key");
  // Always use the freshest stored session and renew it before it expires.
  let active = readSession() ?? session;
  if (active.expiresAtMs < Date.now() + 30_000) active = await refreshSession(active);
  try {
    return await authFetch<T>(config.url, config.publishableKey, path, init, active.accessToken);
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) {
      const renewed = await refreshSession(active);
      return authFetch<T>(config.url, config.publishableKey, path, init, renewed.accessToken);
    }
    throw e;
  }
}
function friendlyError(e: unknown, fallback: string): string {
  if (e instanceof SessionExpiredError) return e.message;
  if (e instanceof TypeError) return "เชื่อมต่อเครือข่ายหรือ Supabase ไม่ได้ กรุณาตรวจอินเทอร์เน็ตแล้วลองใหม่";
  const raw = e instanceof Error ? e.message : "";
  if (!raw) return fallback;
  const rules: [RegExp, string][] = [
    [/JWT expired/i, "เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่"],
    [/Project name is required/i, "กรุณากรอกชื่อโครงการ (Project)"],
    [/could not be matched to the PR items/i, "บันทึกรายละเอียดใบเสนอราคาไม่สำเร็จ ระบบยกเลิกการลงทะเบียนทั้งหมดแล้ว กรุณาแจ้งผู้ดูแลระบบ"],
    [/Each item needs a description/i, "ทุกรายการต้องมีรายละเอียด จำนวนมากกว่า 0 และราคาไม่ติดลบ"],
    [/duplicate key.*po_line_pr_items/i, "รายการ PR นี้ถูกลง PO ไปแล้ว (ถ้า PO ผิด ให้ลบ PO นั้นก่อน)"],
    [/duplicate key.*po_number/i, "PO No. นี้มีอยู่แล้ว กรุณาใช้เลขอื่น"],
    [/duplicate key.*pr_number/i, "หมายเลข PR นี้ลงทะเบียนไว้แล้ว"],
    [/duplicate key/i, "ข้อมูลนี้มีอยู่แล้วในระบบ"],
    [/Only the (PR owner|PO creator|receipt creator)/i, "เฉพาะเจ้าของรายการหรือ STAFF/ADMIN เท่านั้นที่ทำรายการนี้ได้"],
    [/Your role cannot|permission denied|row-level security/i, "บัญชีนี้ไม่มีสิทธิ์ทำรายการนี้ (ตรวจ role ใน Supabase)"],
    [/Could not find the function|schema cache/i, "ไม่พบฟังก์ชันในฐานข้อมูล กรุณารัน migration ตามลำดับ v3 → v3.1 → v3.2 → v3.3 → v3.4"],
    [/Received quantity exceeds/i, "จำนวนรับเกินยอดคงเหลือของ PO"],
    [/Save SAP No/i, "ต้องบันทึก SAP No. ของ PR ก่อนลง PO"],
    [/a PO has already been recorded/i, "ยกเลิก PR ไม่ได้ เพราะมี PO แล้ว (ถ้า PO ผิด ให้ลบ PO ก่อน)"],
    [/closed or cancelled/i, "PR นี้ปิดหรือยกเลิกแล้ว จึงลง PO ไม่ได้"],
    [/goods receipts exist/i, "PO นี้มีการรับของแล้ว ต้องลบรายการรับของก่อน"],
  ];
  return rules.find(([pattern]) => pattern.test(raw))?.[1] ?? raw;
}
async function restoreSession(): Promise<{ session: Session; email: string } | null> {
  const config = readConfig();
  let session = readSession();
  if (!config || !session) return null;
  if (session.expiresAtMs < Date.now() + 30_000) {
    try {
      session = storeSession(await authFetch<AuthPayload>(config.url, config.publishableKey, "/auth/v1/token?grant_type=refresh_token", { method: "POST", body: JSON.stringify({ refresh_token: session.refreshToken }) }));
    } catch { localStorage.removeItem(SESSION_KEY); return null; }
  }
  try {
    const user = await authFetch<{ email?: string }>(config.url, config.publishableKey, "/auth/v1/user", {}, session.accessToken);
    return { session, email: user.email ?? "" };
  } catch { localStorage.removeItem(SESSION_KEY); return null; }
}
function today(): string {
  const date = new Date();
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 10);
}
function daysUntilDate(value: string, referenceDate = today()): number | null {
  const date = value.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const target = Date.parse(`${date}T00:00:00Z`);
  const reference = Date.parse(`${referenceDate}T00:00:00Z`);
  return Number.isFinite(target) && Number.isFinite(reference) ? Math.round((target - reference) / 86_400_000) : null;
}
function formatThaiDate(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return value || "ไม่ระบุ";
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])).toLocaleDateString("th-TH", { day: "numeric", month: "short", year: "numeric" });
}
function formatQuantity(value: number): string {
  return new Intl.NumberFormat("th-TH", { maximumFractionDigits: 3 }).format(value);
}
function reportDateInRange(value: string, from: string, to: string): boolean {
  const date = value.slice(0, 10);
  return (!from || date >= from) && (!to || date <= to);
}
function reportTextMatches(query: string, values: unknown[]): boolean {
  const normalized = query.trim().toLocaleLowerCase("th-TH");
  return !normalized || values.some((value) => String(value ?? "").toLocaleLowerCase("th-TH").includes(normalized));
}
const DEFAULT_UNITS = ["JOB", "EA", "SET", "LOT", "ชุด", "ตัว", "อัน", "เครื่อง", "งาน", "เมตร", "ม้วน", "กล่อง"];
function blankPrItem(): PrDraftItem { return { description: "", work_type: "CHECK", quantity: "1", unit: "JOB", unit_price: "" }; }
function draftLineTotal(item: PrDraftItem): number | null {
  const quantity = Number(item.quantity);
  const price = item.unit_price.trim() === "" ? NaN : Number(item.unit_price);
  return quantity > 0 && Number.isFinite(price) && price >= 0 ? Math.round(quantity * price * 100) / 100 : null;
}
// Paste from Excel: description <tab> quantity <tab> unit <tab> unit price (header rows are skipped).
function parsePastedItems(text: string): PrDraftItem[] {
  const toNumber = (value: string) => { const n = Number(value.replace(/,/g, "")); return value.trim() !== "" && Number.isFinite(n) ? String(n) : ""; };
  return text.split(/\r?\n/)
    .map((line) => line.split("\t").map((cell) => cell.trim()))
    .filter((cells) => cells[0] && !/^(ลำดับ|รายการ|รายละเอียด|item|description)$/i.test(cells[0]))
    .map(([description, quantity = "", unit = "", price = ""]) => ({ description, work_type: "CHECK" as WorkType, quantity: toNumber(quantity) || "1", unit: unit || "JOB", unit_price: toNumber(price) }));
}
function quoteText(item: PrItem): string {
  if (item.quoted_quantity == null) return "";
  const quantity = `${Number(item.quoted_quantity)} ${item.quoted_unit ?? ""}`.trim();
  return item.quoted_unit_price == null ? quantity : `${quantity} × ${money(Number(item.quoted_unit_price))} = ${money(Number(item.quoted_quantity) * Number(item.quoted_unit_price))} บาท`;
}
function quotedTotal(pr: PrRow): number | null {
  const rows = (pr.pr_items ?? []).filter((item) => item.quoted_quantity != null && item.quoted_unit_price != null);
  return rows.length ? Math.round(rows.reduce((sum, item) => sum + Number(item.quoted_quantity) * Number(item.quoted_unit_price), 0) * 100) / 100 : null;
}
function quotedTotalText(pr: PrRow): string { const total = quotedTotal(pr); return total === null ? "" : ` · ประมาณการ ${money(total)} บาท`; }
function projectLine(pr: PrRow) { return <>{pr.project_name ? <p className="text-xs font-semibold text-indigo-700">โครงการ: {pr.project_name}</p> : null}{quotationLine(pr)}</>; }
function quotationLine(pr: PrRow) {
  const values = [pr.quotation_no ? `Quotation No.: ${pr.quotation_no}` : "", pr.quotation_supplier ? `Supplier: ${pr.quotation_supplier}` : ""].filter(Boolean);
  return values.length ? <p className="text-xs text-slate-500">{values.join(" · ")}</p> : null;
}
function money(value: number | null | undefined): string {
  return value == null || !Number.isFinite(Number(value)) ? "—" : Number(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function csvCell(value: unknown): string {
  let text = String(value ?? "");
  // Neutralise spreadsheet formulas (CSV injection) in user-entered text.
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}
function downloadCsv(name: string, header: unknown[], rows: unknown[][]) {
  const csv = "\uFEFF" + [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url; anchor.download = `${name}_${today()}.csv`; anchor.click();
  URL.revokeObjectURL(url);
}
function workTypeLabel(value: WorkType): string {
  return ({ CHECK: "ตรวจเช็ก", REPAIR: "ซ่อม", SERVICE: "Service", OTHER: "อื่น ๆ" })[value];
}
function eventLabel(value: string): string {
  return ({ PR_REGISTERED: "ลงทะเบียน PR", SAP_NO_SAVED: "บันทึก SAP No.", SAP_NO_CLEARED: "ล้าง SAP No.", PURCHASE_ORDER_CREATED: "บันทึก PO", GOODS_RECEIPT_RECORDED: "บันทึก Goods Receipt", PR_CANCELLED: "ยกเลิก PR", PURCHASE_ORDER_VOIDED: "ลบ PO (กรอกผิด)", GOODS_RECEIPT_VOIDED: "ลบรายการรับของ (กรอกผิด)" })[value] ?? value;
}

export default function App() {
  const [config, setConfig] = useState<Config | null>(() => readConfig());
  const [showSettings, setShowSettings] = useState(() => !readConfig());
  const [supabaseUrl, setSupabaseUrl] = useState(() => readConfig()?.url ?? "");
  const [publishableKey, setPublishableKey] = useState(() => readConfig()?.publishableKey ?? "");
  const [session, setSession] = useState<Session | null>(null);
  const [email, setEmail] = useState("");
  const [loginEmail, setLoginEmail] = useState("");
  const [password, setPassword] = useState("");
  const [restoring, setRestoring] = useState(true);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [prs, setPrs] = useState<PrRow[]>([]);
  const [pos, setPos] = useState<PoRow[]>([]);
  const [receipts, setReceipts] = useState<ReceiptRow[]>([]);
  const [logs, setLogs] = useState<LogRow[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [tab, setTab] = useState<Tab>("dashboard");
  const [showConfetti, setShowConfetti] = useState(false);
  const [showCancelled, setShowCancelled] = useState(false);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null);
  const [actors, setActors] = useState<Record<string, string>>({});
  const [selectedPrSearchId, setSelectedPrSearchId] = useState("");
  const [prFieldError, setPrFieldError] = useState<"project" | "prNumber" | "prDate" | "items" | "quote" | null>(null);
  const [prRegistrationStep, setPrRegistrationStep] = useState<1 | 2 | 3>(1);
  const [reportDateFrom, setReportDateFrom] = useState("");
  const [reportDateTo, setReportDateTo] = useState("");
  const [reportSearch, setReportSearch] = useState("");
  const [reportPrStatus, setReportPrStatus] = useState("all");
  const [deliverySearch, setDeliverySearch] = useState("");
  const [deliveryFilter, setDeliveryFilter] = useState<DeliveryFilter>("open");
  const [deliverySort, setDeliverySort] = useState<"earliest" | "latest">("earliest");

  const [prNumber, setPrNumber] = useState("");
  const [prProject, setPrProject] = useState("");
  const [prQuotationNo, setPrQuotationNo] = useState("");
  const [prQuotationSupplier, setPrQuotationSupplier] = useState("");
  const [showPaste, setShowPaste] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [legacySchema, setLegacySchema] = useState(false);
  const [quotationHeaderMissing, setQuotationHeaderMissing] = useState(false);
  const [prDate, setPrDate] = useState(today());
  const [sapNoDraft, setSapNoDraft] = useState<Record<string, string>>({});
  const [prItems, setPrItems] = useState<PrDraftItem[]>([blankPrItem()]);

  const [poNumber, setPoNumber] = useState("");
  const [poDate, setPoDate] = useState(today());
  const [supplier, setSupplier] = useState("");
  const [expectedDate, setExpectedDate] = useState("");
  const [poLines, setPoLines] = useState<PoDraftLine[]>([{ pr_item_id: "", unit_price: "", quantity: "1", unit: "JOB" }]);
  const [poSearch, setPoSearch] = useState("");

  const [receiptPoId, setReceiptPoId] = useState("");
  const [receiptDate, setReceiptDate] = useState(today());
  const [deliveryNote, setDeliveryNote] = useState("");
  const [receiptNotes, setReceiptNotes] = useState("");
  const [receiptLines, setReceiptLines] = useState<ReceiptDraftLine[]>([]);

  useEffect(() => {
    let alive = true;
    restoreSession().then((result) => {
      if (alive && result) { setSession(result.session); setEmail(result.email); }
    }).catch((e: unknown) => {
      if (alive) setError(e instanceof Error ? e.message : "ตรวจสอบเซสชันไม่สำเร็จ");
    }).finally(() => { if (alive) setRestoring(false); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const update = () => document.documentElement.style.setProperty("--parallax-offset", `${window.scrollY}px`);
    update(); window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, []);

  useEffect(() => {
    if (!session) { setPrs([]); setPos([]); setReceipts([]); setLogs([]); return; }
    let alive = true;
    setLoading(true); setError("");
    const prSelect = (schema: "v3.4" | "v3.3" | "legacy") => new URLSearchParams({
      select: schema === "v3.4"
        ? "id,pr_number,project_name,quotation_no,quotation_supplier,opened_date,sap_no,closed_at,pr_items(id,pr_id,line_no,description,work_type,status,quoted_quantity,quoted_unit,quoted_unit_price)"
        : schema === "v3.3"
          ? "id,pr_number,project_name,opened_date,sap_no,closed_at,pr_items(id,pr_id,line_no,description,work_type,status,quoted_quantity,quoted_unit,quoted_unit_price)"
          : "id,pr_number,opened_date,sap_no,closed_at,pr_items(id,pr_id,line_no,description,work_type,status)",
      order: "opened_date.desc", limit: "500",
    });
    let legacy = false;
    let quotationMissing = false;
    const poQuery = new URLSearchParams({ select: "id,po_number,po_date,supplier,expected_delivery_date,purchase_order_lines(id,po_id,line_no,description,unit_price,quantity,unit,total_price,po_line_pr_items(id,po_line_id,pr_item_id,allocated_quantity))", order: "po_date.desc", limit: "500" });
    const receiptQuery = new URLSearchParams({ select: "id,po_id,receipt_date,delivery_note,notes,created_by,goods_receipt_items(id,po_line_pr_item_id,received_quantity,note)", order: "receipt_date.desc", limit: "500" });
    const logQuery = new URLSearchParams({ select: "id,pr_id,po_id,receipt_id,event_type,note,metadata,created_at,created_by", order: "created_at.desc", limit: "500" });
    Promise.all([
      apiRequest<PrRow[]>(`/rest/v1/pr_requests?${prSelect("v3.4")}`, session).catch((e: unknown) => {
        if (e instanceof ApiError && /quotation_no|quotation_supplier/i.test(e.message)) {
          quotationMissing = true;
          return apiRequest<PrRow[]>(`/rest/v1/pr_requests?${prSelect("v3.3")}`, session).catch((nested: unknown) => {
            if (nested instanceof ApiError && /project_name|quoted_/i.test(nested.message)) {
              legacy = true;
              return apiRequest<PrRow[]>(`/rest/v1/pr_requests?${prSelect("legacy")}`, session);
            }
            throw nested;
          });
        }
        // Database without migration v3.3: load without the project/quotation columns so the app keeps working.
        if (e instanceof ApiError && /project_name|quoted_/i.test(e.message)) { legacy = true; return apiRequest<PrRow[]>(`/rest/v1/pr_requests?${prSelect("legacy")}`, session); }
        throw e;
      }),
      apiRequest<PoRow[]>(`/rest/v1/purchase_orders?${poQuery}`, session),
      apiRequest<ReceiptRow[]>(`/rest/v1/goods_receipts?${receiptQuery}`, session),
      apiRequest<LogRow[]>(`/rest/v1/pr_logbook?${logQuery}`, session),
      // Optional: needs migration v3.2. Falls back to short UIDs when unavailable.
      apiRequest<ActorRow[]>("/rest/v1/rpc/list_actor_names", session, { method: "POST", body: "{}" }).catch(() => [] as ActorRow[]),
    ]).then(([prData, poData, receiptData, logData, actorData]) => {
      if (alive) {
        setLegacySchema(legacy); setQuotationHeaderMissing(quotationMissing && !legacy); setPrs(prData ?? []); setPos(poData ?? []); setReceipts(receiptData ?? []); setLogs(logData ?? []);
        setActors(Object.fromEntries((actorData ?? []).map((actor) => [actor.id, actor.display_name])));
      }
    }).catch((e: unknown) => {
      if (alive) handleFailure(e, "โหลดข้อมูล workflow ไม่สำเร็จ");
    }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [session, refresh]);

  const allPrItems = useMemo(() => prs.flatMap((pr) => pr.pr_items ?? []), [prs]);
  const allPoLines = useMemo(() => pos.flatMap((po) => po.purchase_order_lines ?? []), [pos]);
  const allAllocations = useMemo(() => allPoLines.flatMap((line) => line.po_line_pr_items ?? []), [allPoLines]);
  const totalPoValue = useMemo(() => allPoLines.reduce((sum, line) => sum + Number(line.total_price || 0), 0), [allPoLines]);

  const actorName = (uid: string | null | undefined) => uid ? (actors[uid] ?? `UID ${uid.slice(0, 8)}…`) : "ระบบ";
  const logPoNumber = (log: LogRow): string => pos.find((po) => po.id === log.po_id)?.po_number ?? (typeof log.metadata?.po_number === "string" ? log.metadata.po_number : "");
  const projectOptions = Array.from(new Set(prs.map((pr) => (pr.project_name ?? "").trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b, "th"));
  const unitOptions = Array.from(new Set([...DEFAULT_UNITS, ...prs.flatMap((pr) => pr.pr_items ?? []).map((item) => item.quoted_unit ?? "").filter(Boolean)]));
  const draftAmounts = prItems.map(draftLineTotal);
  const prDraftTotal = draftAmounts.some((amount) => amount !== null)
    ? draftAmounts.reduce<number>((sum, amount) => sum + (amount ?? 0), 0)
    : null;
  const pastedRows = showPaste ? parsePastedItems(pasteText) : [];
  const quotedDefaults = (itemId: string, row: PoDraftLine): Partial<PoDraftLine> => {
    const item = allPrItems.find((entry) => entry.id === itemId);
    if (!item || row.unit_price !== "" || item.quoted_unit_price == null) return {};
    return { unit_price: String(item.quoted_unit_price), quantity: String(item.quoted_quantity ?? 1), unit: item.quoted_unit ?? row.unit };
  };
  const itemLabel = (id: string) => {
    const item = allPrItems.find((entry) => entry.id === id);
    const pr = prs.find((entry) => entry.id === item?.pr_id);
    return item ? `${pr?.pr_number ?? "PR"} · ${item.line_no}. ${item.description}` : "รายการ PR";
  };
  const allocationLabel = (allocationId: string) => {
    const allocation = allAllocations.find((entry) => entry.id === allocationId);
    return allocation ? itemLabel(allocation.pr_item_id) : "รายการ PO";
  };
  const receivedQuantity = (allocationId: string) => receipts
    .flatMap((receipt) => receipt.goods_receipt_items ?? [])
    .filter((line) => line.po_line_pr_item_id === allocationId)
    .reduce((sum, line) => sum + Number(line.received_quantity), 0);
  const deliveryRows: DeliveryMonitorRow[] = pos.map((po) => {
    const lines = (po.purchase_order_lines ?? []).map((line) => {
      const ordered = Number(line.quantity || 0);
      const received = (line.po_line_pr_items ?? []).reduce((sum, allocation) => sum + receivedQuantity(allocation.id), 0);
      return { line, ordered, received, remaining: Math.max(0, ordered - received) };
    }).filter((entry) => entry.ordered > 0);
    const complete = lines.length > 0 && lines.every((entry) => entry.remaining <= 0.0001);
    const daysUntilDue = po.expected_delivery_date ? daysUntilDate(po.expected_delivery_date) : null;
    const status: DeliveryStatus = complete ? "complete" : daysUntilDue === null ? "undated" : daysUntilDue < 0 ? "overdue" : daysUntilDue <= 7 ? "due7" : "later";
    return { po, lines, status, daysUntilDue };
  }).filter((row) => row.lines.length > 0);
  const deliveryCounts = {
    overdue: deliveryRows.filter((row) => row.status === "overdue").length,
    due7: deliveryRows.filter((row) => row.status === "due7").length,
    complete: deliveryRows.filter((row) => row.status === "complete").length,
  };
  const filteredDeliveryRows = deliveryRows
    .filter((row) => deliveryFilter === "all" || (deliveryFilter === "open" ? row.status !== "complete" : row.status === deliveryFilter))
    .filter((row) => reportTextMatches(deliverySearch, [row.po.po_number, row.po.supplier, row.po.expected_delivery_date, ...row.lines.flatMap(({ line }) => [line.description, ...(line.po_line_pr_items ?? []).map((allocation) => itemLabel(allocation.pr_item_id))])]))
    .sort((a, b) => {
      const dateA = a.po.expected_delivery_date; const dateB = b.po.expected_delivery_date;
      if (!dateA && dateB) return 1;
      if (dateA && !dateB) return -1;
      const dateOrder = (dateA ?? "").localeCompare(dateB ?? "") || a.po.po_number.localeCompare(b.po.po_number, "th");
      return deliverySort === "earliest" ? dateOrder : -dateOrder;
    });
  const allocationsForPr = (pr: PrRow) => {
    const itemIds = new Set((pr.pr_items ?? []).map((item) => item.id));
    return allAllocations.filter((allocation) => itemIds.has(allocation.pr_item_id));
  };
  const statusForPr = (pr: PrRow): Snapshot => {
    if (pr.closed_at && pr.pr_items?.length && pr.pr_items.every((item) => item.status === "CANCELLED")) {
      return { label: "ยกเลิก", className: "bg-slate-100 text-slate-600" };
    }
    if (!pr.sap_no) return { label: "รอ SAP No.", className: "bg-amber-50 text-amber-700" };
    const allocations = allocationsForPr(pr);
    if (!allocations.length) return { label: "พร้อมลง PO", className: "bg-violet-50 text-violet-700" };
    const allocatedItemIds = new Set(allocations.map((allocation) => allocation.pr_item_id));
    if ((pr.pr_items ?? []).some((item) => !allocatedItemIds.has(item.id))) {
      return { label: "PO บางรายการ", className: "bg-orange-50 text-orange-700" };
    }
    const ordered = allocations.reduce((sum, allocation) => sum + Number(allocation.allocated_quantity), 0);
    const received = allocations.reduce((sum, allocation) => sum + receivedQuantity(allocation.id), 0);
    if (received <= 0) return { label: "รอรับของ / Service", className: "bg-blue-50 text-blue-700" };
    if (received + 0.0001 < ordered) return { label: "รับบางส่วน", className: "bg-orange-50 text-orange-700" };
    return { label: "รับครบ / ตรวจรับ", className: "bg-emerald-50 text-emerald-700" };
  };
  const reportDateRangeValid = !reportDateFrom || !reportDateTo || reportDateFrom <= reportDateTo;
  const reportPrRows = reportDateRangeValid ? prs.filter((pr) => {
    const status = statusForPr(pr).label;
    return reportDateInRange(pr.opened_date, reportDateFrom, reportDateTo)
      && (reportPrStatus === "all" || status === reportPrStatus)
      && reportTextMatches(reportSearch, [pr.pr_number, pr.sap_no, pr.project_name, pr.quotation_no, pr.quotation_supplier, ...(pr.pr_items ?? []).map((item) => item.description)]);
  }) : [];
  const reportPoRows = reportDateRangeValid ? pos.filter((po) => reportDateInRange(po.po_date, reportDateFrom, reportDateTo)
    && reportTextMatches(reportSearch, [po.po_number, po.supplier, po.expected_delivery_date, ...(po.purchase_order_lines ?? []).flatMap((line) => [line.description, ...(line.po_line_pr_items ?? []).map((allocation) => itemLabel(allocation.pr_item_id))])])) : [];
  const reportReceiptRows = reportDateRangeValid ? receipts.filter((receipt) => {
    const po = pos.find((candidate) => candidate.id === receipt.po_id);
    return reportDateInRange(receipt.receipt_date, reportDateFrom, reportDateTo)
      && reportTextMatches(reportSearch, [receipt.delivery_note, receipt.notes, po?.po_number, po?.supplier, actorName(receipt.created_by), ...(receipt.goods_receipt_items ?? []).flatMap((item) => [item.note, itemLabel(allAllocations.find((allocation) => allocation.id === item.po_line_pr_item_id)?.pr_item_id ?? "")])]);
  }) : [];
  const reportLogRows = reportDateRangeValid ? logs.filter((log) => reportDateInRange(log.created_at, reportDateFrom, reportDateTo)
    && reportTextMatches(reportSearch, [eventLabel(log.event_type), log.note, prs.find((pr) => pr.id === log.pr_id)?.pr_number, logPoNumber(log), actorName(log.created_by)])) : [];
  const isCancelled = (pr: PrRow) => Boolean(pr.closed_at && pr.pr_items?.length && pr.pr_items.every((item) => item.status === "CANCELLED"));
  const activePrs = prs.filter((pr) => !isCancelled(pr));
  const matchesSelectedPr = (pr: PrRow) => !selectedPrSearchId || pr.id === selectedPrSearchId;
  const cancelledPrs = showCancelled ? prs.filter(isCancelled).filter(matchesSelectedPr) : [];
  const cancelledCount = prs.filter(isCancelled).length;
  const awaitingSapPrs = activePrs.filter(matchesSelectedPr).filter((pr) => !pr.sap_no);
  const readyForPoPrs = activePrs.filter(matchesSelectedPr).filter((pr) => Boolean(pr.sap_no) && allocationsForPr(pr).length === 0);
  const inProgressPrs = activePrs.filter(matchesSelectedPr).filter((pr) => Boolean(pr.sap_no) && allocationsForPr(pr).length > 0 && !statusForPr(pr).label.startsWith("รับครบ"));
  const receivedCompletePrs = activePrs.filter(matchesSelectedPr).filter((pr) => statusForPr(pr).label.startsWith("รับครบ"));
  const openReceipts = activePrs.filter((pr) => allocationsForPr(pr).length > 0 && !statusForPr(pr).label.startsWith("รับครบ")).length;
  const allocatedItemIds = new Set(allAllocations.map((allocation) => allocation.pr_item_id));
  const selectablePrItems = allPrItems.filter((item) => {
    const parent = prs.find((pr) => pr.id === item.pr_id);
    return Boolean(parent?.sap_no && !isCancelled(parent) && !allocatedItemIds.has(item.id));
  });
  const prSearchOptions: SearchOption[] = prs.map((pr) => ({
    value: pr.id,
    label: pr.pr_number,
    detail: `${pr.project_name ? `${pr.project_name} · ` : ""}SAP No. ${pr.sap_no || "ยังไม่ระบุ"} · ${statusForPr(pr).label} · ${pr.opened_date}`,
    searchText: [pr.project_name ?? "", pr.quotation_no ?? "", pr.quotation_supplier ?? "", ...(pr.pr_items ?? []).map((item) => item.description)].join(" "),
  }));
  const poItemOptions: SearchOption[] = selectablePrItems.map((item) => {
    const parent = prs.find((pr) => pr.id === item.pr_id);
    return { value: item.id, label: itemLabel(item.id), detail: quoteText(item) || undefined, meta: [`SAP No. ${parent?.sap_no ?? "—"}`, parent?.project_name ? `โครงการ ${parent.project_name}` : ""].filter(Boolean).join(" · "), searchText: `${item.description} ${parent?.pr_number ?? ""} ${parent?.sap_no ?? ""} ${parent?.project_name ?? ""}` };
  });
  const receiptPoOptions: SearchOption[] = pos.map((po) => ({ value: po.id, label: po.po_number, detail: `${po.supplier} · ${po.po_date}`, searchText: po.supplier }));

  function handleSaveConfig(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError("");
    const url = supabaseUrl.trim().replace(/\/+$/, "");
    const key = publishableKey.trim();
    try { const parsed = new URL(url); if (!["https:", "http:"].includes(parsed.protocol)) throw new Error(); }
    catch { setError("กรุณากรอก Supabase Project URL ให้ถูกต้อง"); return; }
    if (!key) { setError("กรุณากรอก publishable/anon public key"); return; }
    const nextConfig = { url, publishableKey: key };
    localStorage.setItem(CONFIG_KEY, JSON.stringify(nextConfig)); localStorage.removeItem(SESSION_KEY);
    setSession(null); setConfig(nextConfig); setShowSettings(false); setMessage("บันทึกการตั้งค่าแล้ว กรุณาเข้าสู่ระบบ");
  }
  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!config) return;
    setError(""); setMessage(""); setSaving(true);
    try {
      const data = await authFetch<AuthPayload>(config.url, config.publishableKey, "/auth/v1/token?grant_type=password", { method: "POST", body: JSON.stringify({ email: loginEmail.trim(), password }) });
      setSession(storeSession(data)); setEmail(data.user?.email ?? loginEmail.trim()); setPassword(""); setMessage("เข้าสู่ระบบแล้ว");
    } catch (e) { setError(e instanceof Error ? e.message : "เข้าสู่ระบบไม่สำเร็จ"); }
    finally { setSaving(false); }
  }
  async function handleLogout() {
    if (session && config) {
      try { await authFetch(config.url, config.publishableKey, "/auth/v1/logout", { method: "POST" }, session.accessToken); }
      catch { /* Clear the local session even if remote logout is unavailable. */ }
    }
    localStorage.removeItem(SESSION_KEY); setSession(null); setEmail("");
  }
  function handleFailure(e: unknown, fallback: string) {
    setError(friendlyError(e, fallback));
    if (e instanceof SessionExpiredError) { localStorage.removeItem(SESSION_KEY); setSession(null); setEmail(""); setConfirmAction(null); }
  }
  async function runSave(action: () => Promise<void>, success: string, celebrate = false) {
    setSaving(true); setError(""); setMessage("");
    try {
      await action(); setMessage(success); setRefresh((value) => value + 1);
      if (celebrate) { setShowConfetti(true); window.setTimeout(() => setShowConfetti(false), 1900); }
    } catch (e) { handleFailure(e, "บันทึกไม่สำเร็จ"); }
    finally { setSaving(false); }
  }
  function updatePrItem(index: number, patch: Partial<PrDraftItem>) {
    setPrItems((current) => current.map((row, rowIndex) => rowIndex === index ? { ...row, ...patch } : row));
    setPrFieldError(null); setError(""); setMessage("");
  }
  function importPasted() {
    const rows = parsePastedItems(pasteText);
    if (!rows.length) return;
    setPrItems((current) => [...current.filter((row) => row.description.trim()), ...rows]);
    setPasteText(""); setShowPaste(false); setPrFieldError(null); setError(""); setMessage("");
  }
  function advancePrRegistrationStep() {
    setError(""); setMessage(""); setPrFieldError(null);
    if (prRegistrationStep === 1) {
      if (!prProject.trim()) { setPrFieldError("project"); setError("กรุณากรอกชื่อโครงการก่อนดำเนินการต่อ"); return; }
      if (!prNumber.trim()) { setPrFieldError("prNumber"); setError("กรุณากรอกหมายเลข PR ก่อนดำเนินการต่อ"); return; }
      if (!prDate) { setPrFieldError("prDate"); setError("กรุณาเลือกวันที่เปิด PR ก่อนดำเนินการต่อ"); return; }
      setPrRegistrationStep(2); return;
    }
    if (prRegistrationStep === 2) setPrRegistrationStep(3);
  }
  function previousPrRegistrationStep() {
    setError(""); setMessage(""); setPrFieldError(null);
    setPrRegistrationStep((current) => current === 3 ? 2 : 1);
  }
  function createPr(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(""); setMessage("");
    setPrFieldError(null);
    if (!session) { setError("ไม่พบเซสชันผู้ใช้ กรุณาเข้าสู่ระบบใหม่แล้วลองอีกครั้ง"); return; }
    if (legacySchema) { setError("ฐานข้อมูลยังไม่ได้รัน migration v3.3 จึงยังบันทึกชื่อโครงการและราคาใบเสนอราคาไม่ได้ กรุณารัน supabase/migrations/20261203_v3_3_pr_project_quotation.sql ก่อน"); return; }
    if (quotationHeaderMissing) { setError("ฐานข้อมูลยังไม่ได้รัน migration v3.4 จึงยังบันทึกเลขที่และผู้ขายใบเสนอราคาไม่ได้ กรุณารัน supabase/migrations/20261204_v3_4_pr_quotation_header.sql ก่อน"); return; }
    if (!prProject.trim()) { setPrFieldError("project"); setError("กรุณากรอกชื่อโครงการ (Project)"); return; }
    if (!prNumber.trim()) { setPrFieldError("prNumber"); setError("กรุณากรอกหมายเลข PR"); return; }
    if (!prDate) { setPrFieldError("prDate"); setError("กรุณาเลือกวันที่เปิด PR"); return; }
    if (!prItems.length || prItems.some((item) => !item.description.trim())) {
      setPrFieldError("items");
      setError("กรุณากรอกรายละเอียดทุกรายการ หรือกดลบบรรทัดที่ไม่ใช้"); return;
    }
    if (prItems.some((item) => !(Number(item.quantity) > 0) || !item.unit.trim() || (item.unit_price.trim() !== "" && !(Number(item.unit_price) >= 0)))) {
      setPrFieldError("quote");
      setError("ตรวจจำนวน (ต้องมากกว่า 0), หน่วยนับ และราคาต่อหน่วย (ต้องไม่ติดลบ) ของทุกรายการ"); return;
    }
    const items = prItems.map((item) => ({ description: item.description.trim(), work_type: item.work_type, quantity: Number(item.quantity), unit: item.unit.trim(), unit_price: item.unit_price.trim() === "" ? null : Number(item.unit_price) }));
    void runSave(async () => {
      await apiRequest("/rest/v1/rpc/create_pr_with_quote_header", session!, { method: "POST", body: JSON.stringify({ p_pr_number: prNumber.trim(), p_project_name: prProject.trim(), p_opened_date: prDate, p_quotation_no: prQuotationNo.trim() || null, p_quotation_supplier: prQuotationSupplier.trim() || null, p_items: items }) });
      // The project name is kept on purpose: PRs are usually registered in batches for the same project.
      setPrNumber(""); setPrQuotationNo(""); setPrQuotationSupplier(""); setPrDate(today()); setPrItems([blankPrItem()]); setPasteText(""); setShowPaste(false);
      setPrRegistrationStep(1);
    }, "ลงทะเบียน PR ที่อนุมัติแล้วเรียบร้อย", true);
  }
  function saveSapNo(pr: PrRow) {
    const value = (sapNoDraft[pr.id] ?? pr.sap_no ?? "").trim();
    if (!value) { setError("กรุณากรอก SAP No. ก่อนบันทึก"); return; }
    void runSave(async () => {
      const updated = await apiRequest<{ id: string }[]>(`/rest/v1/pr_requests?id=eq.${encodeURIComponent(pr.id)}&closed_at=is.null&select=id`, session!, { method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify({ sap_no: value }) });
      if (!updated?.length) throw new Error("บันทึก SAP No. ไม่สำเร็จ: ไม่พบ PR นี้ หรือบัญชีนี้ไม่มีสิทธิ์แก้ไข");
      setSapNoDraft((draft) => ({ ...draft, [pr.id]: value }));
    }, `บันทึก SAP No. ของ ${pr.pr_number} แล้ว`);
  }
  function cancelPr(pr: PrRow) {
    setError("");
    setConfirmAction({
      title: `ยกเลิก PR ${pr.pr_number}?`,
      body: "PR จะถูกซ่อนจากรายการทำงาน แต่ข้อมูลและ Logbook จะยังเก็บไว้ การยกเลิกแล้วเปิดกลับไม่ได้ และยกเลิกไม่ได้หากมี PO แล้ว",
      confirmLabel: "ยืนยันยกเลิก PR",
      success: `ยกเลิก PR ${pr.pr_number} แล้ว โดยเก็บประวัติไว้`,
      failure: "ยกเลิก PR ไม่สำเร็จ",
      run: async () => { await apiRequest("/rest/v1/rpc/cancel_pr", session!, { method: "POST", body: JSON.stringify({ p_pr_id: pr.id, p_reason: "ยกเลิกโดยผู้ใช้ผ่าน PR Desk" }) }); },
    });
  }
  function voidPo(po: PoRow) {
    setError("");
    setConfirmAction({
      title: `ลบ PO ${po.po_number}?`,
      body: "ใช้เมื่อบันทึก PO ผิด ระบบจะลบ PO และรายการที่ผูกไว้ ทำให้ PR กลับไปอยู่ในสถานะ “พร้อมลง PO” เพื่อบันทึกใหม่ ประวัติการลบและรายละเอียดเดิมจะเก็บไว้ใน Logbook ลบไม่ได้ถ้ามีการรับของแล้ว",
      confirmLabel: "ยืนยันลบ PO",
      success: `ลบ PO ${po.po_number} แล้ว โดยเก็บประวัติไว้ใน Logbook`,
      failure: "ลบ PO ไม่สำเร็จ",
      run: async () => { await apiRequest("/rest/v1/rpc/void_purchase_order", session!, { method: "POST", body: JSON.stringify({ p_po_id: po.id, p_reason: "ลบ PO ที่บันทึกผิดผ่าน PR Desk" }) }); },
    });
  }
  function voidReceipt(receipt: ReceiptRow) {
    const poNumber = pos.find((po) => po.id === receipt.po_id)?.po_number ?? "PO";
    setError("");
    setConfirmAction({
      title: `ลบรายการรับของ ${poNumber} (${receipt.receipt_date})?`,
      body: "ใช้เมื่อบันทึกรับของผิด จำนวนที่รับในรายการนี้จะถูกหักออกและกลับเป็นยอดคงเหลือ ประวัติการลบจะเก็บไว้ใน Logbook",
      confirmLabel: "ยืนยันลบรายการรับของ",
      success: `ลบรายการรับของ ${poNumber} แล้ว โดยเก็บประวัติไว้ใน Logbook`,
      failure: "ลบรายการรับของไม่สำเร็จ",
      run: async () => { await apiRequest("/rest/v1/rpc/void_goods_receipt", session!, { method: "POST", body: JSON.stringify({ p_receipt_id: receipt.id, p_reason: "ลบรายการรับของที่บันทึกผิดผ่าน PR Desk" }) }); },
    });
  }
  async function runConfirmed() {
    if (!confirmAction) return;
    const action = confirmAction;
    setSaving(true); setError(""); setMessage("");
    try {
      await action.run();
      setMessage(action.success);
      setConfirmAction(null);
      setRefresh((value) => value + 1);
    } catch (e) {
      handleFailure(e, action.failure);
    } finally {
      setSaving(false);
    }
  }
  function startPoFor(pr: PrRow) {
    const lines = (pr.pr_items ?? []).filter((item) => item.status !== "CANCELLED" && !allocatedItemIds.has(item.id)).map((item) => ({ pr_item_id: item.id, unit_price: item.quoted_unit_price == null ? "" : String(item.quoted_unit_price), quantity: String(item.quoted_quantity ?? 1), unit: item.quoted_unit ?? "JOB" }));
    setPoLines(lines.length ? lines : [{ pr_item_id: "", unit_price: "", quantity: "1", unit: "JOB" }]);
    setTab("po"); setError(""); setMessage("");
  }
  function createPo(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const items = poLines.filter((line) => line.pr_item_id).map((line) => ({ pr_item_id: line.pr_item_id, unit_price: Number(line.unit_price), quantity: Number(line.quantity), unit: line.unit.trim() }));
    if (!poNumber.trim() || !supplier.trim() || !items.length) { setError("กรุณากรอก PO No., ผู้ขาย และเลือก PR item อย่างน้อยหนึ่งรายการ"); return; }
    if (new Set(items.map((item) => item.pr_item_id)).size !== items.length) { setError("เลือกรายการ PR ซ้ำกันหลายบรรทัด กรุณาลบบรรทัดที่ซ้ำ"); return; }
    if (items.some((item) => !Number.isFinite(item.unit_price) || item.unit_price < 0 || !Number.isFinite(item.quantity) || item.quantity <= 0 || !item.unit)) {
      setError("ตรวจ Unit Price, Quantity และ Unit อีกครั้ง"); return;
    }
    void runSave(async () => {
      await apiRequest("/rest/v1/rpc/create_purchase_order_with_items", session!, { method: "POST", body: JSON.stringify({ p_po_number: poNumber.trim(), p_po_date: poDate, p_supplier: supplier.trim(), p_expected_delivery_date: expectedDate || null, p_items: items }) });
      setPoNumber(""); setPoDate(today()); setSupplier(""); setExpectedDate(""); setPoLines([{ pr_item_id: "", unit_price: "", quantity: "1", unit: "JOB" }]);
    }, "บันทึก PO และรายการแล้ว");
  }
  function chooseReceiptPo(id: string) {
    setReceiptPoId(id);
    const selected = pos.find((po) => po.id === id);
    setReceiptLines((selected?.purchase_order_lines ?? []).flatMap((line) => (line.po_line_pr_items ?? []).map((allocation) => ({ allocation_id: allocation.id, quantity_received: "", note: "" }))));
  }
  function createReceipt(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const items = receiptLines.filter((line) => line.quantity_received.trim() !== "").map((line) => ({ allocation_id: line.allocation_id, received_quantity: Number(line.quantity_received), note: line.note.trim() || null }));
    if (!receiptPoId || !items.length) { setError("เลือก PO และใส่จำนวนรับอย่างน้อยหนึ่งบรรทัด"); return; }
    if (items.some((item) => !Number.isFinite(item.received_quantity) || item.received_quantity <= 0 || item.received_quantity > Math.max(0, Number(allAllocations.find((a) => a.id === item.allocation_id)?.allocated_quantity ?? 0) - receivedQuantity(item.allocation_id) + 0.0001))) {
      setError("จำนวนรับต้องมากกว่า 0 และไม่เกินยอดคงเหลือของ PO"); return;
    }
    void runSave(async () => {
      await apiRequest("/rest/v1/rpc/record_goods_receipt", session!, { method: "POST", body: JSON.stringify({ p_po_id: receiptPoId, p_receipt_date: receiptDate, p_delivery_note: deliveryNote.trim() || null, p_notes: receiptNotes.trim() || null, p_items: items }) });
      setReceiptDate(today()); setDeliveryNote(""); setReceiptNotes(""); setReceiptLines([]); setReceiptPoId("");
    }, "บันทึก Goods Receipt แล้ว");
  }
  function exportPrReport() {
    const statusOrder = ["รอ SAP No.", "พร้อมลง PO", "PO บางรายการ", "รอรับของ / Service", "รับบางส่วน", "รับครบ / ตรวจรับ", "ยกเลิก"];
    const statusStyle: Record<string, number> = { "รอ SAP No.": XS.amber, "พร้อมลง PO": XS.violet, "PO บางรายการ": XS.orange, "รอรับของ / Service": XS.blue, "รับบางส่วน": XS.orange, "รับครบ / ตรวจรับ": XS.emerald, "ยกเลิก": XS.slate };
    const poByLineId = new Map<string, PoRow>();
    pos.forEach((po) => (po.purchase_order_lines ?? []).forEach((line) => poByLineId.set(line.id, po)));

    // Sheet 2 — one row per PR matching the active filters.
    const statusRows = reportPrRows.map((pr) => {
      const status = statusForPr(pr).label;
      const allocations = allocationsForPr(pr);
      const linkedPos: PoRow[] = [];
      allocations.forEach((allocation) => { const po = poByLineId.get(allocation.po_line_id); if (po && !linkedPos.includes(po)) linkedPos.push(po); });
      const items = [...(pr.pr_items ?? [])].sort((x, y) => x.line_no - y.line_no);
      const estimate = quotedTotal(pr);
      return {
        status, estimate,
        cells: [
          { v: pr.pr_number, s: XS.text }, { v: pr.opened_date, s: XS.text }, { v: pr.project_name || "(ไม่ระบุโครงการ)", s: XS.text }, { v: pr.sap_no ?? "", s: XS.text },
          { v: items.length, s: XS.int },
          { v: items.map((item) => `${item.line_no}. ${item.description} (${workTypeLabel(item.work_type)})${quoteText(item) ? ` — ${quoteText(item)}` : ""}`).join("\n"), s: XS.text },
          { v: linkedPos.map((po) => po.po_number).join(", "), s: XS.text }, { v: linkedPos.map((po) => po.supplier).join(", "), s: XS.text },
          { v: allocations.length ? allocations.reduce((sum, a) => sum + Number(a.allocated_quantity), 0) : null, s: XS.qty },
          { v: allocations.length ? allocations.reduce((sum, a) => sum + receivedQuantity(a.id), 0) : null, s: XS.qty },
          { v: estimate, s: XS.money },
          { v: status, s: statusStyle[status] ?? XS.text },
          { v: pr.quotation_no ?? "", s: XS.text }, { v: pr.quotation_supplier ?? "", s: XS.text },
        ],
      };
    });
    const statusSheet: XlsxSheet = {
      name: "Status",
      freezeHeader: true, autoFilter: true,
      colWidths: [18, 13, 28, 18, 10, 58, 20, 26, 12, 12, 18, 22, 22, 28],
      rows: [
        ["PR No.", "วันที่ PR", "โครงการ", "SAP PR No.", "จำนวนรายการ", "รายการงาน", "PO No.", "ผู้ขาย PO", "จำนวนสั่ง", "จำนวนรับแล้ว", "ประมาณการตามใบเสนอราคา (บาท)", "สถานะ", "Quotation No.", "Quotation Supplier"].map((v) => ({ v, s: XS.header })),
        ...statusRows.map((row) => row.cells),
      ],
    };

    // Sheet 1 — dashboard; counts are live formulas on the Status sheet (cached values included).
    const count = (label: string) => statusRows.filter((row) => row.status === label).length;
    const counts = statusOrder.map(count);
    const total = counts.reduce((sum, n) => sum + n, 0);
    const estimateTotal = Math.round(statusRows.filter((row) => row.status !== "ยกเลิก").reduce((sum, row) => sum + (row.estimate ?? 0), 0) * 100) / 100;
    const first = 13; const last = first + statusOrder.length - 1; const totalRow = last + 1;
    const dashboardSheet: XlsxSheet = {
      name: "Dashboard",
      showGridLines: false,
      colWidths: [44, 18, 14],
      merges: ["A1:C1"],
      rows: [
        [{ v: "รายงาน PR และสถานะงาน", s: XS.title }],
        [{ v: `สร้างเมื่อ ${new Date().toLocaleString("th-TH")} · ข้อมูลจาก PR Desk`, s: XS.subtitle }],
        [],
        [{ v: "ตัวชี้วัด", s: XS.header }, { v: "ค่า", s: XS.header }],
        [{ v: "PR ที่กำลังติดตาม (ไม่รวมที่ยกเลิก)", s: XS.label }, { f: `SUM(B${first}:B${last - 1})`, v: total - counts[counts.length - 1], s: XS.int }],
        [{ v: "PR ที่มี PO และรอรับของ", s: XS.label }, { f: `B${first + 2}+B${first + 3}+B${first + 4}`, v: counts[2] + counts[3] + counts[4], s: XS.int }],
        [{ v: "PR ที่ยกเลิก", s: XS.label }, { f: `B${last}`, v: counts[counts.length - 1], s: XS.int }],
        [{ v: "PO ทั้งหมด (ใบ)", s: XS.label }, { v: pos.length, s: XS.int }],
        [{ v: "มูลค่า PO ทั้งหมด (บาท)", s: XS.label }, { v: totalPoValue, s: XS.money }],
        [{ v: "ประมาณการตามใบเสนอราคา (บาท, ไม่รวม PR ที่ยกเลิก)", s: XS.label }, { f: 'SUMIF(Status!$L:$L,"<>ยกเลิก",Status!$K:$K)', v: estimateTotal, s: XS.money }],
        [],
        [{ v: "สถานะ", s: XS.header }, { v: "จำนวน PR", s: XS.header }, { v: "สัดส่วน", s: XS.header }],
        ...statusOrder.map((label, index) => [
          { v: label, s: statusStyle[label] ?? XS.text },
          { f: `COUNTIF(Status!$L:$L,A${first + index})`, v: counts[index], s: XS.int },
          { f: `IF($B$${totalRow}=0,0,B${first + index}/$B$${totalRow})`, v: total ? counts[index] / total : 0, s: XS.percent },
        ]),
        [{ v: "รวมทุกสถานะ", s: XS.totalText }, { f: `SUM(B${first}:B${last})`, v: total, s: XS.totalInt }, { f: `SUM(C${first}:C${last})`, v: total ? 1 : 0, s: XS.totalPercent }],
      ],
    };
    downloadXlsx(`PR_status_report_${today()}.xlsx`, [dashboardSheet, statusSheet]);
  }
  function exportPoReport() {
    const rows = pos.flatMap((po) => (po.purchase_order_lines ?? []).map((line) => {
      const linkedItems = (line.po_line_pr_items ?? []).map((allocation) => itemLabel(allocation.pr_item_id)).join(" | ");
      return [po.po_number, po.po_date, po.supplier, po.expected_delivery_date ?? "", line.line_no, linkedItems, line.description, line.unit_price, line.quantity, line.unit, line.total_price];
    }));
    downloadCsv("PO_report", ["PO No.", "PO Date", "Supplier", "Expected Delivery", "Line", "PR item(s)", "Description", "Unit Price", "Quantity", "Unit", "Total Price"], rows);
  }
  function exportReceiptReport() {
    const rows = receipts.flatMap((receipt) => (receipt.goods_receipt_items ?? []).map((item) => [pos.find((po) => po.id === receipt.po_id)?.po_number ?? "", receipt.receipt_date, receipt.delivery_note ?? "", itemLabel(allAllocations.find((a) => a.id === item.po_line_pr_item_id)?.pr_item_id ?? ""), item.received_quantity, item.note ?? "", actorName(receipt.created_by), receipt.created_by]));
    downloadCsv("Goods_Receipt_report", ["PO No.", "Receipt Date", "Delivery Note", "PR item", "Received Quantity", "Note", "Recorded By", "Recorded By UID"], rows);
  }
  function exportLogbookReport() {
    const rows = logs.map((log) => [new Date(log.created_at).toLocaleString("th-TH"), eventLabel(log.event_type), log.note, prs.find((pr) => pr.id === log.pr_id)?.pr_number ?? "", logPoNumber(log), log.receipt_id ?? "", actorName(log.created_by), log.created_by ?? ""]);
    downloadCsv("PR_Logbook", ["Date/Time", "Event", "Note", "PR No.", "PO No.", "Receipt ID", "Recorded By", "Recorded By UID"], rows);
  }

  if (restoring) return <main className="min-h-screen bg-slate-50 p-8 text-center text-slate-600">กำลังตรวจสอบการเข้าสู่ระบบ…</main>;
  if (!session && (showSettings || !config)) return <main className="min-h-screen bg-slate-50 px-4 py-10"><section className="anim-fade mx-auto max-w-xl rounded-3xl border border-slate-200 bg-white p-6 shadow-xl sm:p-8"><p className="text-xs font-bold uppercase tracking-widest text-indigo-600">PR Desk · v5.15 Workflow</p><h1 className="mt-2 text-2xl font-bold">ตั้งค่าการเชื่อมต่อ Supabase</h1><p className="mt-2 text-sm text-slate-600">ใช้ Project URL และ public key จาก Settings → API ห้ามใช้ service_role หรือ secret key</p>{error && <p className="mt-4 rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}<form className="mt-5 space-y-4" onSubmit={handleSaveConfig}><label className="block text-sm font-semibold">Supabase Project URL<input className={fieldClass} type="url" required value={supabaseUrl} onChange={(event) => setSupabaseUrl(event.target.value)} placeholder="https://project.supabase.co" /></label><label className="block text-sm font-semibold">Publishable / anon public key<input className={fieldClass} required value={publishableKey} onChange={(event) => setPublishableKey(event.target.value)} /></label><button className="w-full rounded-xl bg-indigo-600 px-4 py-3 font-bold text-white" type="submit">บันทึกการตั้งค่า</button></form></section></main>;
  if (!session) return <main className="min-h-screen bg-slate-50 px-4 py-10"><section className="anim-fade mx-auto max-w-lg rounded-3xl border border-slate-200 bg-white p-6 shadow-xl sm:p-9"><p className="text-xs font-bold uppercase tracking-widest text-indigo-600">PR Desk · v5.15 Workflow</p><h1 className="mt-2 text-2xl font-bold">เข้าสู่ระบบ</h1>{error && <p className="mt-4 rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}<form className="mt-6 space-y-4" onSubmit={handleLogin}><label className="block text-sm font-semibold">อีเมล<input className={fieldClass} type="email" required value={loginEmail} onChange={(event) => setLoginEmail(event.target.value)} /></label><label className="block text-sm font-semibold">รหัสผ่าน<input className={fieldClass} type="password" required value={password} onChange={(event) => setPassword(event.target.value)} /></label><button className="w-full rounded-xl bg-indigo-600 px-4 py-3 font-bold text-white" disabled={saving}>{saving ? "กำลังเข้าสู่ระบบ…" : "เข้าสู่ระบบ"}</button></form><button className="mt-3 text-sm text-indigo-700 underline" onClick={() => setShowSettings(true)}>แก้การตั้งค่า Supabase</button></section></main>;

  return <main className="min-h-screen bg-slate-50 text-slate-900">
    {confirmAction && <div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/60 p-4" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
      <section className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
        <p className="text-xs font-bold uppercase tracking-widest text-rose-700">ยืนยันการทำรายการ</p>
        <h2 id="confirm-title" className="mt-2 text-xl font-bold">{confirmAction.title}</h2>
        <p className="mt-3 text-sm leading-6 text-slate-600">{confirmAction.body}</p>
        {error && <p role="alert" className="mt-4 rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" disabled={saving} className="rounded-xl border px-4 py-2.5 text-sm font-semibold" onClick={() => { setConfirmAction(null); setError(""); }}>กลับ</button>
          <button type="button" disabled={saving} className="rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50" onClick={() => void runConfirmed()}>{saving ? "กำลังดำเนินการ…" : confirmAction.confirmLabel}</button>
        </div>
      </section>
    </div>}
    {showConfetti && <div className="confetti-layer" aria-hidden="true">{Array.from({ length: 32 }, (_, index) => <i key={index} className="confetti-piece" style={{ left: `${(index * 37) % 100}%`, backgroundColor: ["#4f46e5", "#06b6d4", "#f59e0b", "#10b981"][index % 4], animationDelay: `${(index % 8) * 35}ms` }} />)}</div>}
    <header className="relative overflow-hidden bg-gradient-to-r from-slate-950 via-indigo-950 to-indigo-800 text-white shadow-lg"><div className="parallax-glow" /><div className="relative z-10 mx-auto flex max-w-7xl flex-col gap-4 px-4 py-5 sm:flex-row sm:items-center sm:justify-between sm:px-6"><div><p className="text-xs font-bold uppercase tracking-[.2em] text-indigo-200">Approved PR → Procurement → Receiving</p><h1 className="mt-1 text-2xl font-bold">PR Desk · Workflow v5.15</h1><p className="mt-1 text-sm text-slate-300">PR ที่อนุมัติแล้ว → SAP → PO → Goods Receipt → Logbook</p></div><div className="flex items-center gap-3"><span className="text-xs text-indigo-100">{email}</span><button className="rounded-xl border border-white/20 px-3 py-2 text-sm" onClick={handleLogout}>ออกจากระบบ</button></div></div></header>
    <div className="anim-fade mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
      {error && tab !== "pr" && <div role="alert" className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</div>}{message && tab !== "pr" && <div role="status" className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{message}</div>}
      <nav className="mb-6 flex gap-2 overflow-x-auto rounded-2xl border border-slate-200 bg-white p-2 shadow-sm">{tabs.map((entry) => <button key={entry.id} onClick={() => { setTab(entry.id); setError(""); setMessage(""); }} className={`whitespace-nowrap rounded-xl px-4 py-2.5 text-sm font-semibold ${tab === entry.id ? "bg-indigo-600 text-white" : "text-slate-600 hover:bg-slate-100"}`}>{entry.label}</button>)}</nav>
      {loading && <div className="mb-4 space-y-2" aria-label="กำลังโหลด"><div className="skeleton-shimmer h-4 w-48 rounded" /><div className="skeleton-shimmer h-20 rounded-xl" /></div>}

      {tab === "dashboard" && <section className="space-y-5"><div><p className="text-xs font-bold uppercase tracking-widest text-indigo-600">ภาพรวม</p><h2 className="mt-1 text-2xl font-bold">สถานะงานจัดซื้อ</h2></div><div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"><article className="spring-card rounded-2xl border bg-white p-5 shadow-sm"><p className="text-sm text-slate-500">PR ที่กำลังติดตาม</p><p className="mt-2 text-3xl font-bold">{activePrs.length}</p></article><article className="spring-card rounded-2xl border bg-white p-5 shadow-sm"><p className="text-sm text-slate-500">PO ทั้งหมด</p><p className="mt-2 text-3xl font-bold">{pos.length}</p></article><article className="spring-card rounded-2xl border bg-white p-5 shadow-sm"><p className="text-sm text-slate-500">PR ที่มี PO และรอรับของ</p><p className="mt-2 text-3xl font-bold text-amber-700">{openReceipts}</p></article><article className="spring-card rounded-2xl border bg-white p-5 shadow-sm"><p className="text-sm text-slate-500">มูลค่า PO ทั้งหมด</p><p className="mt-2 text-2xl font-bold">{money(totalPoValue)} บาท</p></article></div><section className="flex flex-col gap-4 rounded-2xl border border-rose-100 bg-gradient-to-r from-rose-50 via-white to-amber-50 p-5 sm:flex-row sm:items-center sm:justify-between"><div><p className="text-xs font-bold uppercase tracking-widest text-rose-700">PO DELIVERY WATCH</p><h3 className="mt-1 text-lg font-black text-slate-900">ติดตามกำหนดส่งและงานค้าง</h3><p className="mt-1 text-sm text-slate-600"><span className="font-bold text-rose-700">{deliveryCounts.overdue} PO เกินกำหนด</span><span className="mx-2 text-slate-300">·</span><span className="font-bold text-amber-700">{deliveryCounts.due7} PO ครบกำหนดใน 7 วัน</span><span className="mx-2 text-slate-300">·</span><span className="font-bold text-emerald-700">{deliveryCounts.complete} PO รับครบแล้ว</span></p></div><button type="button" onClick={() => { setDeliveryFilter("open"); setTab("delivery"); }} className="shrink-0 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-indigo-700">ดูรายการกำหนดส่ง</button></section><section className="overflow-hidden rounded-2xl border bg-white shadow-sm"><div className="border-b p-5"><h3 className="font-bold">PR ล่าสุดและสถานะปัจจุบัน</h3></div><div className="anim-stagger divide-y">{activePrs.length === 0 ? <p className="p-8 text-center text-sm text-slate-500">ยังไม่มี PR ที่กำลังติดตาม</p> : activePrs.slice(0, 30).map((pr) => { const status = statusForPr(pr); return <article className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between" key={pr.id}><div><p className="font-bold">{pr.pr_number}</p>{projectLine(pr)}<p className="text-xs text-slate-500">SAP No.: {pr.sap_no || "ยังไม่ระบุ"} · {pr.pr_items?.length ?? 0} รายการ</p></div><span className={`w-fit rounded-full px-3 py-1 text-xs font-bold ${status.className}`}>{status.label}</span></article>; })}</div></section></section>}

      {tab === "delivery" && <section className="space-y-5">
        <header className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-slate-950 via-indigo-950 to-indigo-800 p-6 text-white shadow-xl sm:p-8">
          <div className="relative z-10 max-w-3xl"><p className="text-xs font-bold uppercase tracking-[0.22em] text-cyan-200">PURCHASING · DELIVERY WATCH</p><h2 className="mt-2 text-2xl font-black tracking-tight sm:text-3xl">ติดตามกำหนดส่ง PO</h2><p className="mt-2 max-w-2xl text-sm leading-6 text-indigo-100">มองเห็น PO ที่เกินกำหนด ใกล้ครบกำหนด และยอดคงเหลือรับของ โดยแสดงจำนวนแยกตามบรรทัดและหน่วยตามเอกสารจริง</p></div>
          <div className="relative z-10 mt-6 grid gap-3 sm:grid-cols-3 sm:max-w-3xl"><article className="rounded-2xl border border-rose-200/20 bg-rose-500/15 p-4 backdrop-blur"><p className="text-xs font-semibold text-rose-100">เกินกำหนด · ยังรับไม่ครบ</p><p className="mt-1 text-3xl font-black">{deliveryCounts.overdue}</p><p className="mt-1 text-[11px] text-rose-100/80">PO ที่เลยวันกำหนดส่ง</p></article><article className="rounded-2xl border border-amber-200/20 bg-amber-400/15 p-4 backdrop-blur"><p className="text-xs font-semibold text-amber-100">ครบกำหนดภายใน 7 วัน</p><p className="mt-1 text-3xl font-black">{deliveryCounts.due7}</p><p className="mt-1 text-[11px] text-amber-100/80">รวม PO ที่ครบกำหนดวันนี้</p></article><article className="rounded-2xl border border-emerald-200/20 bg-emerald-400/15 p-4 backdrop-blur"><p className="text-xs font-semibold text-emerald-100">รับครบแล้ว</p><p className="mt-1 text-3xl font-black">{deliveryCounts.complete}</p><p className="mt-1 text-[11px] text-emerald-100/80">ไม่นับเป็นงานค้าง</p></article></div>
          <div className="pointer-events-none absolute -right-10 -top-24 h-72 w-72 rounded-full border-[36px] border-white/5" />
        </header>
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5" aria-label="ตัวกรองกำหนดส่ง PO"><div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="font-bold text-slate-900">ค้นหาและกรองรายการ</h3><p className="mt-1 text-xs text-slate-500">พบ {filteredDeliveryRows.length} จาก {deliveryRows.length} PO ที่มีรายการจำนวนสั่ง · PO ที่ไม่มีวันกำหนดส่งจะแสดงท้ายรายการ</p></div><button type="button" className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50" onClick={() => { setDeliverySearch(""); setDeliveryFilter("open"); setDeliverySort("earliest"); }}>ล้างตัวกรอง</button></div>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3"><label className="text-xs font-semibold text-slate-700">ค้นหา PO / ผู้ขาย / รายละเอียดรายการ<input className={fieldClass} value={deliverySearch} onChange={(event) => setDeliverySearch(event.target.value)} placeholder="พิมพ์เลข PO, ผู้ขาย หรือรายละเอียดงาน…" /></label><label className="text-xs font-semibold text-slate-700">สถานะกำหนดส่ง<select className={fieldClass} value={deliveryFilter} onChange={(event) => setDeliveryFilter(event.target.value as DeliveryFilter)}><option value="open">ค้างรับทั้งหมด</option><option value="overdue">เกินกำหนด</option><option value="due7">ครบกำหนดภายใน 7 วัน</option><option value="later">กำหนดส่งเกิน 7 วัน</option><option value="undated">ไม่ระบุวันกำหนดส่ง</option><option value="complete">รับครบแล้ว</option><option value="all">ทุกสถานะ</option></select></label><label className="text-xs font-semibold text-slate-700">เรียงตามวันกำหนดส่ง<select className={fieldClass} value={deliverySort} onChange={(event) => setDeliverySort(event.target.value as "earliest" | "latest")}><option value="earliest">เก่าสุดก่อน</option><option value="latest">ใหม่สุดก่อน</option></select></label></div>
        </section>
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"><div className="border-b border-slate-100 p-4 sm:p-5"><div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="font-bold text-slate-900">รายการติดตามกำหนดส่ง</h3><p className="mt-1 text-xs text-slate-500">ยอดสั่ง/รับ/คงเหลือแสดงแยกตามบรรทัดและหน่วย ไม่รวมหน่วยต่างชนิดเข้าด้วยกัน</p></div><span className="rounded-full bg-indigo-50 px-3 py-1.5 text-xs font-bold text-indigo-700">{filteredDeliveryRows.length} PO</span></div></div>
          <div className="divide-y divide-slate-100">{filteredDeliveryRows.length === 0 ? <div className="p-10 text-center"><span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-slate-100 text-xl text-slate-500">⌕</span><p className="mt-3 font-bold text-slate-700">{deliveryRows.length ? "ไม่พบรายการตามตัวกรอง" : "ยังไม่มี PO สำหรับติดตาม"}</p><p className="mt-1 text-sm text-slate-500">{deliveryRows.length ? "ลองเปลี่ยนคำค้นหาหรือเลือกสถานะอื่น" : "เมื่อมี PO ที่มีจำนวนสั่ง ระบบจะแสดงกำหนดส่งและยอดรับที่นี่"}</p></div> : filteredDeliveryRows.map((row) => {
            const po = row.po;
            const meta = row.status === "overdue" ? { label: "เกินกำหนด", detail: `เลยกำหนด ${Math.abs(row.daysUntilDue ?? 0)} วัน`, classes: "bg-rose-100 text-rose-800", ring: "border-rose-200" }
              : row.status === "due7" ? { label: "ใกล้ครบกำหนด", detail: row.daysUntilDue === 0 ? "ครบกำหนดวันนี้" : `อีก ${row.daysUntilDue} วัน`, classes: "bg-amber-100 text-amber-800", ring: "border-amber-200" }
              : row.status === "later" ? { label: "ตามกำหนด", detail: `อีก ${row.daysUntilDue} วัน`, classes: "bg-blue-100 text-blue-800", ring: "border-blue-200" }
              : row.status === "undated" ? { label: "ไม่ระบุวันกำหนดส่ง", detail: "ยังไม่มีวันที่กำหนด", classes: "bg-slate-100 text-slate-700", ring: "border-slate-200" }
              : { label: "รับครบแล้ว", detail: "ไม่มีจำนวนคงเหลือ", classes: "bg-emerald-100 text-emerald-800", ring: "border-emerald-200" };
            return <article key={po.id} className="p-4 sm:p-5">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h4 className="text-lg font-black text-slate-900">{po.po_number}</h4><span className={`rounded-full px-2.5 py-1 text-[11px] font-extrabold ${meta.classes}`}>{meta.label}</span></div><p className="mt-1 font-semibold text-slate-700">{po.supplier}</p><p className="mt-1 text-xs text-slate-500">วันที่ PO: {formatThaiDate(po.po_date)}<span className="mx-1 text-slate-300">·</span>กำหนดส่ง: {po.expected_delivery_date ? formatThaiDate(po.expected_delivery_date) : "ไม่ระบุวันกำหนดส่ง"}</p></div><div className={`rounded-xl border ${meta.ring} bg-white px-3.5 py-2.5 sm:min-w-40 sm:text-right`}><p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{row.status === "complete" ? "สถานะรับของ" : "สถานะกำหนดส่ง"}</p><p className="mt-0.5 text-sm font-black text-slate-900">{meta.detail}</p><p className="mt-0.5 text-[10px] text-slate-500">{row.lines.length} บรรทัด PO</p></div></div>
              <div className="mt-4 space-y-3">{row.lines.map(({ line, ordered, received, remaining }) => <div key={line.id} className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5"><div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0"><p className="text-sm font-extrabold text-slate-800">{line.description}</p><p className="mt-1 text-xs leading-5 text-slate-500">{(line.po_line_pr_items ?? []).map((allocation) => itemLabel(allocation.pr_item_id)).join(" · ") || `PO Line ${line.line_no}`}</p></div><span className="rounded-lg bg-white px-2.5 py-1 text-[10px] font-bold text-slate-500">Line {line.line_no}</span></div><div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3"><div className="rounded-xl border border-slate-100 bg-white p-3"><p className="text-[10px] font-bold text-slate-500">จำนวนสั่ง</p><p className="mt-1 text-sm font-extrabold text-slate-900">{formatQuantity(ordered)} {line.unit}</p></div><div className="rounded-xl border border-slate-100 bg-white p-3"><p className="text-[10px] font-bold text-blue-700">รับแล้ว</p><p className="mt-1 text-sm font-extrabold text-slate-900">{formatQuantity(received)} {line.unit}</p></div><div className={`rounded-xl border bg-white p-3 ${remaining > 0.0001 ? "border-amber-200" : "border-emerald-200"}`}><p className={`text-[10px] font-bold ${remaining > 0.0001 ? "text-amber-700" : "text-emerald-700"}`}>คงเหลือ</p><p className="mt-1 text-sm font-extrabold text-slate-900">{formatQuantity(remaining)} {line.unit}</p></div></div></div>)}</div>
              {row.status !== "complete" && <div className="mt-4 flex justify-end"><button type="button" onClick={() => { chooseReceiptPo(po.id); setTab("receipt"); setError(""); setMessage(""); }} className="rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-bold text-white shadow-sm transition hover:bg-indigo-700">ไปบันทึกรับของ</button></div>}
            </article>;
          })}</div>
        </section>
      </section>}

      {tab === "pr" && <div className="space-y-8">
        <section className="overflow-hidden rounded-[28px] border border-slate-200 bg-white shadow-[0_24px_70px_-35px_rgba(15,23,42,0.35)]">
          <header className="relative isolate overflow-hidden bg-slate-950 px-5 py-7 text-white sm:px-8 sm:py-9">
            <div aria-hidden="true" className="absolute -right-16 -top-28 h-80 w-80 rounded-full bg-teal-400/20 blur-3xl" />
            <div aria-hidden="true" className="absolute bottom-[-8rem] right-[28%] h-64 w-64 rounded-full bg-cyan-500/10 blur-3xl" />
            <div className="relative z-10 flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
              <div className="max-w-2xl">
                <div className="inline-flex items-center gap-2 rounded-full border border-teal-300/25 bg-teal-300/10 px-3 py-1 text-[11px] font-bold uppercase tracking-[.16em] text-teal-200"><span className="h-1.5 w-1.5 rounded-full bg-teal-300" /> PR Online <span className="text-white/40">/</span> Approved</div>
                <h2 className="mt-4 text-2xl font-bold tracking-tight sm:text-3xl">ลงทะเบียน PR ที่อนุมัติแล้ว</h2>
                <p className="mt-2 max-w-xl text-sm leading-6 text-slate-300">บันทึกข้อมูลจาก PR Online ตามลำดับทีละขั้น เช็กข้อมูลและยอดใบเสนอราคาก่อนส่งเข้าทะเบียน</p>
              </div>
              <div className="flex items-center gap-3 rounded-2xl border border-white/10 bg-white/5 px-4 py-3 backdrop-blur-sm">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-300 text-sm font-black text-slate-950">PR</span>
                <div><p className="text-[10px] font-bold uppercase tracking-[.15em] text-teal-200">New request</p><p className="text-sm font-semibold">ฟอร์มลงทะเบียน</p></div>
              </div>
            </div>
          </header>

          <form className="p-4 sm:p-6 lg:p-8" onSubmit={createPr} onKeyDown={(event) => { if (event.key === "Enter" && (event.target as HTMLElement).tagName === "INPUT") event.preventDefault(); }} noValidate aria-busy={saving}>
            <div aria-label="ขั้นตอนการลงทะเบียน PR" className="mb-6 grid gap-2 rounded-2xl border border-slate-200 bg-slate-50 p-3 sm:grid-cols-3 sm:gap-3 sm:p-4">
              {[
                { number: 1, title: "ข้อมูล PR", detail: "โครงการและเลขที่" },
                { number: 2, title: "ใบเสนอราคา", detail: "ข้อมูลอ้างอิง (ไม่บังคับ)" },
                { number: 3, title: "รายการ PR", detail: "รายละเอียดและประมาณการ" },
              ].map((step, index) => {
                const current = prRegistrationStep === step.number;
                const complete = prRegistrationStep > step.number;
                return <div key={step.number} aria-current={current ? "step" : undefined} className={`relative flex items-center gap-3 rounded-xl px-3 py-2.5 transition ${current ? "bg-white shadow-sm ring-1 ring-teal-200" : ""}`}>
                  <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-sm font-black ${current ? "bg-teal-600 text-white" : complete ? "bg-teal-100 text-teal-800" : "bg-slate-200 text-slate-500"}`}>{complete ? "✓" : `0${step.number}`}</span>
                  <div className="min-w-0"><p className={`text-sm font-bold ${current ? "text-slate-900" : complete ? "text-teal-900" : "text-slate-500"}`}>{step.title}</p><p className="truncate text-[11px] text-slate-500">{step.detail}</p></div>
                  {index < 2 && <span aria-hidden="true" className="absolute -right-2 z-10 hidden h-px w-3 bg-slate-300 sm:block" />}
                </div>;
              })}
            </div>

            {legacySchema && <p role="alert" className="mb-4 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-900">ฐานข้อมูลยังไม่ได้รัน migration v3.3 ชื่อโครงการและราคาใบเสนอราคาจึงยังบันทึกไม่ได้ ให้รัน <code>20261203_v3_3_pr_project_quotation.sql</code> ใน Supabase SQL Editor ก่อน</p>}
            {quotationHeaderMissing && !legacySchema && <p role="alert" className="mb-4 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-900">ฐานข้อมูลยังไม่ได้รัน migration v3.4 สำหรับเลขที่และผู้ขายใบเสนอราคา ให้รัน <code>20261204_v3_4_pr_quotation_header.sql</code> หลัง v3.3 ใน Supabase SQL Editor ก่อนลงทะเบียน PR รุ่นนี้</p>}

            <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_310px]">
              <div className="min-w-0">
                {error && <p role="alert" className="mb-4 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm leading-6 text-rose-800">{prFieldError ? `ตรวจสอบข้อมูล: ${error}` : `บันทึกไม่สำเร็จ: ${error}`}</p>}
                {message && <p role="status" className="mb-4 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm leading-6 text-emerald-800">{message}</p>}

                {prRegistrationStep === 1 && <section className="anim-fade rounded-3xl border border-slate-200 bg-white p-5 sm:p-7">
                  <div className="mb-6 flex items-start gap-4"><span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-teal-50 text-sm font-black text-teal-700">01</span><div><p className="text-[11px] font-bold uppercase tracking-[.16em] text-teal-700">Request information</p><h3 className="mt-1 text-xl font-bold text-slate-900">เริ่มจากข้อมูล PR</h3><p className="mt-1 text-sm text-slate-500">กรอกตามเอกสาร PR Online ที่อนุมัติแล้ว</p></div></div>
                  <div className="grid gap-4 md:grid-cols-2">
                    <label className="block text-sm font-semibold text-slate-700 md:col-span-2">ชื่อโครงการ (Project) <span className="text-rose-600">*</span>
                      <input className={`${registerFieldClass} ${prFieldError === "project" ? "border-rose-500 bg-rose-50" : ""}`} list="pr-project-options" value={prProject} onChange={(event) => { setPrProject(event.target.value); setPrFieldError(null); setError(""); setMessage(""); }} placeholder="เลือกชื่อเดิม หรือพิมพ์ชื่อโครงการใหม่" autoComplete="off" required aria-required="true" aria-invalid={prFieldError === "project"} />
                      <span className="mt-1.5 block text-xs font-normal text-slate-500">ระบบแนะนำชื่อที่เคยใช้ และจำชื่อไว้สำหรับลงทะเบียน PR ใบถัดไป</span>
                    </label>
                    <label className="block text-sm font-semibold text-slate-700">หมายเลข PR <span className="text-rose-600">*</span>
                      <input className={`${registerFieldClass} ${prFieldError === "prNumber" ? "border-rose-500 bg-rose-50" : ""}`} value={prNumber} onChange={(event) => { setPrNumber(event.target.value); setPrFieldError(null); setError(""); setMessage(""); }} placeholder="เช่น PR-2026-001" aria-label="หมายเลข PR" required aria-required="true" aria-invalid={prFieldError === "prNumber"} />
                    </label>
                    <label className="block text-sm font-semibold text-slate-700">วันที่เปิด PR <span className="text-rose-600">*</span>
                      <input className={`${registerFieldClass} ${prFieldError === "prDate" ? "border-rose-500 bg-rose-50" : ""}`} type="date" value={prDate} onChange={(event) => { setPrDate(event.target.value); setPrFieldError(null); setError(""); setMessage(""); }} required aria-required="true" aria-invalid={prFieldError === "prDate"} />
                    </label>
                  </div>
                  <datalist id="pr-project-options">{projectOptions.map((name) => <option key={name} value={name} />)}</datalist>
                  <div className="mt-7 flex justify-end border-t border-slate-100 pt-5"><button type="button" className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-5 py-3 text-sm font-bold text-white shadow-lg shadow-teal-900/10 hover:bg-teal-800" onClick={advancePrRegistrationStep}>ต่อไป: ใบเสนอราคา <span aria-hidden="true">→</span></button></div>
                </section>}

                {prRegistrationStep === 2 && <section className="anim-fade rounded-3xl border border-slate-200 bg-white p-5 sm:p-7">
                  <div className="mb-6 flex items-start gap-4"><span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-cyan-50 text-sm font-black text-cyan-700">02</span><div><p className="text-[11px] font-bold uppercase tracking-[.16em] text-cyan-700">Quotation reference</p><h3 className="mt-1 text-xl font-bold text-slate-900">อ้างอิงใบเสนอราคา</h3><p className="mt-1 text-sm text-slate-500">กรอกเฉพาะเมื่อมีข้อมูล — เว้นว่างและไปขั้นต่อไปได้</p></div></div>
                  <div className="rounded-2xl border border-cyan-100 bg-cyan-50/60 p-4 text-sm leading-6 text-cyan-950"><b>ข้อมูลส่วนนี้ไม่บังคับ</b><br />เลขที่และ Supplier ใช้ช่วยค้นหา/ตรวจสอบเอกสารภายหลัง ไม่เปลี่ยนข้อมูล PO จริง</div>
                  <div className="mt-5 grid gap-4 md:grid-cols-2">
                    <label className="block text-sm font-semibold text-slate-700">Quotation No. <span className="font-normal text-slate-400">ไม่บังคับ</span>
                      <input className={registerFieldClass} value={prQuotationNo} onChange={(event) => { setPrQuotationNo(event.target.value); setError(""); setMessage(""); }} placeholder="เช่น QT-2026-018" />
                    </label>
                    <label className="block text-sm font-semibold text-slate-700">Supplier <span className="font-normal text-slate-400">ไม่บังคับ</span>
                      <input className={registerFieldClass} value={prQuotationSupplier} onChange={(event) => { setPrQuotationSupplier(event.target.value); setError(""); setMessage(""); }} placeholder="ชื่อผู้เสนอราคา" />
                    </label>
                  </div>
                  <div className="mt-7 flex flex-col-reverse justify-between gap-2 border-t border-slate-100 pt-5 sm:flex-row"><button type="button" className="rounded-xl border border-slate-200 px-4 py-3 text-sm font-semibold text-slate-600 hover:bg-slate-50" onClick={previousPrRegistrationStep}>← กลับไปข้อมูล PR</button><button type="button" className="inline-flex items-center justify-center gap-2 rounded-xl bg-teal-700 px-5 py-3 text-sm font-bold text-white shadow-lg shadow-teal-900/10 hover:bg-teal-800" onClick={advancePrRegistrationStep}>ต่อไป: รายการ PR <span aria-hidden="true">→</span></button></div>
                </section>}

                {prRegistrationStep === 3 && <section className="anim-fade rounded-3xl border border-slate-200 bg-white p-4 sm:p-6">
                  <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between"><div className="flex items-start gap-4"><span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-violet-50 text-sm font-black text-violet-700">03</span><div><p className="text-[11px] font-bold uppercase tracking-[.16em] text-violet-700">PR line items</p><h3 className="mt-1 text-xl font-bold text-slate-900">รายการตามใบเสนอราคา</h3><p className="mt-1 text-sm text-slate-500">เพิ่มหรือวางหลายรายการ แล้วตรวจยอดประมาณการก่อนบันทึก</p></div></div><span className="w-fit rounded-full bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-600">{prItems.length} รายการ</span></div>
                  <p className="mb-4 rounded-xl bg-amber-50 px-4 py-3 text-xs leading-5 text-amber-950">Quantity, Unit Price และ Amount เป็นข้อมูลอ้างอิงจากใบเสนอราคาเท่านั้น — ราคาจริงยึดตาม PO</p>
                  <div className="overflow-x-auto rounded-2xl border border-slate-200">
                    <table className="w-full min-w-[980px] border-collapse text-left text-sm">
                      <thead className="bg-slate-950 text-[11px] font-bold uppercase tracking-wide text-slate-100"><tr><th scope="col" className="w-14 px-3 py-3">#</th><th scope="col" className="min-w-64 px-3 py-3">Description <span className="text-rose-300">*</span></th><th scope="col" className="w-28 px-3 py-3">Quantity <span className="text-rose-300">*</span></th><th scope="col" className="w-28 px-3 py-3">Unit <span className="text-rose-300">*</span></th><th scope="col" className="w-36 px-3 py-3">Unit Price</th><th scope="col" className="w-36 px-3 py-3">Amount</th><th scope="col" className="w-32 px-3 py-3">ประเภทงาน</th><th scope="col" className="w-28 px-3 py-3">จัดการ</th></tr></thead>
                      <tbody className="divide-y divide-slate-100 bg-white">{prItems.map((item, index) => {
                        const lineTotal = draftLineTotal(item);
                        const descriptionBad = prFieldError === "items" && !item.description.trim();
                        const quantityBad = prFieldError === "quote" && !(Number(item.quantity) > 0);
                        const unitBad = prFieldError === "quote" && !item.unit.trim();
                        const priceBad = prFieldError === "quote" && item.unit_price.trim() !== "" && !(Number(item.unit_price) >= 0);
                        const bad = "border-rose-500 bg-rose-50";
                        return <tr key={index} className="align-top transition-colors hover:bg-teal-50/30">
                          <th scope="row" className="px-3 py-3 text-xs font-bold text-slate-400">{String(index + 1).padStart(2, "0")}</th>
                          <td className="px-2 py-2"><input className={`${registerFieldClass} ${descriptionBad ? bad : ""}`} aria-label={`รายการที่ ${index + 1}: Description`} placeholder="รายละเอียดสินค้า/งาน" value={item.description} onChange={(event) => updatePrItem(index, { description: event.target.value })} required aria-required="true" aria-invalid={descriptionBad} /></td>
                          <td className="px-2 py-2"><input className={`${registerFieldClass} ${quantityBad ? bad : ""}`} aria-label={`รายการที่ ${index + 1}: Quantity`} type="number" inputMode="decimal" min="0" step="any" value={item.quantity} onChange={(event) => updatePrItem(index, { quantity: event.target.value })} required aria-required="true" aria-invalid={quantityBad} /></td>
                          <td className="px-2 py-2"><input className={`${registerFieldClass} ${unitBad ? bad : ""}`} aria-label={`รายการที่ ${index + 1}: Unit`} list="pr-unit-options" value={item.unit} onChange={(event) => updatePrItem(index, { unit: event.target.value })} placeholder="เช่น JOB, ชุด" autoComplete="off" required aria-required="true" aria-invalid={unitBad} /></td>
                          <td className="px-2 py-2"><input className={`${registerFieldClass} ${priceBad ? bad : ""}`} aria-label={`รายการที่ ${index + 1}: Unit Price`} type="number" inputMode="decimal" min="0" step="0.01" value={item.unit_price} onChange={(event) => updatePrItem(index, { unit_price: event.target.value })} placeholder="ไม่บังคับ" aria-invalid={priceBad} /></td>
                          <td className="px-3 py-4 text-right font-bold tabular-nums text-teal-800">{lineTotal === null ? "—" : `${money(lineTotal)} บาท`}</td>
                          <td className="px-2 py-2"><select className={registerFieldClass} aria-label={`รายการที่ ${index + 1}: ประเภทงาน`} value={item.work_type} onChange={(event) => updatePrItem(index, { work_type: event.target.value as WorkType })}>{WORK_TYPES.map((type) => <option key={type} value={type}>{workTypeLabel(type)}</option>)}</select></td>
                          <td className="px-2 py-2"><div className="flex flex-col gap-1"><button type="button" className="rounded-lg px-2 py-1.5 text-xs font-bold text-teal-800 hover:bg-teal-50" onClick={() => setPrItems((current) => [...current.slice(0, index + 1), { ...current[index] }, ...current.slice(index + 1)])}>ทำซ้ำ</button>{prItems.length > 1 && <button type="button" className="rounded-lg px-2 py-1.5 text-xs font-bold text-rose-700 hover:bg-rose-50" onClick={() => setPrItems((current) => current.filter((_, rowIndex) => rowIndex !== index))}>ลบ</button>}</div></td>
                        </tr>;
                      })}</tbody>
                    </table>
                  </div>
                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    <button type="button" className="rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-bold text-white hover:bg-teal-800" onClick={() => setPrItems((current) => [...current, blankPrItem()])}>+ เพิ่มรายการ</button>
                    <button type="button" className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50" aria-expanded={showPaste} onClick={() => setShowPaste((value) => !value)}>วางหลายรายการจาก Excel</button>
                    <span className="text-xs text-slate-500">คอลัมน์: Description · Quantity · Unit · Unit Price</span>
                  </div>
                  {showPaste && <div className="mt-3 rounded-2xl border border-teal-200 bg-teal-50/60 p-4">
                    <label className="block text-sm font-semibold text-slate-700">วางข้อมูลจาก Excel
                      <textarea className={`${registerFieldClass} min-h-28 font-mono text-xs`} value={pasteText} onChange={(event) => setPasteText(event.target.value)} placeholder={"Description\tQuantity\tUnit\tUnit Price\nRepair vacuum pump GA\t2\tJOB\t1500"} />
                    </label>
                    <p className="mt-2 text-xs leading-5 text-slate-500">แถวหัวตารางจะถูกข้าม ระบบคำนวณ Amount ให้เองจาก Quantity × Unit Price</p>
                    <div className="mt-3 flex flex-wrap gap-2"><button type="button" disabled={!pastedRows.length} className="rounded-xl bg-teal-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50" onClick={importPasted}>เพิ่ม {pastedRows.length} รายการ</button><button type="button" className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold" onClick={() => { setShowPaste(false); setPasteText(""); }}>ยกเลิก</button></div>
                  </div>}
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-slate-950 px-4 py-4 text-white"><div><p className="text-xs text-slate-300">ยอดประมาณการจากใบเสนอราคา</p><p className="mt-1 text-xs text-slate-400">{prItems.length} รายการ · ไม่ใช่ยอด PO จริง</p></div><p className="text-xl font-black tabular-nums text-teal-200">{money(prDraftTotal)}{prDraftTotal === null ? "" : " บาท"}</p></div>
                  <datalist id="pr-unit-options">{unitOptions.map((name) => <option key={name} value={name} />)}</datalist>
                  <div className="mt-6 flex flex-col-reverse justify-between gap-2 border-t border-slate-100 pt-5 sm:flex-row"><button type="button" className="rounded-xl border border-slate-200 px-4 py-3 text-sm font-semibold text-slate-600 hover:bg-slate-50" onClick={previousPrRegistrationStep}>← กลับไปใบเสนอราคา</button><button type="submit" disabled={saving} className="rounded-xl bg-teal-700 px-5 py-3 text-sm font-bold text-white shadow-lg shadow-teal-900/10 hover:bg-teal-800 disabled:cursor-wait disabled:opacity-60">{saving ? "กำลังบันทึก PR…" : "ลงทะเบียน PR ที่อนุมัติแล้ว"}</button></div>
                </section>}
              </div>

              <aside className="space-y-4 xl:sticky xl:top-5">
                <section className="overflow-hidden rounded-3xl bg-slate-950 p-5 text-white shadow-xl shadow-slate-900/10">
                  <div className="flex items-center justify-between"><p className="text-[10px] font-bold uppercase tracking-[.18em] text-teal-200">Live draft</p><span className="rounded-full border border-white/15 px-2.5 py-1 text-[10px] font-semibold text-slate-300">ยังไม่บันทึก</span></div>
                  <h3 className="mt-5 break-words text-xl font-bold">{prNumber.trim() || "เลขที่ PR"}</h3>
                  <p className="mt-1 break-words text-sm text-slate-300">{prProject.trim() || "ชื่อโครงการจะแสดงที่นี่"}</p>
                  <div className="my-5 h-px bg-white/10" />
                  <dl className="space-y-3 text-sm"><div className="flex justify-between gap-3"><dt className="text-slate-400">วันที่เปิด</dt><dd className="text-right font-medium">{prDate || "—"}</dd></div><div className="flex justify-between gap-3"><dt className="text-slate-400">Quotation No.</dt><dd className="max-w-[60%] truncate text-right font-medium">{prQuotationNo.trim() || "ไม่ระบุ"}</dd></div><div className="flex justify-between gap-3"><dt className="text-slate-400">Supplier</dt><dd className="max-w-[60%] truncate text-right font-medium">{prQuotationSupplier.trim() || "ไม่ระบุ"}</dd></div></dl>
                  <div className="mt-5 grid grid-cols-2 gap-2"><div className="rounded-2xl bg-white/5 p-3"><p className="text-[10px] uppercase tracking-wide text-slate-400">Items</p><p className="mt-1 text-lg font-bold">{prItems.length}</p></div><div className="rounded-2xl bg-white/5 p-3"><p className="text-[10px] uppercase tracking-wide text-slate-400">Estimate</p><p className="mt-1 truncate text-sm font-bold text-teal-200">{prDraftTotal === null ? "—" : money(prDraftTotal)}</p></div></div>
                </section>
                <section className="rounded-3xl border border-slate-200 bg-white p-5">
                  <h3 className="text-sm font-bold text-slate-900">เช็กลิสต์ก่อนบันทึก</h3>
                  <ul className="mt-4 space-y-3 text-xs"><li className="flex items-center gap-2.5"><span className={`flex h-6 w-6 items-center justify-center rounded-full text-[10px] font-black ${prProject.trim() && prNumber.trim() && prDate ? "bg-teal-100 text-teal-800" : "bg-slate-100 text-slate-400"}`}>{prProject.trim() && prNumber.trim() && prDate ? "✓" : "1"}</span><span className="text-slate-700">ข้อมูล PR จำเป็นครบ</span></li><li className="flex items-center gap-2.5"><span className="flex h-6 w-6 items-center justify-center rounded-full bg-cyan-50 text-[10px] font-black text-cyan-700">2</span><span className="text-slate-700">ข้อมูลใบเสนอราคาไม่บังคับ</span></li><li className="flex items-center gap-2.5"><span className={`flex h-6 w-6 items-center justify-center rounded-full text-[10px] font-black ${prItems.every((item) => item.description.trim() && Number(item.quantity) > 0 && item.unit.trim()) ? "bg-teal-100 text-teal-800" : "bg-slate-100 text-slate-400"}`}>{prItems.every((item) => item.description.trim() && Number(item.quantity) > 0 && item.unit.trim()) ? "✓" : "3"}</span><span className="text-slate-700">รายการมี Description, Quantity และ Unit</span></li></ul>
                  <p className="mt-4 rounded-xl bg-amber-50 px-3 py-2.5 text-[11px] leading-5 text-amber-900">Unit Price และ Amount เป็นตัวเลขตามใบเสนอราคา ส่วนยอดจริงให้ยึดตาม PO</p>
                </section>
              </aside>
            </div>
          </form>
        </section>
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-white p-5 shadow-sm">
            <div><p className="text-xs font-bold uppercase tracking-widest text-indigo-600">Workflow board</p><h2 className="mt-1 text-xl font-bold">PR แบ่งตามขั้นตอนถัดไป</h2><p className="mt-1 text-sm text-slate-500">กดบันทึก SAP No. แล้ว PR จะย้ายไป “พร้อมลง PO” อัตโนมัติ</p></div>
            <button type="button" className="rounded-xl border px-3 py-2 text-sm font-semibold" onClick={() => setShowCancelled((value) => !value)}>{showCancelled ? "ซ่อนรายการที่ยกเลิก" : `ดูรายการที่ยกเลิก (${cancelledCount})`}</button>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <SearchableCombobox id="workflow-pr-search" label="ค้นหา / เลือก PR" value={selectedPrSearchId} options={prSearchOptions} placeholder="พิมพ์เลข PR, SAP No. หรือรายละเอียดงาน…" emptyMessage="ไม่พบ PR ที่ตรงกับคำค้น" onChange={(id) => { setSelectedPrSearchId(id); const picked = prs.find((pr) => pr.id === id); if (picked && isCancelled(picked)) setShowCancelled(true); }} />
            <p className="mt-2 text-xs font-normal text-slate-500">ค้นหาได้จาก PR No., SAP No. หรือรายละเอียดรายการ · เลือกผลลัพธ์เพื่อกรอง workflow</p>
            {selectedPrSearchId && <p className="mt-2 text-xs font-semibold text-indigo-700">กำลังแสดงเฉพาะ PR {prs.find((pr) => pr.id === selectedPrSearchId)?.pr_number}</p>}
          </div>

          <WorkflowGroup step="1" title="รอบันทึก SAP No." description="กรอก SAP No. แล้วกดบันทึกเพื่อย้ายไปขั้นตอนถัดไป" count={awaitingSapPrs.length} tone="amber">
            {awaitingSapPrs.length === 0 ? <p className="p-4 text-sm text-slate-500">ไม่มี PR ที่รอ SAP No.</p> : awaitingSapPrs.map((pr) => <article key={pr.id} className="p-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between"><div><p className="font-bold">{pr.pr_number}</p>{projectLine(pr)}<p className="text-xs text-slate-500">วันที่ {pr.opened_date} · {pr.pr_items?.length ?? 0} รายการ{quotedTotalText(pr)}</p><ul className="mt-2 space-y-1 text-sm text-slate-600">{(pr.pr_items ?? []).map((item) => <li key={item.id}>{item.line_no}. {item.description} <span className="text-xs text-slate-400">({workTypeLabel(item.work_type)})</span>{quoteText(item) ? <span className="block pl-4 text-xs text-indigo-700">{quoteText(item)}</span> : null}</li>)}</ul></div><span className={`w-fit rounded-full px-3 py-1 text-xs font-bold ${statusForPr(pr).className}`}>{statusForPr(pr).label}</span></div>
              <div className="mt-3 flex flex-col gap-2 sm:flex-row"><input className={fieldClass} placeholder="กรอก SAP PR No." value={sapNoDraft[pr.id] ?? ""} onChange={(event) => setSapNoDraft((current) => ({ ...current, [pr.id]: event.target.value }))} /><button type="button" disabled={saving} className="shrink-0 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50" onClick={() => saveSapNo(pr)}>บันทึก SAP No.</button></div>
              {allocationsForPr(pr).length === 0 && <div className="mt-2 flex justify-end"><button type="button" disabled={saving} className="text-xs text-rose-700" onClick={() => cancelPr(pr)}>ยกเลิก PR</button></div>}
            </article>)}
          </WorkflowGroup>

          <WorkflowGroup step="2" title="พร้อมลง PO" description="SAP No. บันทึกแล้ว — เลือก PR นี้ตอนสร้าง Purchase Order" count={readyForPoPrs.length} tone="violet">
            {readyForPoPrs.length === 0 ? <p className="p-4 text-sm text-slate-500">ยังไม่มี PR ที่พร้อมลง PO</p> : readyForPoPrs.map((pr) => <article key={pr.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div><p className="font-bold">{pr.pr_number}</p>{projectLine(pr)}<p className="text-xs text-slate-500">SAP No. <b className="text-slate-700">{pr.sap_no}</b> · {pr.pr_items?.length ?? 0} รายการ · วันที่ {pr.opened_date}{quotedTotalText(pr)}</p><p className="mt-1 text-sm text-slate-600">{(pr.pr_items ?? []).map((item) => item.description).join(" · ")}</p></div>
              <div className="flex shrink-0 flex-wrap gap-2"><button type="button" className="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-bold text-white" onClick={() => startPoFor(pr)}>ไปลง PO</button><button type="button" disabled={saving} className="rounded-xl border border-rose-200 px-3 py-2 text-sm text-rose-700" onClick={() => cancelPr(pr)}>ยกเลิก</button></div>
            </article>)}
          </WorkflowGroup>

          <WorkflowGroup step="3" title="มี PO แล้ว / รอรับของ" description="ตรวจ PO หรือบันทึก Goods Receipt; รับบางส่วนได้หลายครั้ง" count={inProgressPrs.length} tone="blue">
            {inProgressPrs.length === 0 ? <p className="p-4 text-sm text-slate-500">ยังไม่มี PR ที่อยู่ระหว่าง PO หรือรอรับของ</p> : inProgressPrs.map((pr) => <article key={pr.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div><p className="font-bold">{pr.pr_number}</p>{projectLine(pr)}<p className="text-xs text-slate-500">SAP No. {pr.sap_no} · {pr.pr_items?.length ?? 0} รายการ</p><p className="mt-1 text-sm text-slate-600">{(pr.pr_items ?? []).map((item) => item.description).join(" · ")}</p></div>
              <div className="flex shrink-0 flex-wrap items-center gap-2"><span className={`rounded-full px-3 py-1 text-xs font-bold ${statusForPr(pr).className}`}>{statusForPr(pr).label}</span><button type="button" className="rounded-xl border px-3 py-2 text-sm font-semibold" onClick={() => setTab("po")}>ดู PO</button><button type="button" className="rounded-xl border px-3 py-2 text-sm font-semibold" onClick={() => setTab("receipt")}>Goods Receipt</button></div>
            </article>)}
          </WorkflowGroup>

          <WorkflowGroup step="4" title="รับครบ / ตรวจรับแล้ว" description="PO ของ PR นี้รับครบตามจำนวนที่บันทึกไว้" count={receivedCompletePrs.length} tone="emerald">
            {receivedCompletePrs.length === 0 ? <p className="p-4 text-sm text-slate-500">ยังไม่มี PR ที่รับครบ</p> : receivedCompletePrs.map((pr) => <article key={pr.id} className="flex items-center justify-between gap-3 p-4"><div><p className="font-bold">{pr.pr_number}</p>{projectLine(pr)}<p className="text-xs text-slate-500">SAP No. {pr.sap_no} · {pr.pr_items?.length ?? 0} รายการ</p></div><span className={`rounded-full px-3 py-1 text-xs font-bold ${statusForPr(pr).className}`}>{statusForPr(pr).label}</span></article>)}
          </WorkflowGroup>

          {showCancelled && <WorkflowGroup step="—" title="ยกเลิกแล้ว (เก็บประวัติ)" description="รายการเหล่านี้ไม่อยู่ใน workflow ที่กำลังทำงาน" count={cancelledPrs.length} tone="slate">
            {cancelledPrs.length === 0 ? <p className="p-4 text-sm text-slate-500">ยังไม่มี PR ที่ยกเลิก</p> : cancelledPrs.map((pr) => <article key={pr.id} className="flex items-center justify-between gap-3 p-4"><div><p className="font-bold">{pr.pr_number}</p>{projectLine(pr)}<p className="text-xs text-slate-500">วันที่ {pr.opened_date} · เก็บข้อมูลและ Logbook ไว้</p></div><span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-slate-600">ยกเลิก</span></article>)}
          </WorkflowGroup>}
        </section>
      </div>}

      {tab === "po" && <section className="space-y-6">
        <header className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-slate-950 via-indigo-950 to-indigo-800 p-6 text-white shadow-xl sm:p-8">
          <div className="relative z-10 max-w-3xl">
            <p className="text-xs font-bold uppercase tracking-[0.22em] text-indigo-200">PURCHASING · ORDER CONTROL</p>
            <h2 className="mt-2 text-2xl font-black tracking-tight sm:text-3xl">Purchase Orders</h2>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-indigo-100">ลงทะเบียน PO ตามเอกสารจริง ผูกกับ PR item ที่มี SAP No. และติดตามยอดสั่งซื้อเทียบกับการรับของได้ในหน้าเดียว</p>
          </div>
          <div className="relative z-10 mt-6 grid grid-cols-2 gap-3 sm:max-w-2xl sm:grid-cols-4">
            <div className="rounded-2xl border border-white/10 bg-white/10 p-3 backdrop-blur"><p className="text-[11px] font-semibold text-indigo-200">PO ทั้งหมด</p><p className="mt-1 text-2xl font-black">{pos.length}</p></div>
            <div className="rounded-2xl border border-white/10 bg-white/10 p-3 backdrop-blur"><p className="text-[11px] font-semibold text-indigo-200">รายการ PO</p><p className="mt-1 text-2xl font-black">{allPoLines.length}</p></div>
            <div className="rounded-2xl border border-white/10 bg-white/10 p-3 backdrop-blur"><p className="text-[11px] font-semibold text-indigo-200">มูลค่ารวม</p><p className="mt-1 text-lg font-black">{money(totalPoValue)} <span className="text-xs font-semibold">บาท</span></p></div>
            <div className="rounded-2xl border border-white/10 bg-white/10 p-3 backdrop-blur"><p className="text-[11px] font-semibold text-indigo-200">รอรับของ</p><p className="mt-1 text-2xl font-black">{pos.filter((po) => !(po.purchase_order_lines ?? []).flatMap((line) => line.po_line_pr_items ?? []).some((allocation) => receivedQuantity(allocation.id) > 0)).length}</p></div>
          </div>
          <div className="pointer-events-none absolute -right-10 -top-24 h-72 w-72 rounded-full border-[36px] border-white/5" />
        </header>

        <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,1.25fr)]">
          <section className="overflow-visible rounded-3xl border border-slate-200 bg-white shadow-sm">
            <div className="flex items-start gap-3 rounded-t-3xl border-b border-indigo-100 bg-indigo-50/70 p-5 sm:p-6">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-indigo-600 text-lg font-black text-white shadow-sm">＋</span>
              <div><p className="text-xs font-bold uppercase tracking-widest text-indigo-700">NEW ORDER</p><h3 className="mt-0.5 text-xl font-black text-slate-900">บันทึก PO ที่ได้รับ</h3><p className="mt-1 text-sm leading-5 text-slate-600">กรอกตาม PO จริงจาก SAP/ผู้ขาย แล้วตรวจรายการและยอดก่อนบันทึก</p></div>
            </div>
            <form className="space-y-5 p-5 sm:p-6" onSubmit={createPo}>
              <fieldset className="space-y-3">
                <legend className="mb-2 text-sm font-extrabold text-slate-800"><span className="mr-2 text-indigo-600">01</span>ข้อมูลเอกสารสั่งซื้อ</legend>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="text-sm font-bold text-slate-700">PO No. <span className="text-rose-500">*</span><input className={fieldClass} required value={poNumber} onChange={(event) => setPoNumber(event.target.value)} placeholder="เช่น PO-2026-001" /></label>
                  <label className="text-sm font-bold text-slate-700">วันที่ PO <span className="text-rose-500">*</span><input className={fieldClass} type="date" required value={poDate} onChange={(event) => setPoDate(event.target.value)} /></label>
                  <label className="text-sm font-bold text-slate-700">Supplier / ผู้ขาย <span className="text-rose-500">*</span><input className={fieldClass} required value={supplier} onChange={(event) => setSupplier(event.target.value)} placeholder="ชื่อผู้ขายตามเอกสาร PO" /></label>
                  <label className="text-sm font-bold text-slate-700">กำหนดส่งสินค้า / จบงาน<input className={fieldClass} type="date" value={expectedDate} onChange={(event) => setExpectedDate(event.target.value)} /><span className="mt-1 block text-[11px] font-normal text-slate-500">ไม่ระบุก็ได้ หากไม่มีวันที่กำหนดส่งในเอกสาร</span></label>
                </div>
              </fieldset>

              <fieldset className="space-y-3 border-t border-slate-100 pt-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div><legend className="text-sm font-extrabold text-slate-800"><span className="mr-2 text-indigo-600">02</span>รายการและราคา PO จริง</legend><p className="mt-1 text-xs text-slate-500">ราคาและจำนวนในช่องสีขาวเป็นค่าตาม PO ที่ได้รับ ไม่ใช่ยอดประมาณการ</p></div>
                  <button type="button" className="rounded-xl border border-indigo-200 bg-white px-3 py-2 text-xs font-bold text-indigo-700 transition hover:bg-indigo-50" onClick={() => setPoLines((current) => [...current, { pr_item_id: "", unit_price: "", quantity: "1", unit: "JOB" }])}>＋ เพิ่มรายการ</button>
                </div>
                <div className="space-y-4">
                  {poLines.map((line, index) => {
                    const selectedItem = allPrItems.find((item) => item.id === line.pr_item_id);
                    const actualTotal = Number(line.unit_price || 0) * Number(line.quantity || 0);
                    const hasQuote = selectedItem?.quoted_unit_price != null || selectedItem?.quoted_quantity != null;
                    const quoteTotal = selectedItem?.quoted_unit_price != null && selectedItem?.quoted_quantity != null ? Number(selectedItem.quoted_unit_price) * Number(selectedItem.quoted_quantity) : null;
                    return <article key={index} className="overflow-visible rounded-2xl border border-slate-200 bg-white shadow-sm">
                      <div className="flex items-center justify-between gap-3 border-b border-slate-100 bg-slate-50/80 px-4 py-3"><div className="flex items-center gap-2"><span className="grid h-7 w-7 place-items-center rounded-lg bg-indigo-100 text-xs font-black text-indigo-700">{String(index + 1).padStart(2, "0")}</span><div><p className="text-sm font-extrabold text-slate-800">PO Line {index + 1}</p><p className="text-[11px] text-slate-500">เลือก PR item ที่ต้องการผูกกับใบสั่งซื้อ</p></div></div>{poLines.length > 1 && <button type="button" className="rounded-lg px-2.5 py-1.5 text-xs font-bold text-rose-600 hover:bg-rose-50" onClick={() => setPoLines((current) => current.filter((_, rowIndex) => rowIndex !== index))}>ลบบรรทัด</button>}</div>
                      <div className="space-y-3 p-4">
                        <PoItemPicker id={`po-pr-item-${index}`} label="PR item / รายการที่สั่งซื้อ *" value={line.pr_item_id} options={poItemOptions.filter((option) => option.value === line.pr_item_id || !poLines.some((other, otherIndex) => otherIndex !== index && other.pr_item_id === option.value))} placeholder="ค้นหา PR No., SAP No. หรือรายละเอียดงาน…" emptyMessage="ไม่พบ PR item ที่พร้อมลง PO" onChange={(value) => setPoLines((current) => current.map((row, rowIndex) => rowIndex === index ? { ...row, pr_item_id: value, ...quotedDefaults(value, row) } : row))} />
                        {selectedItem && <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50/70 p-3"><span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-amber-100 text-xs font-black text-amber-700">Q</span><div className="min-w-0 flex-1"><p className="text-[9px] font-extrabold uppercase tracking-widest text-amber-800">ใบเสนอราคา · ข้อมูลอ้างอิงเท่านั้น</p>{hasQuote ? <p className="mt-1 text-xs font-semibold text-slate-700">{selectedItem.quoted_quantity ?? "—"} {selectedItem.quoted_unit ?? ""} × {selectedItem.quoted_unit_price == null ? "—" : `${money(selectedItem.quoted_unit_price)} บาท`}{quoteTotal == null ? "" : ` = ${money(quoteTotal)} บาท`}</p> : <p className="mt-1 text-xs text-slate-600">ไม่มีข้อมูลใบเสนอราคา · กรอกราคาจริงจาก PO ด้านล่าง</p>}<p className="mt-1 text-[10px] text-amber-800">ราคาที่บันทึกและยอด PO จะยึดตามเอกสาร Purchase Order จริง</p></div></div>}
                        <section className="rounded-2xl border border-slate-200 bg-slate-50/80 p-3 sm:p-4" aria-label="ข้อมูลราคาและจำนวนตาม PO จริง">
                          <div className="mb-3 flex items-start gap-2.5"><span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-indigo-100 text-xs font-black text-indigo-700">฿</span><div><p className="text-xs font-extrabold text-slate-800">เงื่อนไขตาม PO จริง</p><p className="mt-0.5 text-[10px] text-slate-500">ระบุราคา จำนวน และหน่วยตามเอกสารสั่งซื้อ</p></div></div>
                          <div className="grid gap-3 sm:grid-cols-[1.15fr_1fr_.82fr]">
                            <label className="block min-w-0 rounded-xl border border-slate-200 bg-white p-3 shadow-sm transition focus-within:border-indigo-300 focus-within:ring-4 focus-within:ring-indigo-50"><span className="flex items-center justify-between gap-2"><span className="text-xs font-extrabold text-slate-800">Unit Price <span className="text-rose-500">*</span></span><span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[9px] font-bold text-indigo-700">ราคาต่อหน่วย</span></span><span className="mt-2 flex h-11 items-center overflow-hidden rounded-lg border border-slate-200 bg-white"><span className="grid h-full w-10 shrink-0 place-items-center border-r border-slate-200 bg-slate-50 text-sm font-black text-slate-500">฿</span><input aria-label="Unit Price · ราคาจริง PO" className="h-full min-w-0 flex-1 bg-transparent px-3 text-right text-sm font-extrabold text-slate-900 outline-none placeholder:text-slate-300" type="number" min="0" step="0.01" required value={line.unit_price} onChange={(event) => setPoLines((current) => current.map((row, rowIndex) => rowIndex === index ? { ...row, unit_price: event.target.value } : row))} placeholder="0.00" /><span className="pr-2.5 text-[9px] font-bold text-slate-400">THB</span></span><span className="mt-2 block text-[9px] font-medium text-slate-500">ราคาจริงต่อหน่วย</span></label>
                            <label className="block min-w-0 rounded-xl border border-slate-200 bg-white p-3 shadow-sm transition focus-within:border-indigo-300 focus-within:ring-4 focus-within:ring-indigo-50"><span className="flex items-center justify-between gap-2"><span className="text-xs font-extrabold text-slate-800">Quantity <span className="text-rose-500">*</span></span><span className="rounded-full bg-slate-100 px-2 py-0.5 text-[9px] font-bold text-slate-500">จำนวนสั่ง</span></span><span className="mt-2 flex h-11 items-center overflow-hidden rounded-lg border border-slate-200 bg-white"><input aria-label="Quantity · จำนวน PO" className="h-full min-w-0 flex-1 bg-transparent px-3 text-right text-sm font-extrabold text-slate-900 outline-none placeholder:text-slate-300" type="number" min="0.001" step="0.001" required value={line.quantity} onChange={(event) => setPoLines((current) => current.map((row, rowIndex) => rowIndex === index ? { ...row, quantity: event.target.value } : row))} placeholder="0.000" /><span className="border-l border-slate-200 bg-slate-50 px-2.5 py-3 text-[9px] font-bold text-slate-400">QTY</span></span><span className="mt-2 block text-[9px] font-medium text-slate-500">จำนวนตาม PO</span></label>
                            <label className="block min-w-0 rounded-xl border border-slate-200 bg-white p-3 shadow-sm transition focus-within:border-indigo-300 focus-within:ring-4 focus-within:ring-indigo-50"><span className="flex items-center justify-between gap-2"><span className="text-xs font-extrabold text-slate-800">Unit <span className="text-rose-500">*</span></span><span className="rounded-full bg-slate-100 px-2 py-0.5 text-[9px] font-bold text-slate-500">หน่วยนับ</span></span><input aria-label="Unit · หน่วย PO" className="mt-2 h-11 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-extrabold text-slate-900 outline-none placeholder:font-medium placeholder:text-slate-300 focus:border-indigo-300" required value={line.unit} onChange={(event) => setPoLines((current) => current.map((row, rowIndex) => rowIndex === index ? { ...row, unit: event.target.value } : row))} placeholder="เช่น JOB" /><span className="mt-2 block text-[9px] font-medium text-slate-500">EA · JOB · SET</span></label>
                          </div>
                        </section>
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-indigo-950 px-4 py-3 text-white"><div><p className="text-[10px] font-bold uppercase tracking-widest text-indigo-200">ยอดบรรทัดตาม PO จริง</p><p className="mt-0.5 text-xs text-indigo-100">Unit Price × Quantity</p></div><p className="text-lg font-black">{money(actualTotal)} <span className="text-xs font-semibold">บาท</span></p></div>
                      </div>
                    </article>;
                  })}
                </div>
              </fieldset>

              <div className="rounded-2xl border border-indigo-100 bg-indigo-50 p-4"><div className="flex items-end justify-between gap-3"><div><p className="text-xs font-bold text-indigo-700">สรุปยอด PO ก่อนบันทึก</p><p className="mt-1 text-xs text-indigo-600">{poLines.filter((line) => line.pr_item_id).length} รายการที่เลือก</p></div><p className="text-right text-2xl font-black text-indigo-950">{money(poLines.reduce((sum, line) => sum + (Number(line.unit_price || 0) * Number(line.quantity || 0)), 0))}<span className="ml-1 text-xs font-bold">บาท</span></p></div></div>
              <button disabled={saving} className="w-full rounded-xl bg-indigo-600 px-4 py-3.5 text-sm font-extrabold text-white shadow-lg shadow-indigo-200 transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60">{saving ? "กำลังบันทึก…" : "บันทึก PO และรายการ"}</button>
              <p className="text-center text-[11px] leading-5 text-slate-500">ระบบจะบันทึก PO และรายการที่เลือกเป็นชุดเดียว · ยอดใบเสนอราคาใช้เปรียบเทียบเท่านั้น</p>
            </form>
          </section>

          <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-100 p-5 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-widest text-teal-700">ORDER REGISTER</p><h3 className="mt-1 text-xl font-black text-slate-900">รายการ PO และสถานะรับของ</h3><p className="mt-1 text-sm text-slate-500">ตรวจผู้ขาย ยอดตาม PO และจำนวนรับแล้ว/คงเหลือ</p></div><span className="rounded-full bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-600">{pos.length} PO</span></div>
              <label className="mt-4 block text-xs font-bold text-slate-600">ค้นหา PO<input className={fieldClass} value={poSearch} onChange={(event) => setPoSearch(event.target.value)} placeholder="ค้นหาเลข PO หรือชื่อผู้ขาย…" /></label>
              <div className="mt-3 flex flex-wrap gap-2 text-[11px]"><span className="rounded-full bg-amber-50 px-2.5 py-1 font-bold text-amber-700">● รอรับของ</span><span className="rounded-full bg-blue-50 px-2.5 py-1 font-bold text-blue-700">● รับบางส่วน</span><span className="rounded-full bg-emerald-50 px-2.5 py-1 font-bold text-emerald-700">● รับครบแล้ว</span></div>
            </div>
            <div className="divide-y divide-slate-100">
              {pos.filter((po) => `${po.po_number} ${po.supplier}`.toLocaleLowerCase().includes(poSearch.trim().toLocaleLowerCase())).length === 0 ? <div className="p-10 text-center"><span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-slate-100 text-xl">⌕</span><p className="mt-3 font-bold text-slate-700">{pos.length ? "ไม่พบ PO ที่ค้นหา" : "ยังไม่มี PO ในทะเบียน"}</p><p className="mt-1 text-sm text-slate-500">{pos.length ? "ลองค้นหาด้วยเลข PO หรือชื่อผู้ขายอื่น" : "บันทึก PO จากแบบฟอร์มด้านซ้ายเพื่อเริ่มติดตาม"}</p></div> : pos.filter((po) => `${po.po_number} ${po.supplier}`.toLocaleLowerCase().includes(poSearch.trim().toLocaleLowerCase())).map((po) => {
                const lines = po.purchase_order_lines ?? [];
                const allocations = lines.flatMap((line) => line.po_line_pr_items ?? []);
                const ordered = allocations.reduce((sum, allocation) => sum + Number(allocation.allocated_quantity), 0);
                const received = allocations.reduce((sum, allocation) => sum + receivedQuantity(allocation.id), 0);
                const progress = ordered > 0 ? Math.min(100, (received / ordered) * 100) : 0;
                const complete = ordered > 0 && received >= ordered;
                const status = complete ? { label: "รับครบแล้ว", classes: "bg-emerald-50 text-emerald-700" } : received > 0 ? { label: "รับบางส่วน", classes: "bg-blue-50 text-blue-700" } : { label: "รอรับของ", classes: "bg-amber-50 text-amber-700" };
                const hasReceipt = allocations.some((allocation) => receivedQuantity(allocation.id) > 0);
                return <article key={po.id} className="p-4 sm:p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h4 className="text-lg font-black text-slate-900">{po.po_number}</h4><span className={`rounded-full px-2.5 py-1 text-[11px] font-extrabold ${status.classes}`}>{status.label}</span></div><p className="mt-1 font-semibold text-slate-700">{po.supplier}</p><p className="mt-1 text-xs text-slate-500">วันที่ PO: {po.po_date} <span className="mx-1 text-slate-300">·</span> กำหนดส่ง: {po.expected_delivery_date || "ไม่ระบุ"}</p></div>
                    <div className="text-left sm:text-right"><p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">ยอดรวมตาม PO</p><p className="text-xl font-black text-indigo-950">{money(lines.reduce((sum, line) => sum + Number(line.total_price), 0))}<span className="ml-1 text-xs font-bold">บาท</span></p></div>
                  </div>
                  <div className="mt-4 rounded-xl bg-slate-50 p-3"><div className="flex items-center justify-between gap-3 text-xs"><span className="font-bold text-slate-700">ความคืบหน้าการรับของ</span><span className="font-bold text-slate-600">{received.toFixed(3)} / {ordered.toFixed(3)} หน่วย · {progress.toFixed(0)}%</span></div><div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-200"><div className={`h-full rounded-full ${complete ? "bg-emerald-500" : received > 0 ? "bg-blue-500" : "bg-amber-400"}`} style={{ width: `${progress}%` }} /></div></div>
                  <div className="mt-4 space-y-3">
                    {lines.map((line) => {
                      const lineAllocations = line.po_line_pr_items ?? [];
                      const lineReceived = lineAllocations.reduce((sum, allocation) => sum + receivedQuantity(allocation.id), 0);
                      const lineOrdered = Number(line.quantity);
                      const quoteItems = lineAllocations.map((allocation) => allPrItems.find((item) => item.id === allocation.pr_item_id)).filter((item): item is PrItem => Boolean(item));
                      return <div key={line.id} className="rounded-2xl border border-slate-200 p-3.5">
                        <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="text-sm font-extrabold text-slate-800">{line.description}</p><p className="mt-1 text-xs leading-5 text-slate-500">{lineAllocations.map((allocation) => itemLabel(allocation.pr_item_id)).join(" · ")}</p></div><span className="rounded-lg bg-indigo-50 px-2.5 py-1 text-[11px] font-bold text-indigo-700">PO จริง</span></div>
                        <div className="mt-3 grid grid-cols-2 gap-2 rounded-xl bg-indigo-50/70 p-3 sm:grid-cols-4"><div><p className="text-[10px] font-bold text-indigo-500">Unit Price จริง</p><p className="mt-0.5 text-sm font-extrabold text-indigo-950">{money(line.unit_price)} บาท</p></div><div><p className="text-[10px] font-bold text-indigo-500">จำนวนสั่งจริง</p><p className="mt-0.5 text-sm font-extrabold text-indigo-950">{lineOrdered.toFixed(3)} {line.unit}</p></div><div><p className="text-[10px] font-bold text-indigo-500">รับแล้ว / คงเหลือ</p><p className="mt-0.5 text-sm font-extrabold text-indigo-950">{lineReceived.toFixed(3)} / {Math.max(0, lineOrdered - lineReceived).toFixed(3)}</p></div><div><p className="text-[10px] font-bold text-indigo-500">ยอดบรรทัดจริง</p><p className="mt-0.5 text-sm font-extrabold text-indigo-950">{money(line.total_price)} บาท</p></div></div>
                        {quoteItems.some((item) => item.quoted_unit_price != null || item.quoted_quantity != null) && <div className="mt-2 rounded-xl border border-dashed border-slate-300 px-3 py-2"><p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">ใบเสนอราคา · อ้างอิงเปรียบเทียบ ไม่ใช่ยอด PO จริง</p><div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">{quoteItems.filter((item) => item.quoted_unit_price != null || item.quoted_quantity != null).map((item) => <p key={item.id} className="text-[11px] text-slate-600">{itemLabel(item.id)}: {item.quoted_quantity ?? "—"} {item.quoted_unit ?? ""} × {item.quoted_unit_price == null ? "—" : `${money(item.quoted_unit_price)} บาท`}</p>)}</div></div>}
                      </div>;
                    })}
                  </div>
                  {hasReceipt ? <p className="mt-3 rounded-xl bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800">มีรายการ Goods Receipt แล้ว · หากต้องการตรวจเลขที่ใบส่งของและวันที่ ให้ดูที่แท็บ Goods Receipt</p> : <div className="mt-3 flex justify-end"><button type="button" disabled={saving} className="rounded-lg px-3 py-2 text-xs font-bold text-rose-700 transition hover:bg-rose-50 disabled:opacity-50" onClick={() => voidPo(po)}>ลบ PO (บันทึกผิด)</button></div>}
                </article>;
              })}
            </div>
          </section>
        </div>
      </section>}

      {tab === "receipt" && <section className="mx-auto max-w-4xl rounded-2xl border bg-white p-5 shadow-sm"><h2 className="text-xl font-bold">Goods Receipt / รับของหรือรับรองงาน</h2><p className="mt-1 text-sm text-slate-500">รองรับรับบางส่วนหลายครั้ง ระบุเฉพาะจำนวนที่รับในรอบนี้ ระบบบันทึกผู้รับจากบัญชีที่เข้าสู่ระบบ</p><form className="mt-5 space-y-4" onSubmit={createReceipt}><div className="grid gap-3 sm:grid-cols-2"><SearchableCombobox id="goods-receipt-po-search" label="PO" value={receiptPoId} options={receiptPoOptions} placeholder="พิมพ์ PO No. หรือชื่อผู้ขายเพื่อค้นหา…" emptyMessage="ไม่พบ PO ที่ตรงกับคำค้น" onChange={chooseReceiptPo} /><label className="text-sm font-semibold">วันที่รับ<input className={fieldClass} type="date" required value={receiptDate} onChange={(event) => setReceiptDate(event.target.value)} /></label><label className="text-sm font-semibold">เลขที่ใบส่งของ (ถ้ามี)<input className={fieldClass} value={deliveryNote} onChange={(event) => setDeliveryNote(event.target.value)} /></label><label className="text-sm font-semibold">หมายเหตุ<input className={fieldClass} value={receiptNotes} onChange={(event) => setReceiptNotes(event.target.value)} placeholder="เช่น รับของครบ / Service ผ่าน" /></label></div>{receiptLines.length > 0 && <div className="space-y-3"><h3 className="font-bold">จำนวนรับรอบนี้</h3>{receiptLines.map((line) => { const allocation = allAllocations.find((entry) => entry.id === line.allocation_id); const ordered = Number(allocation?.allocated_quantity ?? 0); const remaining = Math.max(0, ordered - receivedQuantity(line.allocation_id)); return <div key={line.allocation_id} className="grid gap-2 rounded-xl border bg-slate-50 p-3 sm:grid-cols-[minmax(0,1fr)_160px]"><div className="text-sm"><p className="font-semibold">{allocationLabel(line.allocation_id)}</p><p className="text-xs text-slate-500">PO qty {ordered.toFixed(3)} · รับแล้ว {receivedQuantity(line.allocation_id).toFixed(3)} · คงเหลือ {remaining.toFixed(3)}</p></div><input className={fieldClass} aria-label="จำนวนรับรอบนี้" type="number" min="0.001" step="0.001" max={remaining} disabled={remaining <= 0} value={line.quantity_received} placeholder={remaining <= 0 ? "รับครบแล้ว" : "จำนวนรับ"} onChange={(event) => setReceiptLines((current) => current.map((row) => row.allocation_id === line.allocation_id ? { ...row, quantity_received: event.target.value } : row))} /></div>; })}</div>}<button disabled={saving || !receiptLines.length} className="w-full rounded-xl bg-indigo-600 px-4 py-3 font-bold text-white disabled:opacity-50">{saving ? "กำลังบันทึก…" : "บันทึก Goods Receipt"}</button></form><div className="mt-8 border-t pt-5"><h3 className="font-bold">ประวัติรับของล่าสุด</h3><div className="mt-3 divide-y">{receipts.length === 0 ? <p className="py-2 text-sm text-slate-500">ยังไม่มีประวัติรับของ</p> : receipts.slice(0, 20).map((receipt) => <div key={receipt.id} className="flex flex-col gap-1 py-3 text-sm sm:flex-row sm:items-center sm:justify-between"><div><p className="font-semibold">{pos.find((po) => po.id === receipt.po_id)?.po_number ?? "PO"} · {receipt.receipt_date}</p><p className="text-xs text-slate-500">{receipt.delivery_note || receipt.notes || "ไม่มีหมายเหตุ"} · {(receipt.goods_receipt_items ?? []).length} บรรทัด · บันทึกโดย {actorName(receipt.created_by)}</p></div><button type="button" disabled={saving} className="w-fit text-xs font-semibold text-rose-700 hover:underline" onClick={() => voidReceipt(receipt)}>ลบรายการรับของ (บันทึกผิด)</button></div>)}</div></div></section>}

      {tab === "logbook" && <section className="overflow-hidden rounded-2xl border bg-white shadow-sm"><div className="border-b p-5"><h2 className="text-xl font-bold">Logbook</h2><p className="mt-1 text-sm text-slate-500">ประวัติเหตุการณ์ PR, SAP, PO และการรับของ</p></div><div className="anim-stagger divide-y">{logs.length === 0 ? <p className="p-8 text-center text-sm text-slate-500">ยังไม่มีรายการ Logbook</p> : logs.map((log) => <article key={log.id} className="p-4"><div className="flex flex-col gap-1 sm:flex-row sm:justify-between"><p className="font-semibold">{eventLabel(log.event_type)}</p><time className="text-xs text-slate-500">{new Date(log.created_at).toLocaleString("th-TH")}</time></div><p className="mt-1 text-sm text-slate-600">{log.note}</p><p className="mt-1 text-xs text-slate-400">ผู้บันทึก: {actorName(log.created_by)} {log.pr_id ? `· PR ${prs.find((pr) => pr.id === log.pr_id)?.pr_number ?? ""}` : ""} {logPoNumber(log) ? `· PO ${logPoNumber(log)}` : ""}</p></article>)}</div></section>}

      {tab === "reports" && <section className="space-y-5"><div><p className="text-xs font-bold uppercase tracking-widest text-indigo-600">Export center</p><h2 className="mt-1 text-2xl font-bold">รายงานและส่งออกข้อมูล</h2><p className="mt-1 text-sm text-slate-500">ตั้งตัวกรองก่อนดาวน์โหลด: ช่วงวันที่และคำค้นใช้ร่วมกับทุกชุด; สถานะใช้กับรายงาน PR</p></div>
        <section className="rounded-2xl border border-indigo-100 bg-white p-4 shadow-sm sm:p-5" aria-label="ตัวกรองรายงาน"><div className="mb-4 flex flex-wrap items-center justify-between gap-3"><div><h3 className="font-bold text-slate-900">ตัวกรองรายงาน</h3><p className="mt-1 text-xs text-slate-500">กรองเฉพาะข้อมูลที่โหลดมาแล้ว ไม่เปลี่ยนข้อมูลใน Supabase</p></div><button type="button" className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50" onClick={() => { setReportDateFrom(""); setReportDateTo(""); setReportSearch(""); setReportPrStatus("all"); }}>ล้างตัวกรอง</button></div>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"><label className="text-xs font-semibold text-slate-700">ตั้งแต่วันที่<input type="date" className={fieldClass} value={reportDateFrom} max={reportDateTo || undefined} onChange={(event) => setReportDateFrom(event.target.value)} /></label><label className="text-xs font-semibold text-slate-700">ถึงวันที่<input type="date" className={fieldClass} min={reportDateFrom || undefined} value={reportDateTo} onChange={(event) => setReportDateTo(event.target.value)} /></label><label className="text-xs font-semibold text-slate-700">สถานะ PR<select className={fieldClass} value={reportPrStatus} onChange={(event) => setReportPrStatus(event.target.value)}><option value="all">ทุกสถานะ</option>{["รอ SAP No.", "พร้อมลง PO", "PO บางรายการ", "รอรับของ / Service", "รับบางส่วน", "รับครบ / ตรวจรับ", "ยกเลิก"].map((status) => <option key={status} value={status}>{status}</option>)}</select></label><label className="text-xs font-semibold text-slate-700">ค้นหา PR / SAP / PO / Supplier<input className={fieldClass} value={reportSearch} onChange={(event) => setReportSearch(event.target.value)} placeholder="พิมพ์เลขที่หรือคำในรายการ…" /></label></div>
          {!reportDateRangeValid && <p role="alert" className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">วันที่เริ่มต้นต้องไม่อยู่หลังวันที่สิ้นสุด</p>}
          {reportDateRangeValid && <p className="mt-3 text-xs text-slate-500">ตรงเงื่อนไข: PR {reportPrRows.length}/{prs.length} · PO {reportPoRows.length}/{pos.length} · รับของ {reportReceiptRows.length}/{receipts.length} · Logbook {reportLogRows.length}/{logs.length}</p>}
        </section>
        <div className="grid gap-4 md:grid-cols-2"><article className="spring-card rounded-2xl border bg-white p-5 shadow-sm"><div className="flex items-start justify-between gap-3"><div><h3 className="font-bold">รายงาน PR และสถานะงาน</h3><p className="mt-1 text-sm text-slate-500">Excel 2 ชีต: Dashboard และ Status</p></div><span className="rounded-full bg-indigo-50 px-2.5 py-1 text-xs font-bold text-indigo-700">{reportPrRows.length} PR</span></div><p className="mt-2 text-xs text-slate-500">สถานะ PR ตามตัวกรอง · ช่วงวันที่อิงวันที่เปิด PR</p><button className="mt-4 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50" onClick={exportPrReport} disabled={!reportPrRows.length || !reportDateRangeValid}>Export Excel (.xlsx)</button></article>
          <article className="spring-card rounded-2xl border bg-white p-5 shadow-sm"><div className="flex items-start justify-between gap-3"><div><h3 className="font-bold">รายงาน PO และราคา</h3><p className="mt-1 text-sm text-slate-500">Unit Price, Quantity, Unit และ Total Price</p></div><span className="rounded-full bg-violet-50 px-2.5 py-1 text-xs font-bold text-violet-700">{reportPoRows.length} PO</span></div><p className="mt-2 text-xs text-slate-500">ช่วงวันที่อิงวันที่ PO</p><button className="mt-4 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50" onClick={exportPoReport} disabled={!reportPoRows.length || !reportDateRangeValid}>Export PO CSV</button></article>
          <article className="spring-card rounded-2xl border bg-white p-5 shadow-sm"><div className="flex items-start justify-between gap-3"><div><h3 className="font-bold">รายงาน Goods Receipt</h3><p className="mt-1 text-sm text-slate-500">วันที่รับ เลขที่ใบส่งของ รายการรับ และผู้บันทึก</p></div><span className="rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-700">{reportReceiptRows.length} รายการ</span></div><p className="mt-2 text-xs text-slate-500">ช่วงวันที่อิงวันที่รับของ</p><button className="mt-4 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50" onClick={exportReceiptReport} disabled={!reportReceiptRows.length || !reportDateRangeValid}>Export Goods Receipt CSV</button></article>
          <article className="spring-card rounded-2xl border bg-white p-5 shadow-sm"><div className="flex items-start justify-between gap-3"><div><h3 className="font-bold">Logbook</h3><p className="mt-1 text-sm text-slate-500">ประวัติการเปลี่ยนแปลงตลอด workflow</p></div><span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-700">{reportLogRows.length} events</span></div><p className="mt-2 text-xs text-slate-500">ช่วงวันที่อิงเวลาที่บันทึกเหตุการณ์</p><button className="mt-4 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50" onClick={exportLogbookReport} disabled={!reportLogRows.length || !reportDateRangeValid}>Export Logbook CSV</button></article>
          <article className="rounded-2xl border bg-slate-900 p-5 text-white shadow-sm"><h3 className="font-bold">ตัวเลขสรุปหลังใช้ตัวกรอง</h3><p className="mt-2 text-sm text-slate-300">PR: {reportPrRows.length} · PO: {reportPoRows.length} · Goods Receipt: {reportReceiptRows.length}</p><p className="mt-1 text-sm text-slate-300">มูลค่า PO: {money(reportPoRows.flatMap((po) => po.purchase_order_lines ?? []).reduce((sum, line) => sum + Number(line.total_price || 0), 0))} บาท</p></article></div></section>}
    </div>
  </main>;
}
