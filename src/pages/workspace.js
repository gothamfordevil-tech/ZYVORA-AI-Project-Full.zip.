// The AI workspace: chat modes, file analysis, images, video and the link to live voice.
// Its element is kept between visits so the open conversation survives navigation.
import { state, tr, api, request, esc, toast, saveBlob, unreachable } from "../lib/core.js";
import { icon } from "../lib/icons.js";
import { Share } from "@capacitor/share";
import { markdown, plainText } from "../lib/markdown.js";
import { speak, stopSpeaking } from "../lib/speech.js";
import { startRecording } from "../lib/dictation.js";

export const modes = () => [
  ["chat","chat",tr("AI Chat","محادثة الذكاء"),tr("Ask anything","اسأل أي شيء")],
  ["people","search",tr("People Search","البحث عن أشخاص"),tr("Public figures and verified sources","الشخصيات العامة والمصادر الموثوقة")],
  ["writing","pen",tr("Writing","كتابة"),tr("Draft and improve text","صياغة وتحسين النصوص")],
  ["coding","code",tr("Code Assistant","مساعد البرمجة"),tr("Write and debug code","كتابة الكود وتصحيحه")],
  ["review","review",tr("Code Analysis","تحليل الكود"),tr("Find bugs and risks","كشف الأخطاء والمخاطر")],
  ["translate","translate",tr("Translation","ترجمة"),tr("Arabic and English","العربية والإنجليزية")],
  ["summarize","list",tr("Summarize","تلخيص"),tr("Key points of a text","النقاط الأساسية للنص")],
  ["data","chart",tr("Data Analysis","تحليل البيانات"),tr("Patterns in tables and CSV","أنماط الجداول و CSV")],
  ["math","math",tr("Math & School","رياضيات ومدرسة"),tr("Step-by-step tutoring","شرح خطوة بخطوة")],
  ["analyze","search",tr("File Analysis","تحليل الملفات"),tr("Images, PDF and documents","صور و PDF ومستندات")],
  ["image","image",tr("Image Studio","استوديو الصور"),tr("Generate images","إنشاء صور")],
  ["video","video",tr("Video Studio","استوديو الفيديو"),tr("Generate videos","إنشاء فيديو")],
];

const hints = () => ({
  chat:tr("Ask anything…","اسألني أي شيء…"),
  people:tr("Search for a public person or character. Use a full name and avoid face identification.","ابحث عن شخص أو شخصية عامة، واستخدم الاسم الكامل وتجنب تحديد الهوية بالوجه."),
  writing:tr("Paste or describe what you want to write.","الصق أو صف ما تريد كتابته."),
  coding:tr("Describe the code task.","صف المهمة البرمجية."),
  review:tr("Paste the code to review.","الصق الكود المراد مراجعته."),
  translate:tr("Enter the text to translate.","أدخل النص المراد ترجمته."),
  summarize:tr("Paste the text to summarize, or attach a file.","الصق النص المراد تلخيصه أو أرفق ملفاً."),
  data:tr("Paste data or attach a CSV file.","الصق البيانات أو أرفق ملف CSV."),
  math:tr("Share a math or school question.","اكتب المسألة أو السؤال الدراسي."),
  analyze:tr("Attach an image, PDF or text file, then say what to analyze.","أرفق صورة أو PDF أو ملفاً نصياً ثم صف المطلوب."),
  image:tr("Describe the image you want.","صف الصورة التي تريد إنشاءها."),
  video:tr("Describe the video you want.","صف الفيديو الذي تريد إنشاءه."),
});

let root = null;
let language = "";
let mode = "chat";
let provider = "";
let conversation = null;
let attachment = null;
let busy = false;
let attachmentPreviewUrl = "";

const $ = (selector) => root.querySelector(selector);

export function resetWorkspace(next = "chat") {
  conversation = null;
  attachment = null;
  mode = next;
  root = null;
}

// Text typed on the home screen, sent as soon as the workspace opens.
let pendingDraft = "";
export function draftPrompt(text) { pendingDraft = text.trim(); }

export function setMode(next) {
  if (modes().some(([id]) => id === next)) mode = next;
  if (root) applyMode();
}

export function mountWorkspace(view) {
  if (!root || language !== state.language) build();
  view.append(root);
  applyMode();
  if (pendingDraft) { $("#prompt").value = pendingDraft; pendingDraft = ""; send(); }
  loadProviders();
}

