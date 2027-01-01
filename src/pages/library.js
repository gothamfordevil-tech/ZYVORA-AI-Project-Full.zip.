// Projects, files, history and developer utilities.
import { tr, api, esc, load, empty, date, bytes, run, toast, download } from "../lib/core.js";
import { icon } from "../lib/icons.js";
import { openConversation, exportConversation } from "./workspace.js";

export function projects(view,id) {
  if (id) return project(view,id);
  load(view,() => api("/api/projects"),(items) => {
    view.innerHTML = `
      <form class="card inline-form" id="new-project">
        <input name="name" placeholder="${tr("Project name","اسم المشروع")}" maxlength="80" required />
        <input name="description" placeholder="${tr("Description (optional)","الوصف (اختياري)")}" maxlength="500" />
        <button class="button primary">${icon("plus")}${tr("Create project","إنشاء مشروع")}</button>
      </form>
      ${items.length ? `<div class="grid tools">${items.map((item) => `<a class="card tool" href="#/projects/${item.id}"><span class="tool-icon">${icon("folder")}</span><strong dir="auto">${esc(item.name)}</strong><p dir="auto">${esc(item.description)}</p><small>${item.files} ${tr("files","ملفات")} · ${bytes(item.size)}</small></a>`).join("")}</div>`
        : empty(tr("No projects yet. Create your first one.","لا توجد مشاريع بعد. أنشئ أول مشروع."))}`;
    const form = view.querySelector("#new-project");
    form.onsubmit = (event) => {
      event.preventDefault();
      run(form,async () => {
        const created = await api("/api/projects",{method:"POST",body:Object.fromEntries(new FormData(form))});
        location.hash = `#/projects/${created.id}`;
      });
    };
  });
}

function fileRows(items,showProject) {
  return `<ul class="rows card">${items.map((file) => `<li>
    <a href="#/files/${file.id}">${icon(file.mime.startsWith("image/") ? "image" : "file")}<div><b dir="auto">${esc(file.name)}</b><small>${showProject ? `${esc(file.project_name)} · ` : ""}${bytes(file.size)} · ${date(file.updated_at)}</small></div></a>
    <span><button class="icon-button" data-download="${file.id}" data-name="${esc(file.name)}" aria-label="${tr("Download","تنزيل")} ${esc(file.name)}">${icon("download")}</button>
    <button class="icon-button danger" data-delete="${file.id}" data-name="${esc(file.name)}" aria-label="${tr("Delete","حذف")} ${esc(file.name)}">${icon("trash")}</button></span></li>`).join("")}</ul>`;
}

function bindFileRows(view,reload) {
  view.querySelectorAll("[data-download]").forEach((button) => button.onclick = () => run(button,() => download(`/api/files/${button.dataset.download}/download`,button.dataset.name)));
  view.querySelectorAll("[data-delete]").forEach((button) => button.onclick = () => run(button,async () => {
    if (!confirm(`${tr("Delete","حذف")} ${button.dataset.name}?`)) return;
    await api(`/api/files/${button.dataset.delete}`,{method:"DELETE"});
    reload();
  }));
}

