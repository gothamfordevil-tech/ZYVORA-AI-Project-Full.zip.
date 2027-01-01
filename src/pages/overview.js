// Dashboard, tools center, notifications, usage, system status, help and about.
import { state, tr, api, esc, load, empty, date, bytes, actionNames } from "../lib/core.js";
import { icon } from "../lib/icons.js";
import { modes } from "./workspace.js";
import { supportLink } from "../lib/support.js";

const stat = (name,label,value,hint = "") => `<article class="card stat">${icon(name)}<span>${label}</span><strong>${esc(value)}</strong><small>${esc(hint)}</small></article>`;
const pill = (kind,text) => `<span class="pill ${kind}">${esc(text)}</span>`;
export const providerPill = (item) => !item.configured ? pill("warn",tr("Key missing","المفتاح غير موجود"))
  : !item.lastTest ? pill("info",tr("Configured, not tested","مُعدّ ولم يُختبر"))
  : item.lastTest.ok ? pill("ok",tr("Connected","متصل")) : pill("bad",tr("Connection failed","فشل الاتصال"));
const uptime = (seconds) => seconds < 3600 ? `${Math.floor(seconds / 60)} ${tr("min","دقيقة")}` : `${Math.floor(seconds / 3600)} ${tr("h","ساعة")} ${Math.floor(seconds % 3600 / 60)} ${tr("min","دقيقة")}`;

export function dashboard(view) {
  load(view,() => Promise.all([api("/api/dashboard"),api("/api/status"),api("/api/usage"),api("/api/notifications")]),([data,status,usage,notices]) => {
    const week = [...Array(7)].map((_,index) => {
      const day = new Date(Date.now() - (6 - index) * 86400000);
      return {label:day.toLocaleDateString(state.language,{weekday:"short"}),count:data.week.find((row) => row.date === day.toISOString().slice(0,10))?.count || 0};
    });
    const peak = Math.max(1,...week.map((day) => day.count));
    view.innerHTML = `
      <div class="hero">
        <div><h2>${tr("Welcome,","مرحباً،")} ${esc(state.account.name)}</h2><p>${tr("ZYVORA AI · AI","ZYVORA AI · إصدار TITAN")}</p></div>
        <a class="button primary" href="#/workspace">${icon("spark")}${tr("Open AI workspace","افتح مساحة الذكاء")}</a>
      </div>
      ${notices.length ? `<a class="banner" href="#/notifications"><img src="/brand/alert.svg" alt="" />${notices.length} ${tr("alerts need your attention","تنبيهات تحتاج انتباهك")}</a>` : ""}
      <div class="grid stats">
        ${stat("pulse",tr("Server","السيرفر"),tr("Online","يعمل"),`${tr("Up for","منذ")} ${uptime(status.uptimeSeconds)}`)}
        ${stat("shield",tr("Database","قاعدة البيانات"),status.database === "ok" ? tr("Healthy","سليمة") : tr("Problem","مشكلة"),status.persistent ? tr("Persistent storage","تخزين دائم") : tr("Temporary storage","تخزين مؤقت"))}
        ${stat("spark",tr("AI services","خدمات الذكاء"),`${status.providers.filter((item) => item.configured).length}/${status.providers.length}`,tr("configured","مُعدّة"))}
        ${data.users === null ? "" : stat("user",tr("Users","المستخدمون"),data.users)}
        ${stat("folder",tr("Projects","المشاريع"),data.projects,`${data.files} ${tr("files","ملفات")}`)}
        ${stat("chat",tr("Conversations","المحادثات"),data.conversations)}
        ${stat("chart",tr("Operations","العمليات"),data.operations)}
        ${stat("gauge",tr("Left today","المتبقي اليوم"),usage.unlimited ? "∞" : usage.remainingToday,usage.unlimited ? tr("Unlimited","غير محدود") : `${tr("of","من")} ${usage.limit}`)}
      </div>
      <div class="grid two">
        <article class="card"><h3>${tr("Usage, last 7 days","الاستخدام خلال 7 أيام")}</h3>
          ${data.week.some((row) => row.count) ? `<div class="bars">${week.map((day) => `<div title="${day.count}"><i style="height:${day.count / peak * 100}%"></i><small>${esc(day.label)}</small></div>`).join("")}</div>`
            : empty(state.account.role === "owner" ? tr("Owner usage is unlimited and not counted.","استخدام المالك غير محدود ولا يُحتسب.") : tr("No usage yet.","لا يوجد استخدام بعد."))}
        </article>
        <article class="card"><h3>${tr("Integrations","التكاملات")}</h3>
          <ul class="rows">${status.providers.map((item) => `<li><div><b>${esc(item.label)}</b><small>${esc(item.model)}</small></div>${providerPill(item)}</li>`).join("")}</ul>
        </article>
      </div>
      <article class="card"><h3>${tr("Recent activity","آخر الأنشطة")}</h3>
        ${data.activity.length ? `<ul class="rows">${data.activity.map((row) => `<li><b>${esc(actionNames()[row.action] || row.action)}</b><small>${date(row.created_at)}</small></li>`).join("")}</ul>` : empty(tr("Nothing yet.","لا يوجد شيء بعد."))}
      </article>`;
  });
}

