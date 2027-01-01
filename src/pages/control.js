// The owner's controls: AI keys and models, feature switches, developers, server health and usage.
import { tr, api, esc, load, run, toast, bytes } from "../lib/core.js";

const featureNames = () => ({
  chat:tr("Chat","المحادثة"),analyze:tr("File analysis","تحليل الملفات"),image:tr("Images","الصور"),video:tr("Video","الفيديو"),
  voice:tr("Live voice","الصوت المباشر"),dictation:tr("Speech to text","تحويل الكلام إلى نص"),speech:tr("Gemini read-aloud","القراءة بصوت Gemini"),
  geminiImage:tr("Gemini images (paid, uses your credit)","صور Gemini (مدفوعة وتستهلك رصيدك)"),
});

export function controlPanel(box,reload) {
  load(box,() => api("/api/admin/control"),(data) => {
    const sources = {app:tr("Saved in the app","محفوظ من التطبيق"),server:tr("Server variable","متغير السيرفر"),none:tr("Not set","غير مضبوط")};
    const system = data.system;
    box.className = "stack";
    box.innerHTML = `
      <article class="card"><h3>${tr("Server","السيرفر")}</h3><ul class="rows">
        <li><b>${tr("Database","قاعدة البيانات")}</b><span>${esc(system.database)} · ${system.persistent ? tr("Persistent","دائم") : tr("Temporary","مؤقت")}</span></li>
        <li><b>${tr("Memory","الذاكرة")}</b><span>${bytes(system.memoryBytes)}</span></li>
        ${system.disk ? `<li><b>${tr("Free disk","المساحة الحرة")}</b><span>${bytes(system.disk.freeBytes)}</span></li>` : ""}
        <li><b>${tr("Errors today","أخطاء اليوم")}</b><span>${data.report.totals.errorsToday}</span></li>
        <li><b>${tr("Telegram admin bot","بوت الإدارة")}</b><span>${data.telegram.configured && data.telegram.ownerLinked ? tr("Configured","مُعدّ") : tr("Not configured","غير مُعدّ")}</span></li>
      </ul></article>
      <form class="card settings" id="keys"><h3>${tr("AI keys","مفاتيح الذكاء")}</h3>
        ${data.secrets.map((item) => `<label>${esc(item.name)} · <small>${sources[item.source]}</small>
          <input type="password" name="${item.name}" autocomplete="off" dir="ltr" placeholder="${tr("Enter a new key","أدخل مفتاحاً جديداً")}" /></label>
          ${item.source === "app" ? `<button type="button" class="button danger" data-clear="${item.name}">${tr("Remove saved key","إزالة المفتاح المحفوظ")}</button>` : ""}`).join("")}
        <button class="button primary">${tr("Save keys","حفظ المفاتيح")}</button>
        <small>${tr("Keys are stored encrypted on the server and are never shown again.","تُخزّن المفاتيح مشفّرة على السيرفر ولا تُعرض مرة أخرى.")}</small></form>
      <form class="card settings" id="models"><h3>${tr("Models","النماذج")}</h3>
        ${Object.entries(data.values).map(([name,value]) => `<label>${esc(name)}<input name="${name}" value="${esc(value)}" dir="ltr" placeholder="${tr("Default","الافتراضي")}" /></label>`).join("")}
        <button class="button">${tr("Save models","حفظ النماذج")}</button></form>
      <article class="card"><h3>${tr("Features","الميزات")}</h3><div class="switches">${Object.entries(data.features).map(([name,on]) =>
        `<label><input type="checkbox" data-feature="${name}" ${on ? "checked" : ""} />${featureNames()[name] || esc(name)}</label>`).join("")}</div></article>
      <article class="card"><h3>${tr("Developers","المطورون")}</h3>
        ${data.developers.length ? data.developers.map((user) => `<form class="developer" data-developer="${user.id}">
          <b dir="auto">${esc(user.name)}</b><small>${esc(user.email)}</small>
          <div class="switches">${data.developerPermissions.map((name) => `<label><input type="checkbox" name="permission" value="${name}" ${user.permissions.includes(name) ? "checked" : ""} />${name}</label>`).join("")}</div>
          <input name="telegramId" inputmode="numeric" value="${esc(user.telegramId)}" placeholder="Telegram ID" dir="ltr" />
          <button class="button">${tr("Save permissions","حفظ الصلاحيات")}</button></form>`).join("")
          : `<p class="note">${tr("Give a user the developer role above, then set their permissions here.","امنح مستخدماً دور developer في القائمة أعلاه ثم حدّد صلاحياته هنا.")}</p>`}</article>
      <article class="card"><h3>${tr("Most active this month","الأكثر استخداماً هذا الشهر")}</h3>
        ${data.report.topUsers.length ? `<ul class="rows">${data.report.topUsers.map((user) => `<li><b dir="auto">${esc(user.name)}</b><span>${user.count}</span></li>`).join("")}</ul>` : `<p class="note">${tr("No usage yet.","لا يوجد استخدام بعد.")}</p>`}</article>`;

    const save = (element,path,body) => run(element,async () => {
      await api(path,{method:"PUT",body});
      toast(tr("Saved","تم الحفظ"));
      reload();
    });
    for (const id of ["keys","models"]) {
      const form = box.querySelector(`#${id}`);
      form.onsubmit = (event) => {
        event.preventDefault();
        const entries = [...new FormData(form)];
        // An empty key box means "leave it"; an empty model box means "use the default".
        const body = Object.fromEntries(id === "keys" ? entries.filter(([,value]) => value.trim()) : entries);
        if (Object.keys(body).length) save(form,"/api/admin/config",body);
      };
    }
    box.querySelectorAll("[data-clear]").forEach((button) => button.onclick = () => {
      if (confirm(tr("Remove the saved key?","إزالة المفتاح المحفوظ؟"))) save(button,"/api/admin/config",{[button.dataset.clear]:""});
    });
    box.querySelectorAll("[data-feature]").forEach((input) => input.onchange = () => {
      if (input.dataset.feature === "geminiImage" && input.checked
        && !confirm(tr("Gemini image generation is billed to your Google account. Turn it on?","توليد الصور عبر Gemini مدفوع من حسابك في Google. هل تريد تفعيله؟"))) {
        input.checked = false;
        return;
      }
      run(input,async () => { await api("/api/admin/features",{method:"PUT",body:{[input.dataset.feature]:input.checked}}); toast(tr("Saved","تم الحفظ")); });
    });
    box.querySelectorAll("[data-developer]").forEach((form) => form.onsubmit = (event) => {
      event.preventDefault();
      const values = new FormData(form);
      save(form,`/api/admin/developers/${form.dataset.developer}`,{permissions:values.getAll("permission"),telegramId:values.get("telegramId")});
    });
  });
}