function project(view,id) {
  const reload = () => project(view,id);
  load(view,() => api(`/api/projects/${encodeURIComponent(id)}`),(data) => {
    view.innerHTML = `
      <a class="back" href="#/projects">${tr("All projects","كل المشاريع")}</a>
      <form class="card inline-form" id="details">
        <input name="name" value="${esc(data.name)}" maxlength="80" required aria-label="${tr("Project name","اسم المشروع")}" />
        <input name="description" value="${esc(data.description)}" maxlength="500" aria-label="${tr("Description","الوصف")}" />
        <button class="button">${tr("Save","حفظ")}</button>
        <button type="button" class="button danger" id="remove">${tr("Delete project","حذف المشروع")}</button>
      </form>
      <div class="actions">
        <label class="button primary">${icon("export")}${tr("Upload file","رفع ملف")}<input type="file" id="upload" class="hidden" /></label>
        <form class="inline-form" id="new-file"><input name="name" placeholder="notes.md" maxlength="120" required aria-label="${tr("New file name","اسم الملف الجديد")}" /><button class="button">${icon("plus")}${tr("New text file","ملف نصي جديد")}</button></form>
      </div>
      ${data.files.length ? fileRows(data.files,false) : empty(tr("This project has no files.","لا توجد ملفات في هذا المشروع."))}`;
    const details = view.querySelector("#details");
    details.onsubmit = (event) => {
      event.preventDefault();
      run(details,async () => {
        await api(`/api/projects/${data.id}`,{method:"PUT",body:Object.fromEntries(new FormData(details))});
        toast(tr("Saved","تم الحفظ"));
      });
    };
    view.querySelector("#remove").onclick = (event) => run(event.currentTarget,async () => {
      if (!confirm(tr("Delete this project and all its files?","حذف المشروع وكل ملفاته؟"))) return;
      await api(`/api/projects/${data.id}`,{method:"DELETE"});
      location.hash = "#/projects";
    });
    view.querySelector("#upload").onchange = (event) => run(view,async () => {
      const form = new FormData();
      form.append("file",event.target.files[0]);
      event.target.value = "";
      await api(`/api/projects/${data.id}/files`,{method:"POST",body:form});
      toast(tr("File uploaded","تم رفع الملف"));
      reload();
    });
    const newFile = view.querySelector("#new-file");
    newFile.onsubmit = (event) => {
      event.preventDefault();
      run(newFile,async () => {
        const file = await api(`/api/projects/${data.id}/files`,{method:"POST",body:{name:new FormData(newFile).get("name"),content:""}});
        location.hash = `#/files/${file.id}`;
      });
    };
    bindFileRows(view,reload);
  });
}

export function files(view,id) {
  if (id) return editor(view,id);
  load(view,() => api("/api/files"),(data) => {
    view.innerHTML = `<article class="card"><h3>${tr("Storage","المساحة")}: ${bytes(data.used)} / ${bytes(data.limit)}</h3><progress max="${data.limit}" value="${data.used}"></progress>
      <small>${tr("Up to 2 MB per file","حتى 2 م.ب للملف")} · ${data.types.join(" ")}</small></article>
      ${data.files.length ? fileRows(data.files,true) : empty(tr("No files yet. Add them inside a project.","لا توجد ملفات بعد. أضفها داخل مشروع."))}`;
    bindFileRows(view,() => files(view));
  });
}

function editor(view,id) {
  load(view,() => api(`/api/files/${encodeURIComponent(id)}`),(file) => {
    view.innerHTML = `
      <a class="back" href="#/projects/${file.project_id}">${tr("Back to project","العودة للمشروع")}</a>
      <form class="card editor" id="edit">
        <input name="name" value="${esc(file.name)}" maxlength="120" required aria-label="${tr("File name","اسم الملف")}" />
        ${file.content === null ? `<p class="note">${tr("This file type cannot be edited here. You can rename or download it.","لا يمكن تعديل هذا النوع هنا. يمكنك إعادة تسميته أو تنزيله.")} · ${esc(file.mime)} · ${bytes(file.size)}</p>`
          : `<textarea name="content" dir="ltr" spellcheck="false" aria-label="${tr("Content","المحتوى")}"></textarea>`}
        <div class="actions"><button class="button primary">${tr("Save","حفظ")}</button><button type="button" class="button" id="get">${icon("download")}${tr("Download","تنزيل")}</button></div>
      </form>`;
    const form = view.querySelector("#edit");
    if (file.content !== null) form.elements.content.value = file.content;
    form.onsubmit = (event) => {
      event.preventDefault();
      run(form,async () => {
        await api(`/api/files/${file.id}`,{method:"PUT",body:Object.fromEntries(new FormData(form))});
        toast(tr("Saved","تم الحفظ"));
      });
    };
    view.querySelector("#get").onclick = (event) => run(event.currentTarget,() => download(`/api/files/${file.id}/download`,file.name));
  });
}

