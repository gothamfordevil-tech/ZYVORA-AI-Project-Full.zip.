// Read a message aloud: the device voice when there is one, otherwise the server voice (Android WebView has none).
import { state, request, tr, unreachable } from "./core.js";
import { plainText } from "./markdown.js";

export const speechPrefs = () => ({
  engine:localStorage.getItem("kf-tts-engine") || "auto",
  deviceVoice:localStorage.getItem("kf-tts-device") || "",
  serverVoice:localStorage.getItem("kf-tts-voice") || "Kore",
  language:localStorage.getItem("kf-tts-language") || "auto",
});

let stopCurrent = null;

export function stopSpeaking() {
  stopCurrent?.();
  stopCurrent = null;
}

const languageOf = (text,preferred) => preferred !== "auto" ? preferred : /[\u0600-\u06ff]/.test(text) ? "ar" : "en";

function deviceVoiceFor(language,name) {
  const voices = window.speechSynthesis?.getVoices() || [];
  return voices.find((voice) => voice.name === name && voice.lang.startsWith(language))
    || voices.find((voice) => voice.lang.startsWith(language));
}

// `onEnd` runs once, however playback finishes.
export async function speak(source,onEnd) {
  stopSpeaking();
  const text = plainText(source).slice(0,4000);
  let done = false, cancelled = false, audio = null;
  const finish = () => {
    if (done) return;
    done = true;
    if (audio) { audio.pause(); URL.revokeObjectURL(audio.src); }
    onEnd();
  };
  stopCurrent = () => { cancelled = true; window.speechSynthesis?.cancel(); finish(); };
  const prefs = speechPrefs();
  const language = languageOf(text,prefs.language);
  const voice = prefs.engine !== "server" && window.speechSynthesis && deviceVoiceFor(language,prefs.deviceVoice);

  if (voice) {
    // Long utterances are cut off by some browsers, so the text is queued sentence by sentence.
    const pieces = text.match(/[^.!?؟\n]{1,220}[.!?؟\n]*/g) || [text];
    pieces.forEach((piece,index) => {
      const utterance = new SpeechSynthesisUtterance(piece);
      utterance.voice = voice;
      utterance.lang = voice.lang;
      if (index === pieces.length - 1) utterance.onend = finish;
      utterance.onerror = finish;
      window.speechSynthesis.speak(utterance);
    });
    return;
  }

  try {
    // Created inside the tap, so phones allow playback after the download.
    audio = new Audio();
    const response = await request("/api/speech",{method:"POST",body:JSON.stringify({text,voice:prefs.serverVoice})});
    if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || unreachable());
    const blob = await response.blob();
    if (cancelled) return;
    audio.src = URL.createObjectURL(blob);
    audio.onended = finish;
    await audio.play();
  } catch (error) {
    finish();
    if (!cancelled) throw error.name === "NotAllowedError" ? new Error(tr("Tap the button again to play.","اضغط الزر مرة أخرى للتشغيل.")) : error;
  }
}