function build() {
  const previous = root ? [...$("#messages").children] : [];
  const draft = root ? $("#prompt").value : "";
  language = state.language;
  root = document.createElement("section");
  root.className = "chat";
  root.innerHTML = `
    <div class="chat-bar">
      <label class="select"><span>${tr("Tool","الأداة")}</span><select id="mode">${modes().map(([id,,name]) => `<option value="${id}">${name}</option>`).join("")}</select></label>
      <label class="select"><span>${tr("Model","النموذج")}</span><select id="provider"><option value="">${tr("Automatic","تلقائي")}</option></select></label>
      <button class="ghost" id="new-chat">${icon("plus")}${tr("New chat","محادثة جديدة")}</button>
    </div>
    <div class="messages" id="messages" aria-live="polite"></div>
    <div class="welcome" id="welcome">
      <img src="/brand/logo.svg" alt="" />
      <h2>${tr("What can I help you build?","ماذا يمكنني أن أساعدك في بنائه؟")}</h2>
      <p id="hint"></p>
    </div>
    <div class="composer-wrap">
      <div class="dictation-state" id="dictation-state" role="status"></div>
      <div class="attachment" id="attachment"></div>
      <div class="composer">
        <button class="icon-button" id="attach-file" title="${tr("Choose file","اختيار ملف")}" aria-label="${tr("Choose file","اختيار ملف")}">${icon("clip")}</button>
        <button class="icon-button" id="attach-image" title="${tr("Choose image","اختيار صورة")}" aria-label="${tr("Choose image","اختيار صورة")}">${icon("image")}</button>
        <button class="icon-button" id="attach-camera" title="${tr("Take photo","التقاط صورة")}" aria-label="${tr("Take photo","التقاط صورة")}">${icon("mic")}</button>
        <textarea id="prompt" rows="1" maxlength="20000"></textarea>
        <button class="icon-button" id="dictate" title="${tr("Speak to type","تحدّث للكتابة")}" aria-label="${tr("Speak to type","تحدّث للكتابة")}">${icon("mic")}</button>
        <button class="icon-button primary" id="send" title="${tr("Send","إرسال")}" aria-label="${tr("Send","إرسال")}">${icon("send")}</button>
      </div>
      <input type="file" id="file" class="hidden" accept=".pdf,.txt,.md,.csv,.json,.js,.ts,.html,.css,.xml,.yaml,.yml" />
      <input type="file" id="image-file" class="hidden" accept="image/png,image/jpeg,image/webp,image/heic" />
      <input type="file" id="camera-file" class="hidden" accept="image/*" capture="environment" />
    </div>`;
  if (previous.length) {
    $("#messages").append(...previous);
    $("#welcome").classList.add("hidden");
  }
  $("#prompt").value = draft;
  showAttachment();
  $("#mode").onchange = (event) => setMode(event.target.value);
  $("#provider").onchange = (event) => { provider = event.target.value; };
  $("#new-chat").onclick = () => { stopSpeaking(); conversation = null; attachment = null; $("#messages").innerHTML = ""; $("#welcome").classList.remove("hidden"); $("#prompt").value = ""; showAttachment(); };
  $("#send").onclick = send;
  $("#prompt").onkeydown = (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) { event.preventDefault(); send(); }
  };
  $("#attach-file").onclick = () => $("#file").click();
  $("#attach-image").onclick = () => $("#image-file").click();
  $("#attach-camera").onclick = () => $("#camera-file").click();
  $("#file").onchange = (event) => { attachment = event.target.files[0] || null; event.target.value = ""; showAttachment(); };
  $("#image-file").onchange = (event) => { attachment = event.target.files[0] || null; event.target.value = ""; showAttachment(); };
  $("#camera-file").onchange = (event) => { attachment = event.target.files[0] || null; event.target.value = ""; showAttachment(); };
  $("#dictate").onclick = dictate;
}

function applyMode() {
  $("#mode").value = mode;
  $("#prompt").placeholder = hints()[mode];
  $("#hint").textContent = mode === "video" && state.health?.videoAvailable === false
    ? tr("Video generation is unavailable: OpenAI retired its video service and no compatible provider is set.","إنشاء الفيديو غير متاح: أوقفت OpenAI خدمة الفيديو ولا يوجد مزوّد متوافق معدّ.")
    : hints()[mode];
}

async function loadProviders() {
  try {
    const providers = await api("/api/providers");
    $("#provider").innerHTML = `<option value="">${tr("Automatic","تلقائي")}</option>` + providers.map((item) =>
      `<option value="${item.id}" ${item.configured ? "" : "disabled"}>${esc(item.label)} · ${item.configured ? esc(item.model) : tr("no key","بلا مفتاح")}</option>`).join("");
    $("#provider").value = provider;
  } catch { /* the send action reports connection problems */ }
}

