// What an authorised developer may see. The server decides which parts are sent.
import { tr, api, esc, load, empty, date, bytes } from "../lib/core.js";

export function developer(view) {
  load(view,() => api("/api/developer"),(data) => {
    const card = (title,body) => `<article class="card"><h3>${title}</h3>${body}</article>`;
    const rows = (items,line) => items.length ? `<ul class="rows scroll">${items.map((item) => `<li>${line(item)}</li>`).join("")}</ul>` : empty(tr("Nothing recorded.","لا توجد سجلات."));
    const pair = (label,value) => `<li><b>${label}</b><span dir="auto">${esc(value || "—")}</span></li>`;
    const status = data.status;
    view.innerHTML = [
      status && card(tr("Server","السيرفر"),`<ul class="rows">${pair(tr("Database","قاعدة البيانات"),status.database)}
        ${pair(tr("Uptime (minutes)","مدة التشغيل (دقائق)"),Math.floor(status.uptimeSeconds / 60))}${pair(tr("Memory","الذاكرة"),bytes(status.memoryBytes))}</ul>`),
      status && card(tr("Deployment","النشر"),`<ul class="rows">${pair(tr("Environment","البيئة"),status.deployment.environment)}
        ${pair(tr("Branch","الفرع"),status.deployment.branch)}${pair("Commit",`${status.deployment.commit} ${status.deployment.message}`)}</ul>`),
      status && card(tr("Services","الخدمات"),`<ul class="rows">${status.services.map((item) => pair(esc(item.label),item.configured ? item.model : tr("No key","بلا مفتاح"))).join("")}</ul>`),
      data.report && card(tr("Statistics","الإحصائيات"),`<ul class="rows">${Object.entries(data.report.totals).map(([key,value]) => pair(esc(key),String(value))).join("")}</ul>`),
      data.errors && card(tr("Error log","سجل الأخطاء"),rows(data.errors,(item) => `<b>${esc(item.source)} · ${esc(item.category)}</b><small>${date(item.created_at)}</small>`)),
      data.audit && card(tr("Activity log","سجل النشاط"),rows(data.audit,(item) => `<b>${esc(item.action)}</b><small>#${item.actor_id ?? "—"} · ${date(item.created_at)}</small>`)),
    ].filter(Boolean).join("") || empty(tr("The owner has not given this account any permission yet.","لم يمنح المالك هذا الحساب أي صلاحية بعد."));
  });
}
