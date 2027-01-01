// The single home screen: one composer and the main functions.
import { state, tr, esc } from "../lib/core.js";
import { icon } from "../lib/icons.js";
import { draftPrompt } from "./workspace.js";
import { supportLink } from "../lib/support.js";

export function home(view) {
  const tiles = [
    ["#/workspace/chat","chat",tr("Chat","المحادثة"),tr("Ask, write, translate","اسأل واكتب وترجم")],
    ["#/voice","wave",tr("Live voice","الصوت المباشر"),tr("Talk and interrupt","تحدّث وقاطِع")],
    ["#/workspace/image","image",tr("Images","الصور"),tr("Create from a description","أنشئ من وصف")],
    ["#/workspace/analyze","file",tr("Files","الملفات"),tr("PDF, images and code","PDF وصور وكود")],
    ["#/tools","spark",tr("AI tools","أدوات الذكاء"),tr("Coding, summaries, data","برمجة وتلخيص وبيانات")],
    ["#/settings","settings",tr("Settings","الإعدادات"),tr("Account and preferences","الحساب والتفضيلات")],
  ];
  view.innerHTML = `
    <header class="home-head">
      <img src="/brand/logo.svg" alt="" />
      <h2>ZYVORA <span>AI</span></h2>
      <p>${tr("Welcome,","مرحباً،")} <bdi>${esc(state.account.name)}</bdi></p>
    </header>
    <form class="home-ask" id="ask">
      <input name="prompt" maxlength="20000" autocomplete="off" dir="auto" placeholder="${tr("Ask anything…","اسألني أي شيء…")}" aria-label="${tr("Message","الرسالة")}" />
      <button class="icon-button primary" aria-label="${tr("Send","إرسال")}">${icon("send")}</button>
    </form>
    <a class="big-mic" href="#/voice">
      <span>${icon("mic")}</span><b>${tr("Talk with the AI","تحدّث مع الذكاء")}</b>
    </a>
    <div class="home-tiles">${tiles.map(([href,name,title,hint]) => `
      <a class="card home-tile" href="${href}">${icon(name)}<strong>${title}</strong><small>${hint}</small></a>`).join("")}
    </div>
    <button class="home-build" disabled>${icon("code")}<span>${tr("Build an app","إنشاء تطبيق")}</span><small>${tr("Not built yet","قيد البناء")}</small></button>
    ${supportLink("button")}
    <p class="credit">Mustafa Developer</p>`;
  view.querySelector("#ask").onsubmit = (event) => {
    event.preventDefault();
    draftPrompt(event.target.elements.prompt.value);
    location.hash = "#/workspace/chat";
  };
}
