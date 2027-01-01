// Sign-in, profile, settings and the security center.
import { state, tr, api, esc, load, empty, date, run, toast, setSession, actionNames, apiBase, isNative } from "../lib/core.js";
import { resetWorkspace } from "./workspace.js";
import { supportLink } from "../lib/support.js";
import { speechPrefs, speak } from "../lib/speech.js";

const serverForm = () => !isNative ? "" : `<form class="card inline-form" id="server">
  <input name="server" type="url" dir="ltr" pattern="https://.+" placeholder="https://your-app.up.railway.app" value="${esc(apiBase())}" required aria-label="${tr("Server address","عنوان الخادم")}" />
  <button class="button">${tr("Save server address","حفظ عنوان الخادم")}</button></form>`;

function bindServer(view) {
  const form = view.querySelector("#server");
  if (!form) return;
  form.onsubmit = (event) => {
    event.preventDefault();
    const next = form.elements.server.value.replace(/\/$/,"");
    // A token is never sent to a different server.
    if (next !== apiBase()) setSession("");
    localStorage.setItem("kf-server",next);
    toast(tr("Saved","تم الحفظ"));
  };
}

export function auth(view,register) {
  view.innerHTML = `<div class="auth">
    <form class="card" id="auth">
      <img src="/brand/titan.svg" alt="ZYVORA AI" />
      <h2>${register ? tr("Create account","إنشاء حساب") : tr("Sign in","تسجيل الدخول")}</h2>
      ${register ? `<input name="name" placeholder="${tr("Name","الاسم")}" minlength="2" maxlength="80" autocomplete="name" required />` : ""}
      <input name="email" type="email" placeholder="${tr("Email","البريد الإلكتروني")}" autocomplete="email" required />
      <input name="password" type="password" placeholder="${tr("Password","كلمة المرور")}" ${register ? 'minlength="8" autocomplete="new-password"' : 'autocomplete="current-password"'} required />
      <button class="button primary">${register ? tr("Create account","إنشاء حساب") : tr("Sign in","تسجيل الدخول")}</button>
      <button type="button" class="button" id="guest">${tr("Continue as guest","المتابعة كضيف")}</button>
      <a href="#/${register ? "login" : "register"}">${register ? tr("I already have an account","لدي حساب") : tr("Create a new account","إنشاء حساب جديد")}</a>
    </form>${supportLink("button")}${serverForm()}</div>`;
  const form = view.querySelector("#auth");
  const enter = (path,body) => async () => {
    const data = await api(path,{method:"POST",body});
    resetWorkspace();
    setSession(data.token,data.user);
    location.hash = "#/dashboard";
  };
  form.onsubmit = (event) => {
    event.preventDefault();
    run(form,enter(`/api/auth/${register ? "register" : "login"}`,Object.fromEntries(new FormData(form))));
  };
  view.querySelector("#guest").onclick = (event) => run(event.currentTarget,enter("/api/auth/guest",{}));
  bindServer(view);
}

export function signOut() {
  if (!confirm(tr("Sign out of this account?","هل تريد تسجيل الخروج؟"))) return;
  resetWorkspace();
  setSession("");
  location.hash = "#/login";
}

export function profile(view) {
  const me = state.account;
  const roles = {guest:tr("Guest","ضيف"),user:tr("User","مستخدم"),developer:tr("Developer","مطور"),admin:tr("Admin","مشرف"),owner:tr("Owner","المالك")};
  view.innerHTML = `<article class="card profile"><div class="avatar">${esc(me.name.slice(0,1).toUpperCase())}</div>
      <div><h3 dir="auto">${esc(me.name)}</h3><p>${me.role === "guest" ? "" : esc(me.email)}</p><span class="pill info">${roles[me.role]}</span></div></article>
    ${me.role === "guest" ? `<p class="note">${tr("Create an account to keep your work across devices.","أنشئ حساباً للاحتفاظ بعملك على كل أجهزتك.")}</p><a class="button primary" href="#/register">${tr("Create account","إنشاء حساب")}</a>` : ""}
    <form class="card inline-form" id="name"><input name="name" value="${esc(me.name)}" minlength="2" maxlength="80" required aria-label="${tr("Name","الاسم")}" /><button class="button">${tr("Save name","حفظ الاسم")}</button></form>
    <button class="button danger" id="logout">${tr("Sign out","تسجيل الخروج")}</button>`;
  const form = view.querySelector("#name");
  form.onsubmit = (event) => {
    event.preventDefault();
    run(form,async () => {
      state.account = await api("/api/me",{method:"PATCH",body:Object.fromEntries(new FormData(form))});
      toast(tr("Saved","تم الحفظ"));
      profile(view);
    });
  };
  view.querySelector("#logout").onclick = signOut;
}

export function applyPreferences() {
  document.documentElement.dataset.motion = localStorage.getItem("kf-motion") || "on";
  document.documentElement.dataset.text = localStorage.getItem("kf-text") || "normal";
}

