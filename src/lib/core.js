// Shared state, translation, API access and small DOM helpers.
export const isNative = Boolean(window.Capacitor?.isNativePlatform?.());

export const state = {
  language:localStorage.getItem("kf-language") || (navigator.language?.startsWith("ar") ? "ar" : "en"),
  token:localStorage.getItem("kf-token") || "",
  account:null,
  health:null,
};

export const tr = (en,ar) => state.language === "ar" ? ar : en;

// The installed app has no web origin of its own, so it needs a server address even when the build sets none.
export const apiBase = () => ((isNative && localStorage.getItem("kf-server")) || import.meta.env.VITE_API_URL || "").replace(/\/$/,"");

export const esc = (value) => String(value ?? "").replace(/[&<>"']/g,(c) => `&#${c.charCodeAt(0)};`);

export function setSession(token,account = null) {
  state.token = token;
  state.account = account;
  if (token) localStorage.setItem("kf-token",token);
  else localStorage.removeItem("kf-token");
}

export const unreachable = () => tr("Could not reach the server. Check your connection.","تعذر الاتصال بالخادم. تحقق من الاتصال.");

export async function request(path,options = {}) {
  const sent = state.token;
  let response;
  try {
    response = await fetch(`${apiBase()}${path}`,{
      ...options,
      headers:{
        ...(options.body instanceof FormData ? {} : {"Content-Type":"application/json"}),
        ...(sent ? {Authorization:`Bearer ${sent}`} : {}),
        ...options.headers,
      },
    });
  } catch {
    throw new Error(unreachable());
  }
  // An expired or revoked session signs the user out instead of failing every request.
  if (response.status === 401 && sent && sent === state.token && !path.startsWith("/api/auth/")) {
    setSession("");
    location.hash = "#/login";
  }
  return response;
}

// JSON call that throws the server's message on failure.
export async function api(path,{method = "GET",body} = {}) {
  const response = await request(path,{method,body:body === undefined || body instanceof FormData ? body : JSON.stringify(body)});
  if (response.status === 204) return null;
  const data = await response.json().catch(() => null);
  if (!response.ok || data === null) throw new Error(data?.error || unreachable());
  return data;
}

export async function download(path,name) {
  if (isNative) return toast(tr("Downloading is available in the web version.","التنزيل متاح في نسخة الويب."),"error");
  const response = await request(path);
  if (!response.ok) return toast((await response.json().catch(() => ({}))).error || unreachable(),"error");
  saveBlob(await response.blob(),name);
}

export function saveBlob(blob,name) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href),10_000);
}

export function toast(message,kind = "success") {
  const element = document.createElement("div");
  element.className = `toast ${kind}`;
  element.setAttribute("role","status");
  element.innerHTML = `<img src="/brand/${kind === "error" ? "error" : "success"}.svg" alt="" /><span></span>`;
  element.querySelector("span").textContent = message;
  document.querySelector("#toasts").append(element);
  setTimeout(() => element.remove(),4500);
}

// Runs an action from a button or form, disabling it and reporting failures.
export async function run(element,action) {
  const button = element?.matches?.("button") ? element : element?.querySelector?.("button[type=submit],button:not([type])");
  if (button) button.disabled = true;
  try {
    await action();
  } catch (error) {
    toast(error.message,"error");
  } finally {
    if (button?.isConnected) button.disabled = false;
  }
}

export const loading = () => `<div class="loading" role="status"><span class="spinner"></span>${tr("Loading…","جارٍ التحميل…")}</div>`;
export const empty = (text,image = "empty") => `<div class="empty"><img src="/brand/${image}.svg" alt="" /><p>${esc(text)}</p></div>`;
export const date = (value) => value ? new Date(`${value.replace(" ","T")}Z`).toLocaleString(state.language === "ar" ? "ar" : "en",{dateStyle:"medium",timeStyle:"short"}) : "—";
export const bytes = (value) => value < 1024 ? `${value} B` : value < 1048576 ? `${(value / 1024).toFixed(1)} KB` : `${(value / 1048576).toFixed(1)} MB`;

// Loads data into a container; a page the user already left is not touched.
export async function load(container,fetcher,draw) {
  container.innerHTML = loading();
  try {
    const data = await fetcher();
    if (container.isConnected) draw(data);
  } catch (error) {
    if (container.isConnected) container.innerHTML = empty(error.message,"error");
  }
}

export const actionNames = () => ({
  "account.registered":tr("Account created","إنشاء حساب"),"account.login":tr("Signed in","تسجيل دخول"),
  "account.guest_created":tr("Guest session","جلسة ضيف"),"account.password_changed":tr("Password changed","تغيير كلمة المرور"),
  "account.sessions_revoked":tr("Other sessions signed out","إنهاء الجلسات الأخرى"),"account.profile_updated":tr("Profile updated","تحديث الملف الشخصي"),
  "ai.chat":tr("AI request","طلب ذكاء اصطناعي"),"file.analyzed":tr("File analyzed","تحليل ملف"),
  "image.generated":tr("Image generated","إنشاء صورة"),"video.started":tr("Video started","بدء فيديو"),"voice.session":tr("Voice session","جلسة صوتية"),
  "project.created":tr("Project created","إنشاء مشروع"),"project.deleted":tr("Project deleted","حذف مشروع"),
  "file.created":tr("File added","إضافة ملف"),"file.updated":tr("File updated","تعديل ملف"),"file.deleted":tr("File deleted","حذف ملف"),
  "user.role_updated":tr("Role changed","تغيير دور"),"user.deleted":tr("User deleted","حذف مستخدم"),
  "system.setting_updated":tr("Setting changed","تغيير إعداد"),"system.announcement_updated":tr("Announcement changed","تغيير الإعلان"),
  "integration.tested":tr("Integration tested","اختبار تكامل"),"developer.permissions_updated":tr("Developer permissions changed","تغيير صلاحيات مطور"),"database.backup_created":tr("Backup created","إنشاء نسخة احتياطية"),
  "database.backup_downloaded":tr("Backup downloaded","تنزيل نسخة احتياطية"),
});