export function tools(view) {
  load(view,() => Promise.all([api("/api/providers"),api("/api/health")]),([providers,health]) => {
    state.health = health;
    const ready = (ids) => {
      const usable = providers.filter((item) => ids.includes(item.id) && item.configured);
      if (!usable.length) return ["warn",tr("Needs an API key","يحتاج مفتاح API")];
      return usable.some((item) => item.lastTest?.ok) ? ["ok",tr("Ready","جاهزة")] : ["info",tr("Configured, not tested","مُعدّة ولم تُختبر")];
    };
    const openai = () => health.openAiConfigured ? ["info",tr("Configured","مُعدّة")] : ["warn",tr("Needs OPENAI_API_KEY","تحتاج OPENAI_API_KEY")];
    const local = ["ok",tr("Ready","جاهزة")];
    const list = [
      ...modes().map(([id,name,title,description]) => ({
        href:`#/workspace/${id}`,name,title,description,
        how:id === "analyze" ? tr("Attach a file up to 20 MB and ask.","أرفق ملفاً حتى 20 م.ب ثم اسأل.") : tr("Write your request and send it.","اكتب طلبك وأرسله."),
        status:id === "image" ? openai() : id === "video" ? (health.videoAvailable ? openai() : ["bad",tr("Unavailable: provider retired","غير متاحة: أوقفها المزوّد")]) : ready(["gemini","openai"]),
      })),
      {href:"#/voice",name:"mic",title:tr("Real-time Voice","المحادثة الصوتية"),description:tr("Talk with the assistant","تحدث مع المساعد"),how:tr("Press the microphone and allow access.","اضغط زر الميكروفون واسمح بالوصول."),status:health.geminiConfigured ? ["info",tr("Configured","مُعدّة")] : ["warn",tr("Needs GEMINI_API_KEY","تحتاج GEMINI_API_KEY")]},
      {href:"#/projects",name:"folder",title:tr("Project Workspace","مساحة المشاريع"),description:tr("Projects and file editing","مشاريع وتحرير ملفات"),how:tr("Create a project, then add files.","أنشئ مشروعاً ثم أضف الملفات."),status:local},
      {href:"#/history",name:"export",title:tr("Export Tools","أدوات التصدير"),description:tr("Conversations and account data","المحادثات وبيانات الحساب"),how:tr("Export any conversation from History.","صدّر أي محادثة من السجل."),status:local},
      {href:"#/devtools",name:"wrench",title:tr("Developer Utilities","أدوات المطور"),description:"JSON · Base64 · URL · SHA-256 · UUID",how:tr("Runs on your device; nothing is sent.","تعمل على جهازك ولا يُرسل شيء."),status:local},
      {href:"#/status",name:"pulse",title:tr("System Diagnostics","تشخيص النظام"),description:tr("Server, database and integrations","السيرفر وقاعدة البيانات والتكاملات"),how:tr("Open to see live checks.","افتحها لرؤية الفحوص الحية."),status:local},
    ];
    view.innerHTML = `<div class="grid tools">${list.map((tool) => `
      <a class="card tool" href="${tool.href}">
        <span class="tool-icon">${icon(tool.name)}</span>
        <strong>${tool.title}</strong><p>${tool.description}</p><small>${tool.how}</small>
        ${pill(...tool.status)}
      </a>`).join("")}</div>`;
  });
}

export function notifications(view) {
  const messages = {
    quota_reached:() => tr("You have used all of today's requests.","استهلكت كل طلبات اليوم."),
    quota_near:(item) => `${tr("Requests left today","الطلبات المتبقية اليوم")}: ${item.remaining}`,
    storage_near:() => tr("Your file storage is almost full.","مساحة ملفاتك أوشكت على الامتلاء."),
    no_provider:() => tr("No AI provider key is configured yet, so AI tools cannot answer.","لا يوجد مفتاح لأي مزوّد ذكاء بعد، لذا لن تستجيب أدوات الذكاء."),
    not_persistent:() => tr("No volume is attached: all data is erased on the next deploy.","لا يوجد قرص دائم: ستُمحى كل البيانات عند النشر القادم."),
    announcement:(item) => item.message,
  };
  load(view,() => api("/api/notifications"),(items) => {
    view.innerHTML = items.length ? `<ul class="rows card">${items.map((item) => `<li class="${item.level}"><img src="/brand/alert.svg" alt="" /><b dir="auto">${esc(messages[item.code]?.(item) || item.code)}</b></li>`).join("")}</ul>`
      : empty(tr("No alerts.","لا توجد تنبيهات."),"success");
  });
}