export function history(view) {
  load(view,() => api("/api/conversations"),(items) => {
    view.innerHTML = `
      <div class="actions"><input id="filter" type="search" placeholder="${tr("Search conversations","ابحث في المحادثات")}" /><button class="button" id="export">${icon("export")}${tr("Export all my data","تصدير كل بياناتي")}</button></div>
      ${items.length ? `<ul class="rows card">${items.map((item) => `<li>
        <button class="link" data-open="${item.id}">${icon("chat")}<div><b dir="auto">${esc(item.title)}</b><small>${date(item.created_at)}</small></div></button>
        <span><button class="icon-button" data-export="${item.id}" aria-label="${tr("Export","تصدير")}">${icon("download")}</button>
        <button class="icon-button danger" data-delete="${item.id}" aria-label="${tr("Delete","حذف")}">${icon("trash")}</button></span></li>`).join("")}</ul>`
        : empty(tr("No conversations yet.","لا توجد محادثات بعد."))}`;
    view.querySelector("#export").onclick = (event) => run(event.currentTarget,() => download("/api/me/export","zyvora-ai-export.json"));
    view.querySelector("#filter").oninput = (event) => view.querySelectorAll(".rows li").forEach((row) => {
      row.classList.toggle("hidden",!row.querySelector("b").textContent.toLowerCase().includes(event.target.value.toLowerCase()));
    });
    view.querySelectorAll("[data-open]").forEach((button) => button.onclick = () => run(button,async () => {
      await openConversation(button.dataset.open);
      location.hash = "#/workspace";
    }));
    view.querySelectorAll("[data-export]").forEach((button) => button.onclick = () => run(button,async () => {
      exportConversation(button.closest("li").querySelector("b").textContent,await api(`/api/conversations/${button.dataset.export}`));
    }));
    view.querySelectorAll("[data-delete]").forEach((button) => button.onclick = () => run(button,async () => {
      if (!confirm(tr("Delete this conversation?","هل تريد حذف هذه المحادثة؟"))) return;
      await api(`/api/conversations/${button.dataset.delete}`,{method:"DELETE"});
      history(view);
    }));
  });
}

export function devtools(view) {
  const base64 = (text) => btoa(String.fromCharCode(...new TextEncoder().encode(text)));
  const actions = {
    [tr("Format JSON","تنسيق JSON")]:(text) => JSON.stringify(JSON.parse(text),null,2),
    "Base64 ↑":base64,
    "Base64 ↓":(text) => new TextDecoder().decode(Uint8Array.from(atob(text.trim()),(c) => c.charCodeAt(0))),
    "URL ↑":encodeURIComponent,
    "URL ↓":decodeURIComponent,
    "SHA-256":async (text) => [...new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2,"0")).join(""),
    "UUID":() => crypto.randomUUID(),
    [tr("Timestamp","الطابع الزمني")]:(text) => text.trim() ? new Date(Number(text) * (text.trim().length > 10 ? 1 : 1000)).toISOString() : String(Math.floor(Date.now() / 1000)),
  };
  view.innerHTML = `<article class="card editor"><textarea id="input" dir="ltr" spellcheck="false" placeholder="${tr("Input","المدخلات")}"></textarea>
    <div class="actions">${Object.keys(actions).map((name) => `<button class="button">${name}</button>`).join("")}</div>
    <textarea id="output" dir="ltr" readonly placeholder="${tr("Result","النتيجة")}"></textarea>
    <small>${tr("Everything here runs on your device.","كل شيء هنا يعمل على جهازك.")}</small></article>`;
  view.querySelectorAll(".actions button").forEach((button) => button.onclick = async () => {
    try {
      view.querySelector("#output").value = await actions[button.textContent](view.querySelector("#input").value);
    } catch {
      view.querySelector("#output").value = "";
      toast(tr("The input is not valid for this action.","المدخلات غير صالحة لهذه العملية."),"error");
    }
  });
}