export function settings(view,_id,redraw) {
  const pick = (name,label,value,options) => `<label class="select"><span>${label}</span><select name="${name}">${options.map(([key,text]) => `<option value="${key}" ${key === value ? "selected" : ""}>${text}</option>`).join("")}</select></label>`;
  view.innerHTML = `<form class="card settings" id="prefs">
      <h3>${tr("Interface","الواجهة")}</h3>
      ${pick("language",tr("Language","اللغة"),state.language,[["ar","العربية"],["en","English"]])}
      ${pick("kf-text",tr("Text size","حجم الخط"),localStorage.getItem("kf-text") || "normal",[["normal",tr("Normal","عادي")],["large",tr("Large","كبير")]])}
      ${pick("kf-motion",tr("Animations","الحركة"),localStorage.getItem("kf-motion") || "on",[["on",tr("On","مفعّلة")],["off",tr("Off","متوقفة")]])}
    </form>
    <form class="card settings" id="speech">
      <h3>${tr("Reading aloud","القراءة الصوتية")}</h3>
      ${pick("kf-tts-engine",tr("Voice source","مصدر الصوت"),speechPrefs().engine,[["auto",tr("Device voice when available","صوت الجهاز إن وجد")],["server",tr("Gemini voice","صوت Gemini")]])}
      ${pick("kf-tts-language",tr("Language","اللغة"),speechPrefs().language,[["auto",tr("Automatic","تلقائي")],["ar","العربية"],["en","English"]])}
      ${pick("kf-tts-voice",tr("Gemini voice","صوت Gemini"),speechPrefs().serverVoice,["Kore","Puck","Charon","Aoede","Fenrir","Leda"].map((name) => [name,name]))}
      ${pick("kf-tts-device",tr("Device voice","صوت الجهاز"),speechPrefs().deviceVoice,[["",tr("Default","الافتراضي")],...(window.speechSynthesis?.getVoices() || []).filter((voice) => /^(ar|en)/.test(voice.lang)).map((voice) => [esc(voice.name),esc(`${voice.name} (${voice.lang})`)])])}
      <button type="button" class="button" id="try-voice">${tr("Try the voice","جرّب الصوت")}</button>
    </form>
    <div class="grid tools">
      ${[["#/profile",tr("Account","الحساب")],["#/security",tr("Security and privacy","الأمان والخصوصية")],["#/notifications",tr("Notifications","الإشعارات")],["#/status",tr("AI and integrations","الذكاء والتكاملات")],["#/files",tr("Files","الملفات")],["#/overview",tr("Statistics","الإحصائيات")],["#/usage",tr("Usage & Limits","الاستخدام والحدود")],["#/help",tr("Help Center","المساعدة")],["#/about",tr("About","حول التطبيق")],...(state.account.role === "owner" ? [["#/admin",tr("System settings","إعدادات النظام")]] : [])]
        .map(([href,label]) => `<a class="card tool" href="${href}"><strong>${label}</strong></a>`).join("")}
    </div>${supportLink("button primary")}${serverForm()}`;
  view.querySelector("#speech").onchange = (event) => localStorage.setItem(event.target.name,event.target.value);
  view.querySelector("#try-voice").onclick = (event) => run(event.currentTarget,() => speak(tr("Hello, this is ZYVORA AI.","مرحباً، أنا ZYVORA AI."),() => {}));
  view.querySelector("#prefs").onchange = (event) => {
    const {name,value} = event.target;
    if (name === "language") {
      state.language = value;
      localStorage.setItem("kf-language",value);
      return redraw();
    }
    localStorage.setItem(name,value);
    applyPreferences();
  };
  bindServer(view);
}

export function security(view) {
  load(view,() => api("/api/me/activity"),(items) => {
    view.innerHTML = `
      ${state.account.role === "guest" ? "" : `<form class="card settings" id="password"><h3>${tr("Change password","تغيير كلمة المرور")}</h3>
        <input name="currentPassword" type="password" placeholder="${tr("Current password","كلمة المرور الحالية")}" autocomplete="current-password" required />
        <input name="newPassword" type="password" placeholder="${tr("New password (8+ characters)","كلمة المرور الجديدة (8 أحرف على الأقل)")}" minlength="8" autocomplete="new-password" required />
        <button class="button primary">${tr("Change password","تغيير كلمة المرور")}</button></form>`}
      <article class="card"><h3>${tr("Sessions","الجلسات")}</h3><p>${tr("Sign out every other device that uses this account.","أنهِ جلسات كل الأجهزة الأخرى على هذا الحساب.")}</p><button class="button" id="revoke">${tr("Sign out other devices","إنهاء الجلسات الأخرى")}</button></article>
      <article class="card"><h3>${tr("Your security log","سجل الأمان الخاص بك")}</h3>${items.length ? `<ul class="rows scroll">${items.map((row) => `<li><b>${esc(actionNames()[row.action] || row.action)}</b><small>${date(row.created_at)}</small></li>`).join("")}</ul>` : empty("—")}</article>`;
    const form = view.querySelector("#password");
    if (form) form.onsubmit = (event) => {
      event.preventDefault();
      run(form,async () => {
        const data = await api("/api/me/password",{method:"POST",body:Object.fromEntries(new FormData(form))});
        setSession(data.token,state.account);
        form.reset();
        toast(tr("Password changed. Other devices were signed out.","تم تغيير كلمة المرور وإنهاء الجلسات الأخرى."));
      });
    };
    view.querySelector("#revoke").onclick = (event) => run(event.currentTarget,async () => {
      const data = await api("/api/me/sessions/revoke",{method:"POST",body:{}});
      setSession(data.token,state.account);
      toast(tr("Other sessions were signed out.","تم إنهاء الجلسات الأخرى."));
    });
  });
}
