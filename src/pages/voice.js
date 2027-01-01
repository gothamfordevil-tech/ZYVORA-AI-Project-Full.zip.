// The voice assistant screen.
import { tr, toast } from "../lib/core.js";
import { icon } from "../lib/icons.js";
import { createVoice } from "../lib/voice.js";

let voice = null;

export function stopVoice() {
  voice?.stop();
  voice = null;
}

export function voicePage(view) {
  stopVoice();
  const labels = () => ({
    idle:tr("Tap to start talking","اضغط لتبدأ الحديث"),
    connecting:tr("Connecting…","جارٍ الاتصال…"),
    reconnecting:tr("Reconnecting…","جارٍ إعادة الاتصال…"),
    listening:tr("Listening…","جارٍ الاستماع…"),
    speaking:tr("Speaking… you can interrupt","يتكلم… تستطيع مقاطعته"),
    paused:tr("Paused","متوقف مؤقتاً"),
  });
  view.innerHTML = `
    <p class="voice-state" aria-live="polite">${labels().idle}</p>
    <div class="voice-art" data-state="idle"><img class="orb" src="/brand/ref/orb.webp" alt="" /><img class="waves" src="/brand/ref/waves.webp" alt="" /></div>
    <div class="voice-bar card">
      <button id="mute">${icon("mute")}<span>${tr("Mute","كتم الصوت")}</span></button>
      <button id="talk" class="talk">${icon("wave")}<span>${tr("Start","ابدأ")}</span></button>
      <button id="end">${icon("close")}<span>${tr("End","إنهاء")}</span></button>
    </div>
    <p class="credit">Powered by Mustafa Developer</p>`;
  const $ = (selector) => view.querySelector(selector);
  const setState = (state) => {
    $(".voice-state").textContent = labels()[state];
    $(".voice-art").dataset.state = state;
    $("#talk span").textContent = state === "idle" ? tr("Start","ابدأ") : state === "paused" ? tr("Resume","استئناف") : tr("Tap to pause","اضغط للإيقاف المؤقت");
  };
  const end = () => { stopVoice(); setState("idle"); };
  $("#talk").onclick = () => {
    if (voice) return void voice.togglePause();
    $("#mute").classList.remove("on");
    voice = createVoice({
      onState:setState,
      onError:(error) => { end(); toast(error.message,"error"); },
      // Live voice is audio only: transcripts are not shown.
      onText:() => {},
    });
    voice.start();
  };
  $("#mute").onclick = () => { if (voice) $("#mute").classList.toggle("on",voice.toggleMute()); };
  $("#end").onclick = () => { end(); location.hash = "#/dashboard"; };
  $("#talk").click();
}