function showAttachment() {
  const box = $("#attachment");
  if (attachmentPreviewUrl) URL.revokeObjectURL(attachmentPreviewUrl);
  attachmentPreviewUrl = "";
  if (!attachment) { box.innerHTML = ""; return; }
  const preview = attachment.type?.startsWith("image/")
    ? (() => { attachmentPreviewUrl = URL.createObjectURL(attachment); return `<img class="attachment-preview" src="${attachmentPreviewUrl}" alt="${esc(attachment.name)}" />`; })()
    : "";
  box.innerHTML = `${preview}<span>${icon("file")}${esc(attachment.name)}</span><button aria-label="${tr("Remove file","إزالة الملف")}">×</button>`;
  if (attachment) box.querySelector("button").onclick = () => { attachment = null; showAttachment(); };
}

let recording = null;

export function cancelDictation() {
  recording?.cancel();
  recording = null;
  if (!root) return;
  $("#dictate").classList.remove("recording");
  $("#dictation-state").textContent = "";
}

// Speech becomes text in the box, where the user reads and edits it before sending.
async function dictate() {
  const button = $("#dictate"), status = $("#dictation-state");
  button.disabled = true;
  try {
    if (!recording) {
      stopSpeaking();
      recording = await startRecording(() => dictate());
      button.classList.add("recording");
      status.textContent = tr("Recording… tap the microphone again to finish.","جارٍ التسجيل… اضغط الميكروفون مرة أخرى للإنهاء.");
      return;
    }
    const current = recording;
    recording = null;
    button.classList.remove("recording");
    status.textContent = tr("Turning speech into text…","جارٍ تحويل الكلام إلى نص…");
    const form = new FormData();
    form.append("audio",await current.stop(),"speech.wav");
    const {text} = await api("/api/transcribe",{method:"POST",body:form});
    if (!text) toast(tr("No speech was heard.","لم يُسمع أي كلام."),"error");
    else {
      const box = $("#prompt");
      box.value = box.value.trim() ? `${box.value.trim()} ${text}` : text;
      box.focus();
    }
    status.textContent = text ? tr("Check the text, then press send.","راجع النص ثم اضغط إرسال.") : "";
  } catch (error) {
    status.textContent = "";
    toast(error.message,"error");
  } finally {
    button.disabled = false;
  }
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    document.body.append(area);
    area.select();
    const copied = document.execCommand("copy");
    area.remove();
    if (!copied) return toast(tr("Could not copy.","تعذر النسخ."),"error");
  }
  toast(tr("Copied","تم النسخ"));
}

async function shareText(text) {
  try {
    await Share.share({text});
  } catch (error) {
    // Closing the share sheet is not a failure; a browser without one gets a copy instead.
    if (!/cancel|abort/i.test(`${error.name} ${error.message}`)) await copyText(text);
  }
}

// The four tools under every message.
function messageActions(content) {
  const bar = document.createElement("div");
  bar.className = "message-actions";
  const add = (name,label,action) => {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.action = name;
    button.title = label;
    button.innerHTML = `${icon(name)}<span>${label}</span>`;
    button.onclick = () => action(button);
    bar.append(button);
  };
  add("copy",tr("Copy","نسخ"),() => copyText(content));
  add("share",tr("Share","مشاركة"),() => shareText(content));
  add("listen",tr("Listen","استماع"),async (button) => {
    const label = button.querySelector("span");
    if (button.classList.contains("playing")) return stopSpeaking();
    try {
      const reset = () => { button.classList.remove("playing"); label.textContent = tr("Listen","استماع"); };
      const playing = speak(content,reset);
      button.classList.add("playing");
      label.textContent = tr("Stop","إيقاف");
      await playing;
    } catch (error) {
      toast(error.message,"error");
    }
  });
  add("explain",tr("Explain","شرح"),() => {
    if (busy) return toast(tr("Wait for the current reply first.","انتظر الرد الحالي أولاً."),"error");
    send(`${tr("Explain this text in simple words:","اشرح هذا النص بأسلوب بسيط:")}\n\n${plainText(content).slice(0,18000) || content.slice(0,18000)}`);
  });
  return bar;
}

function addMessage(role,content,{actions = true} = {}) {
  $("#welcome").classList.add("hidden");
  const element = document.createElement("div");
  element.className = `message ${role}`;
  const bubble = document.createElement("div");
  bubble.className = "bubble";
  bubble.dir = "auto";
  if (role === "assistant") {
    bubble.classList.add("markdown");
    bubble.innerHTML = markdown(content);
  } else bubble.textContent = content;
  element.append(bubble);
  if (actions && content) element.append(messageActions(content));
  $("#messages").append(element);
  $("#messages").scrollTop = $("#messages").scrollHeight;
  return bubble;
}

function addImage(url) {
  const image = document.createElement("img");
  image.alt = tr("Generated image","صورة مولّدة");
  image.src = url;
  addMessage("assistant","").append(image);
}

