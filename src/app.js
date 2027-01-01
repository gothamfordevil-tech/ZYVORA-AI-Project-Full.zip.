import "./styles.css";
import { state, tr, api, setSession, esc, empty, loading } from "./lib/core.js";
import { icon } from "./lib/icons.js";
import { mountWorkspace, setMode, cancelDictation } from "./pages/workspace.js";
import { stopSpeaking } from "./lib/speech.js";
import { developer } from "./pages/developer.js";
import { supportLink } from "./lib/support.js";
import { dashboard, tools, notifications, usage, status, help, about } from "./pages/overview.js";
import { projects, files, history, devtools } from "./pages/library.js";
import { home } from "./pages/home.js";
import { auth, profile, settings, security, signOut, applyPreferences } from "./pages/account.js";
import { voicePage, stopVoice } from "./pages/voice.js";
import { admin } from "./pages/admin.js";

const pages = () => ({
  dashboard:[home,"dashboard",tr("Home","الرئيسية")],
  overview:[dashboard,"chart",tr("Statistics","الإحصائيات")],
  workspace:[(view,mode) => { if (mode) setMode(mode); mountWorkspace(view); },"spark",tr("AI Workspace","مساحة الذكاء")],
  tools:[tools,"tools",tr("Tools Center","مركز الأدوات")],
  voice:[voicePage,"mic",tr("Voice Assistant","المساعد الصوتي")],
  projects:[projects,"folder",tr("Projects","المشاريع")],
  files:[files,"file",tr("Files","الملفات")],
  history:[history,"history",tr("History","السجل")],
  notifications:[notifications,"bell",tr("Notifications","التنبيهات")],
  usage:[usage,"gauge",tr("Usage & Limits","الاستخدام والحدود")],
  profile:[profile,"user",tr("Profile","الملف الشخصي")],
  settings:[settings,"settings",tr("Settings","الإعدادات")],
  security:[security,"shield",tr("Security Center","مركز الأمان")],
  help:[help,"help",tr("Help Center","المساعدة")],
  admin:[admin,"admin",tr("Admin","الإدارة")],
  status:[status,"pulse",tr("System Status","حالة النظام")],
  about:[about,"info",tr("About","حول التطبيق")],
  devtools:[devtools,"wrench",tr("Developer Utilities","أدوات المطور")],
  developer:[developer,"pulse",tr("Developer Dashboard","لوحة المطورين")],
});

// Only these appear in the side menu; the rest are reached from Settings.
const menuPages = ["dashboard","workspace","voice","projects","history","settings","developer","admin"];

const app = document.querySelector("#app");
const route = () => location.hash.replace(/^#\//,"").split("/");

function shell() {
  const staff = ["owner","admin"].includes(state.account.role);
  app.innerHTML = `
    <div class="shell" data-language="${state.language}">
      <aside class="sidebar" id="sidebar">
        <a class="brand" href="#/dashboard"><img src="/brand/logo.svg" alt="" /><div><b class="titan-brand-title">ZYVORA <span>AI</span></b><small>AI</small></div></a>
        <nav aria-label="${tr("Main","الرئيسية")}">${Object.entries(pages()).filter(([id]) => menuPages.includes(id) && (id !== "admin" || staff) && (id !== "developer" || ["owner","developer"].includes(state.account.role)))
          .map(([id,[,name,label]]) => `<a href="#/${id}" data-page="${id}">${icon(name)}<span>${label}</span></a>`).join("")}</nav>
        ${supportLink("ghost")}
        <button class="ghost" id="logout">${icon("logout")}${tr("Sign out","تسجيل الخروج")}</button>
      </aside>
      <button class="backdrop" id="backdrop" aria-label="${tr("Close menu","إغلاق القائمة")}"></button>
      <main class="main">
        <header class="topbar">
          <button class="icon-button" id="menu" aria-label="${tr("Menu","القائمة")}">${icon("menu")}</button>
          <h1 id="title"></h1>
          <button class="button" id="language">${state.language === "en" ? "العربية" : "English"}</button>
          <a class="icon-button" href="#/notifications" aria-label="${tr("Notifications","التنبيهات")}">${icon("bell")}<i id="dot" class="hidden"></i></a>
          <a class="avatar" href="#/profile" aria-label="${tr("Profile","الملف الشخصي")}">${esc(state.account.name.slice(0,1).toUpperCase())}</a>
        </header>
        <div class="content" id="content"></div>
      </main>
    </div>`;
  const sidebar = app.querySelector("#sidebar");
  app.querySelector("#menu").onclick = () => sidebar.classList.toggle("open");
  app.querySelector("#backdrop").onclick = () => sidebar.classList.remove("open");
  app.querySelector("#logout").onclick = signOut;
  app.querySelector("#language").onclick = () => {
    state.language = state.language === "en" ? "ar" : "en";
    localStorage.setItem("kf-language",state.language);
    render();
  };
  api("/api/notifications").then((items) => app.querySelector("#dot")?.classList.toggle("hidden",!items.length)).catch(() => {});
}

async function render() {
  document.documentElement.lang = state.language;
  document.documentElement.dir = state.language === "ar" ? "rtl" : "ltr";
  let [page,id] = route();
  if (page !== "voice") stopVoice();
  stopSpeaking();
  cancelDictation();
  if (!state.token) {
    stopVoice();
    app.innerHTML = `<div id="content" class="content"><div></div></div>`;
    auth(app.querySelector("#content > div"),page === "register");
    return;
  }
  if (!state.account) {
    app.innerHTML = loading();
    try {
      state.account = await api("/api/me");
    } catch (error) {
      if (!state.token) return;
      app.innerHTML = `${empty(error.message,"error")}<div class="actions center"><button class="button primary" id="retry">${tr("Try again","أعد المحاولة")}</button><button class="button" id="leave">${tr("Sign out","تسجيل الخروج")}</button></div>`;
      app.querySelector("#retry").onclick = render;
      app.querySelector("#leave").onclick = () => { setSession(""); location.hash = "#/login"; render(); };
      return;
    }
  }
  if (page === "register" && state.account.role === "guest") {
    app.innerHTML = `<div id="content" class="content"><div></div></div>`;
    return auth(app.querySelector("#content > div"),true);
  }
  if (!Object.hasOwn(pages(),page)) {
    history_replace();
    [page,id] = ["dashboard"];
  }
  if (!app.querySelector(`.shell[data-language="${state.language}"]`)) shell();
  const [draw,,label] = pages()[page];
  app.querySelector("#title").textContent = label;
  document.title = `${label} · ZYVORA AI`;
  app.querySelectorAll("[data-page]").forEach((link) => link.toggleAttribute("aria-current",link.dataset.page === page));
  app.querySelector("#sidebar").classList.remove("open");
  const view = document.createElement("div");
  view.className = `view view-${page}`;
  app.querySelector("#content").replaceChildren(view);
  draw(view,id,render);
}

const history_replace = () => window.history.replaceState(null,"","#/dashboard");

const offline = () => document.querySelector("#offline").classList.toggle("hidden",navigator.onLine);
window.addEventListener("online",offline);
window.addEventListener("offline",offline);
window.addEventListener("hashchange",render);

applyPreferences();
offline();
api("/api/health").then((health) => { state.health = health; }).catch(() => {});
// The welcome screen stays long enough to be read, without delaying a slow start further.
const welcomeShown = new Promise((resolve) => setTimeout(resolve,1600));
Promise.allSettled([render(),welcomeShown]).then(() => document.querySelector("#splash")?.remove());
