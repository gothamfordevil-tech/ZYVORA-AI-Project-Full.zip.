// Two-way live audio with Gemini: mic in, spoken replies out, interruption and reconnection.
import { api, tr } from "./core.js";

export function createVoice({onState,onText,onError}) {
  let socket = null, stream = null, input = null, output = null, gain = null, retryTimer = null;
  let handle = "", retries = 0, ended = false, paused = false, muted = false, socketError = false, playAt = 0;
  const sources = new Set();

  const flush = () => { sources.forEach((source) => source.stop()); sources.clear(); playAt = 0; };

  function play(base64) {
    if (!output || !gain || ended) return;
    const bytes = Uint8Array.from(atob(base64),(c) => c.charCodeAt(0));
    const pcm = new Int16Array(bytes.buffer,0,bytes.length >> 1);
    if (!pcm.length) return;
    const buffer = output.createBuffer(1,pcm.length,24000);
    buffer.getChannelData(0).set(Float32Array.from(pcm,(v) => v / 32768));
    const source = output.createBufferSource();
    source.buffer = buffer;
    source.connect(gain);
    playAt = Math.max(playAt,output.currentTime + 0.02);
    source.start(playAt);
    playAt += buffer.duration;
    sources.add(source);
    onState("speaking");
    source.onended = () => { sources.delete(source); if (!sources.size && !ended) onState(paused ? "paused" : "listening"); };
  }

  async function connect() {
    onState("connecting");
    const session = await api("/api/voice/session",{method:"POST",body:handle ? {resume:handle} : {}});
    if (ended) return;
    if (session.provider !== "gemini") throw new Error(tr("Live voice needs GEMINI_API_KEY on the server.","المحادثة الصوتية تحتاج GEMINI_API_KEY على الخادم."));
    socketError = false;
    const next = socket = new WebSocket(session.url);
    next.onopen = () => {
      if (next !== socket || ended || next.readyState !== WebSocket.OPEN) return;
      next.send(JSON.stringify({setup:session.setup}));
    };
    next.onerror = () => {
      if (next !== socket || ended) return;
      socketError = true;
      if (next.readyState === WebSocket.OPEN || next.readyState === WebSocket.CONNECTING) next.close();
    };
    next.onmessage = async ({data}) => {
      try {
        const message = JSON.parse(typeof data === "string" ? data : await data.text());
        if (next !== socket || ended) return;
        if (message.setupComplete) { retries = 0; socketError = false; onState(paused ? "paused" : "listening"); }
        if (message.sessionResumptionUpdate?.newHandle) handle = message.sessionResumptionUpdate.newHandle;
        if (message.goAway) next.close();
        const content = message.serverContent;
        if (!content) return;
        if (content.interrupted) flush();
        if (content.inputTranscription?.text) onText("user",content.inputTranscription.text);
        if (content.outputTranscription?.text) onText("assistant",content.outputTranscription.text);
        for (const part of content.modelTurn?.parts || []) if (part.inlineData) play(part.inlineData.data);
        if (content.turnComplete) onText(null);
      } catch (error) {
        if (next === socket && !ended) fail(new Error(tr("Could not read the voice server response.","تعذر قراءة استجابة خادم الصوت.")));
      }
    };
    next.onclose = () => { if (next === socket && !ended) reconnect(); };
  }

  function reconnect() {
    socket = null;
    if (retries >= 3) {
      return fail(new Error(socketError
        ? tr("A voice connection error occurred. Check your connection and try again.","حدث خطأ في الاتصال الصوتي. تحقق من الاتصال وحاول مرة أخرى.")
        : tr("The voice connection was lost.","انقطع الاتصال الصوتي.")));
    }
    onState("reconnecting");
    retryTimer = setTimeout(() => { retryTimer = null; if (!ended) connect().catch(fail); },800 * 2 ** retries++);
  }

  function fail(error) { stop(); onError(error); }

  async function start() {
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error(tr("This browser cannot use the microphone here.","لا يمكن لهذا المتصفح استخدام الميكروفون هنا."));
      // Created inside the tap, so mobile browsers allow playback.
      input = new AudioContext();
      output = new AudioContext();
      gain = output.createGain();
      gain.connect(output.destination);
      // The microphone comes first, so a refusal does not use up quota.
      try {
        stream = await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}});
      } catch (error) {
        throw new Error(error.name === "NotFoundError" ? tr("No microphone was found on this device.","لم يُعثر على ميكروفون في هذا الجهاز.")
          : tr("Allow microphone access, then try again.","اسمح بالوصول إلى الميكروفون ثم أعد المحاولة."));
      }
      await input.audioWorklet.addModule("/pcm/worklet.js");
      await Promise.all([input.resume(),output.resume()]);
      if (ended) return stop();
      const node = new AudioWorkletNode(input,"pcm");
      node.port.onmessage = ({data}) => {
        if (paused || socket?.readyState !== WebSocket.OPEN) return;
        let text = "";
        for (const byte of new Uint8Array(data)) text += String.fromCharCode(byte);
        socket.send(JSON.stringify({realtimeInput:{audio:{data:btoa(text),mimeType:"audio/pcm;rate=16000"}}}));
      };
      input.createMediaStreamSource(stream).connect(node);
      await connect();
    } catch (error) {
      if (!ended) fail(error);
    }
  }

  function stop() {
    ended = true;
    clearTimeout(retryTimer);
    retryTimer = null;
    flush();
    stream?.getTracks().forEach((track) => track.stop());
    socket?.close();
    input?.close().catch(() => {});
    output?.close().catch(() => {});
    input = output = stream = socket = null;
  }

  return {
    start,stop,
    togglePause() { paused = !paused; if (paused) flush(); onState(paused ? "paused" : "listening"); return paused; },
    toggleMute() { muted = !muted; if (gain) gain.gain.value = muted ? 0 : 1; return muted; },
  };
}