// `preset` sends a ready-made text (Explain) and leaves the draft and attachment alone.
async function send(preset) {
  const fixed = typeof preset === "string" ? preset : "";
  if (recording) return;
  const prompt = fixed || $("#prompt").value.trim();
  if (busy || (!prompt && !attachment)) return;
  busy = true;
  $("#send").disabled = true;
  const file = fixed ? null : attachment;
  const current = conversation;
  addMessage("user",prompt || file.name);
  if (!fixed) $("#prompt").value = "";
  $("#dictation-state").textContent = "";
  const pending = addMessage("assistant",tr("Working…","جارٍ العمل…"),{actions:false});
  pending.classList.add("pending");
  try {
    let data;
    if (file) {
      const form = new FormData();
      form.append("file",file);
      form.append("prompt",prompt || tr("Analyze this file in detail.","حلل هذا الملف بالتفصيل."));
      form.append("conversationId",current || "");
      if (provider === "gemini") form.append("provider",provider);
      data = await api("/api/analyze",{method:"POST",body:form});
      if (attachment === file) { attachment = null; showAttachment(); }
    } else {
      const path = fixed ? "/api/chat" : mode === "image" ? "/api/image" : mode === "video" ? "/api/video" : "/api/chat";
      data = await api(path,{method:"POST",body:{prompt,mode:fixed ? "chat" : mode,provider,conversationId:current}});
    }
    // The user may have opened another chat while waiting.
    if (!pending.isConnected) return;
    conversation = data.conversationId || conversation;
    pending.parentElement.remove();
    if (data.imageUrl) addImage(data.imageUrl);
    else {
      const bubble = addMessage("assistant",data.text || data.message);
      if (data.model) {
        const model = document.createElement("small");
        model.textContent = data.model;
        bubble.append(model);
      }
      if (Array.isArray(data.sources) && data.sources.length) {
        const sources = document.createElement("small");
        sources.className = "source-links";
        sources.innerHTML = data.sources.map((source) =>
          `<a href="${esc(source.uri)}" target="_blank" rel="noopener noreferrer">${esc(source.title || source.uri)}</a>`).join(" · ");
        bubble.append(sources);
      }
    }
    if (data.jobId) monitorVideo(data.jobId);
  } catch (error) {
    pending.classList.remove("pending");
    pending.classList.add("failed");
    pending.textContent = error.message;
    if (!fixed && !$("#prompt").value) $("#prompt").value = prompt;
  } finally {
    busy = false;
    if (root) $("#send").disabled = false;
  }
}

async function monitorVideo(jobId) {
  const status = addMessage("assistant",tr("Video generation is processing","جارٍ تجهيز الفيديو"),{actions:false});
  for (let attempt = 0; attempt < 60; attempt++) {
    await new Promise((resolve) => setTimeout(resolve,10_000));
    try {
      const data = await api(`/api/video/${encodeURIComponent(jobId)}`);
      if (data.status === "failed" || data.status === "cancelled") {
        status.textContent = tr("Video generation failed.","فشل إنشاء الفيديو.");
        return;
      }
      if (data.status === "completed" && data.contentUrl) {
        const response = await request(data.contentUrl);
        if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || unreachable());
        const video = document.createElement("video");
        video.controls = true;
        video.src = URL.createObjectURL(await response.blob());
        status.replaceChildren(video);
        return;
      }
      status.textContent = `${tr("Video generation is processing","جارٍ تجهيز الفيديو")}${data.progress ? ` · ${data.progress}%` : ""}`;
    } catch (error) {
      status.textContent = error.message;
      return;
    }
  }
  status.textContent = tr("This is taking longer than expected. Check the conversation again later.","الأمر يستغرق وقتاً أطول من المتوقع. راجع المحادثة لاحقاً.");
}

export async function openConversation(id) {
  const messages = await api(`/api/conversations/${id}`);
  resetWorkspace();
  build();
  conversation = Number(id);
  for (const message of messages) {
    const image = message.role === "assistant" && message.content.match(/^!\[Generated image\]\((https:\/\/\S+|data:image\/[^\s)]+)\)$/);
    if (image) { addImage(image[1]); continue; }
    addMessage(message.role,message.content);
    const job = state.health?.videoAvailable && message.role === "assistant" && message.content.match(/^Video generation job (\S+) started\.$/);
    if (job) monitorVideo(job[1]);
  }
}

export function exportConversation(title,messages) {
  const text = [`# ${title}`,...messages.map((message) => `**${message.role}**\n\n${message.content}`)].join("\n\n");
  saveBlob(new Blob([text],{type:"text/markdown"}),`${title.replace(/[^\p{L}\p{N} _-]/gu,"").trim().slice(0,50) || "conversation"}.md`);
}
