// Admin control center. The server checks every permission; hiding controls here is only cosmetic.
import { state, tr, api, esc, load, empty, date, bytes, run, toast, download, actionNames } from "../lib/core.js";
import { providerPill } from "./overview.js";
import { controlPanel } from "./control.js";

export function admin(view) {
  const owner = state.account.role === "owner";
  if (!owner && state.account.role !== "admin") {
    view.innerHTML = empty(tr("Administrator access is required.","هذه الصفحة للمشرفين فقط."),"error");
    return;
  }
  const only = (request) => owner ? request() : Promise.resolve(null);
  load(view,() => Promise.all([
    api("/api/admin/stats"),api("/api/admin/users"),api("/api/admin/audit"),api("/api/admin/errors"),api("/api/providers"),
    only(() => api("/api/admin/settings")),only(() => api("/api/admin/backups")),
  ]),([stats,users,audit,errors,providers,settings,backups]) => {
    const list = (items,line) => items.length ? `<ul class="rows scroll">${items.slice(0,100).map((item) => `<li>${line(item)}</li>`).join("")}</ul>` : empty(tr("Nothing recorded.","لا توجد سجلات."));
    const quota = (key,label) => `<label>${label}<input name="${key}" type="number" min="0" max="100000" value="${esc(settings[key])}" required /></label>`;
    view.innerHTML = `
      <div class="grid stats">${[[tr("Users","المستخدمون"),stats.users],[tr("Guests","الضيوف"),stats.guests],[tr("Conversations","المحادثات"),stats.conversations],[tr("Messages","الرسائل"),stats.messages],[tr("Uses today","استخدام اليوم"),stats.dailyUses],[tr("Uses this month","استخدام الشهر"),stats.monthlyUses]]
        .map(([label,value]) => `<article class="card stat"><span>${label}</span><strong>${value}</strong></article>`).join("")}</div>
      <article class="card"><h3>${tr("Users and roles","المستخدمون والأدوار")}</h3><ul class="rows scroll">${users.map((user) => `<li>
        <div><b dir="auto">${esc(user.name)}</b><small>${esc(user.role === "guest" ? "guest" : user.email)}</small></div>
        <span>${owner ? `<select data-role="${user.id}" aria-label="${tr("Role","الدور")}" ${user.id === state.account.id ? "disabled" : ""}>${["guest","user","developer","admin","owner"].map((role) => `<option ${role === user.role ? "selected" : ""}>${role}</option>`).join("")}</select>` : `<span class="pill info">${user.role}</span>`}
        ${user.id !== state.account.id && (owner || ["user","guest"].includes(user.role)) ? `<button class="button danger" data-delete="${user.id}" data-name="${esc(user.name)}">${tr("Delete","حذف")}</button>` : ""}</span></li>`).join("")}</ul></article>
      ${!owner ? "" : `
      <div id="control"></div>
      <article class="card"><h3>${tr("AI providers","مزوّدو الذكاء")}</h3><ul class="rows">${providers.map((item) => `<li>
        <div><b>${esc(item.label)}</b><small>${esc(item.keyName)} · ${esc(item.model)}${item.lastTest ? ` · ${date(item.lastTest.testedAt)} · ${esc(item.lastTest.message)}` : ""}</small></div>
        <span>${providerPill(item)}<button class="button" data-test="${item.id}">${tr("Test connection","اختبار الاتصال")}</button></span></li>`).join("")}</ul>
        <small>${tr("Keys are set as server variables and are never shown here.","تُضبط المفاتيح كمتغيرات على السيرفر ولا تُعرض هنا أبداً.")}</small></article>
      <form class="card quotas" id="quotas"><h3>${tr("Usage limits","حدود الاستخدام")}</h3>
        ${quota("freeDailyLimit",tr("Accounts per day","الحسابات يومياً"))}${quota("freeMonthlyLimit",tr("Accounts per month","الحسابات شهرياً"))}
        ${quota("guestDailyLimit",tr("Guests per day","الضيوف يومياً"))}${quota("guestMonthlyLimit",tr("Guests per month","الضيوف شهرياً"))}
        <label>${tr("Voice uses per day","استخدام الصوت يومياً")}<input name="mediaDailyLimit" type="number" min="0" max="100000" value="${esc(settings.mediaDailyLimit ?? 30)}" required /></label>
        <button class="button primary">${tr("Save limits","حفظ الحدود")}</button></form>
      <form class="card settings" id="announcement"><h3>${tr("Announcement","إعلان داخلي")}</h3>
        <textarea name="message" maxlength="500" dir="auto" placeholder="${tr("Shown to everyone in Notifications. Leave empty to remove.","يظهر للجميع في التنبيهات. اتركه فارغاً لإزالته.")}">${esc(settings.announcement || "")}</textarea>
        <button class="button">${tr("Publish","نشر")}</button></form>
      <article class="card"><h3>${tr("Database backups","النسخ الاحتياطية")}</h3><button class="button primary" id="backup">${tr("Create backup now","إنشاء نسخة الآن")}</button>
        ${list(backups,(item) => `<div><b dir="ltr">${esc(item.name)}</b><small>${bytes(item.size)}</small></div><button class="button" data-backup="${esc(item.name)}">${tr("Download","تنزيل")}</button>`)}
        <small>${tr("Backups sit beside the database. Download one to keep a copy off the server.","تُحفظ النسخ بجوار قاعدة البيانات. نزّل نسخة للاحتفاظ بها خارج السيرفر.")}</small></article>`}
      <div class="grid two">
        <article class="card"><h3>${tr("Activity and security log","سجل النشاط والأمان")}</h3>${list(audit,(item) => `<b>${esc(actionNames()[item.action] || item.action)}</b><small>#${item.actor_id ?? "—"} · ${date(item.created_at)}</small>`)}</article>
        <article class="card"><h3>${tr("Error log","سجل الأخطاء")}</h3>${list(errors,(item) => `<b>${esc(item.source)} · ${esc(item.category)}</b><small>${date(item.created_at)}</small>`)}</article>
      </div>`;
    const reload = () => admin(view);
    if (owner) controlPanel(view.querySelector("#control"),reload);
    const act = (element,work) => run(element,async () => { await work(); toast(tr("Done","تم")); reload(); });
    view.querySelectorAll("[data-role]").forEach((select) => select.onchange = () => {
      if (!confirm(`${tr("Change role to","تغيير الدور إلى")} ${select.value}?`)) return reload();
      run(select,async () => { await api(`/api/admin/users/${select.dataset.role}/role`,{method:"POST",body:{role:select.value}}); reload(); });
    });
    view.querySelectorAll("[data-delete]").forEach((button) => button.onclick = () => {
      if (confirm(`${tr("Delete this user with all their data?","حذف المستخدم وكل بياناته؟")} ${button.dataset.name}`)) act(button,() => api(`/api/admin/users/${button.dataset.delete}`,{method:"DELETE"}));
    });
    view.querySelectorAll("[data-test]").forEach((button) => button.onclick = () => run(button,async () => {
      const result = await api(`/api/admin/providers/${button.dataset.test}/test`,{method:"POST",body:{}});
      toast(result.message,result.ok ? "success" : "error");
      reload();
    }));
    view.querySelectorAll("[data-backup]").forEach((button) => button.onclick = () => run(button,() => download(`/api/admin/backups/${button.dataset.backup}`,button.dataset.backup)));
    for (const [id,path] of [["quotas","/api/admin/settings"],["announcement","/api/admin/announcement"]]) {
      const form = view.querySelector(`#${id}`);
      if (form) form.onsubmit = (event) => {
        event.preventDefault();
        act(form,() => api(path,{method:"PUT",body:Object.fromEntries(new FormData(form))}));
      };
    }
    const backup = view.querySelector("#backup");
    if (backup) backup.onclick = () => act(backup,() => api("/api/admin/backups",{method:"POST",body:{}}));
  });
}