export function usage(view) {
  load(view,() => Promise.all([api("/api/usage"),api("/api/dashboard")]),([data,totals]) => {
    const meter = (label,used,limit,text) => `<article class="card"><h3>${label}</h3><strong class="big">${esc(text)}</strong><progress max="${limit || 1}" value="${used}"></progress></article>`;
    view.innerHTML = `<div class="grid two">
      ${data.unlimited ? meter(tr("AI requests","طلبات الذكاء"),0,1,tr("Unlimited (owner)","غير محدود (المالك)"))
        : meter(tr("Today","اليوم"),data.dailyUsed,data.limit,`${data.dailyUsed} / ${data.limit}`) + meter(tr("This month","هذا الشهر"),data.monthlyUsed,data.monthlyLimit,`${data.monthlyUsed} / ${data.monthlyLimit}`)}
      ${meter(tr("File storage","مساحة الملفات"),totals.storageUsed,totals.storageLimit,`${bytes(totals.storageUsed)} / ${bytes(totals.storageLimit)}`)}
    </div>
    <p class="note">${tr("A failed request is not counted. Limits reset at midnight UTC. There are no paid plans.","الطلب الفاشل لا يُحتسب. تتجدد الحدود منتصف الليل بتوقيت UTC. لا توجد خطط مدفوعة.")}</p>`;
  });
}

export function status(view) {
  load(view,() => api("/api/status"),(data) => {
    view.innerHTML = `<article class="card"><h3>${tr("Live checks","فحوص حية")}</h3><ul class="rows">
      <li><b>${tr("Server","السيرفر")}</b>${pill("ok",`${tr("Online","يعمل")} · ${uptime(data.uptimeSeconds)}`)}</li>
      <li><b>${tr("Database integrity","سلامة قاعدة البيانات")}</b>${data.database === "ok" ? pill("ok",tr("Passed","ناجح")) : pill("bad",data.database)}</li>
      <li><b>${tr("Data storage","تخزين البيانات")}</b>${data.persistent ? pill("ok",tr("Persistent","دائم")) : pill("bad",tr("Erased on redeploy","يُمحى عند إعادة النشر"))}</li>
      ${data.providers.map((item) => `<li><div><b>${esc(item.label)}</b><small>${esc(item.keyName)} · ${esc(item.model)}${item.lastTest ? ` · ${date(item.lastTest.testedAt)} · ${esc(item.lastTest.message)}` : ""}</small></div>${providerPill(item)}</li>`).join("")}
      <li><b>${tr("Version","الإصدار")}</b><span>${esc(data.version)} · Node ${esc(data.node)}</span></li>
    </ul></article>
    <button class="button" id="again">${tr("Check again","أعد الفحص")}</button>`;
    view.querySelector("#again").onclick = () => status(view);
  });
}

export function help(view) {
  const questions = [
    [tr("How do I use a tool?","كيف أستخدم أداة؟"),tr("Open Tools, pick one, write your request and send. Attach a file to analyze it.","افتح الأدوات واختر أداة واكتب طلبك وأرسله. أرفق ملفاً لتحليله.")],
    [tr("Why does a tool say it needs a key?","لماذا تطلب الأداة مفتاحاً؟"),tr("The system owner adds provider keys on the server. Users never enter or see them.","يضيف مالك النظام مفاتيح المزوّدين على السيرفر. المستخدمون لا يُدخلونها ولا يرونها.")],
    [tr("Which files can I keep in a project?","ما الملفات المسموحة في المشاريع؟"),tr("Text and code files, PNG, JPG, GIF, WEBP and PDF, up to 2 MB each. Files are stored and never executed.","ملفات النصوص والكود و PNG و JPG و GIF و WEBP و PDF بحد 2 م.ب للملف. تُخزّن الملفات ولا تُنفّذ أبداً.")],
    [tr("What happens to guest data?","ماذا يحدث لبيانات الضيف؟"),tr("A guest session lives on this device. Signing out loses access to it; create an account to keep your work.","جلسة الضيف مرتبطة بهذا الجهاز. تسجيل الخروج يفقدك الوصول إليها، فأنشئ حساباً للاحتفاظ بعملك.")],
    [tr("How is my privacy handled?","كيف تُعامل خصوصيتي؟"),tr("Prompts and attached files are sent to the AI provider you use. Conversations are stored on this server until you delete them.","تُرسل طلباتك وملفاتك المرفقة إلى مزوّد الذكاء المستخدم. وتُحفظ المحادثات على هذا السيرفر حتى تحذفها.")],
  ];
  view.innerHTML = `<div class="page-art"><img src="/brand/help.svg" alt="" /></div>${questions.map(([question,answer]) => `<details class="card"><summary>${question}</summary><p>${answer}</p></details>`).join("")}
    ${supportLink("button primary")}`;
}

export function about(view) {
  load(view,() => api("/api/status"),(data) => {
    view.innerHTML = `<article class="card about"><img src="/brand/titan.svg" alt="ZYVORA AI" />
      <p>${tr("A bilingual AI workspace for chat, code, files and projects.","مساحة عمل ذكية ثنائية اللغة للمحادثة والبرمجة والملفات والمشاريع.")}</p>
      <p>${tr("Version","الإصدار")} ${esc(data.version)} · ${tr("Developer","المطور")}: Mustafa Developer</p></article>`;
  });
}
