// Records the microphone and returns 16 kHz mono WAV, which every platform can produce and Gemini accepts.
import { tr } from "./core.js";

const MAX_SECONDS = 180;

function toWav(samples,rate) {
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const text = (offset,value) => [...value].forEach((char,index) => view.setUint8(offset + index,char.charCodeAt(0)));
  text(0,"RIFF"); view.setUint32(4,36 + samples.length * 2,true); text(8,"WAVEfmt ");
  view.setUint32(16,16,true); view.setUint16(20,1,true); view.setUint16(22,1,true);
  view.setUint32(24,rate,true); view.setUint32(28,rate * 2,true); view.setUint16(32,2,true); view.setUint16(34,16,true);
  text(36,"data"); view.setUint32(40,samples.length * 2,true);
  samples.forEach((value,index) => view.setInt16(44 + index * 2,Math.max(-1,Math.min(1,value)) * 32767,true));
  return new Blob([view],{type:"audio/wav"});
}

async function convert(blob) {
  const context = new AudioContext();
  try {
    const decoded = await context.decodeAudioData(await blob.arrayBuffer());
    const offline = new OfflineAudioContext(1,Math.max(1,Math.ceil(decoded.duration * 16000)),16000);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start();
    return toWav((await offline.startRendering()).getChannelData(0),16000);
  } finally {
    context.close();
  }
}

// Resolves once recording has started. `stop()` resolves to the WAV, `cancel()` discards it.
export async function startRecording(onLimit) {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    throw new Error(tr("This browser cannot record audio here.","لا يمكن لهذا المتصفح تسجيل الصوت هنا."));
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true}});
  } catch {
    throw new Error(tr("Allow microphone access, then try again.","اسمح بالوصول إلى الميكروفون ثم أعد المحاولة."));
  }
  const recorder = new MediaRecorder(stream);
  const chunks = [];
  recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
  const stopped = new Promise((resolve) => { recorder.onstop = resolve; });
  recorder.start();
  const timer = setTimeout(onLimit,MAX_SECONDS * 1000);
  const end = async () => {
    clearTimeout(timer);
    if (recorder.state !== "inactive") recorder.stop();
    await stopped;
    stream.getTracks().forEach((track) => track.stop());
  };
  return {
    async stop() { await end(); return convert(new Blob(chunks,{type:recorder.mimeType})); },
    cancel:end,
  };
}
