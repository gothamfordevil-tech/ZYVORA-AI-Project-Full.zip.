// Speech-to-text, text-to-speech and Gemini image generation.
import { providerFetch, upstreamError, ProviderError } from "./providers.js";

const env = process.env;
export const ttsModel = () => env.GEMINI_TTS_MODEL || "gemini-3.8-flash-lite-tts";
export const imageModel = () => env.GEMINI_IMAGE_MODEL || "gemini-3.1-flash-lite-image";
export const VOICES = ["Kore","Puck","Charon","Aoede","Fenrir","Leda"];

async function gemini(model,body,timeout) {
  const response = await providerFetch("Gemini",
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {method:"POST",headers:{"Content-Type":"application/json","x-goog-api-key":env.GEMINI_API_KEY},body:JSON.stringify(body)},timeout);
  const data = await response.json().catch(() => null);
  if (!response.ok) throw upstreamError("Gemini",response.status);
  return data?.candidates?.[0]?.content?.parts || [];
}

// Wraps 16-bit mono PCM in a WAV header so any browser can play it.
function wav(pcm,rate) {
  const header = Buffer.alloc(44);
  header.write("RIFF",0); header.writeUInt32LE(36 + pcm.length,4); header.write("WAVEfmt ",8);
  header.writeUInt32LE(16,16); header.writeUInt16LE(1,20); header.writeUInt16LE(1,22);
  header.writeUInt32LE(rate,24); header.writeUInt32LE(rate * 2,28); header.writeUInt16LE(2,32); header.writeUInt16LE(16,34);
  header.write("data",36); header.writeUInt32LE(pcm.length,40);
  return Buffer.concat([header,pcm]);
}

export async function synthesize(text,voice) {
  const parts = await gemini(ttsModel(),{
    contents:[{parts:[{text}]}],
    generationConfig:{responseModalities:["AUDIO"],speechConfig:{voiceConfig:{prebuiltVoiceConfig:{voiceName:VOICES.includes(voice) ? voice : VOICES[0]}}}},
  },90_000);
  const audio = parts.find((part) => part.inlineData)?.inlineData;
  if (!audio?.data) throw new ProviderError("Gemini returned no audio.");
  const data = Buffer.from(audio.data,"base64");
  if (data.subarray(0,4).toString("latin1") === "RIFF") return data;
  return wav(data,Number(/rate=(\d+)/.exec(audio.mimeType || "")?.[1]) || 24000);
}

export async function geminiImage(prompt) {
  const parts = await gemini(imageModel(),{contents:[{parts:[{text:prompt}]}],generationConfig:{responseModalities:["TEXT","IMAGE"]}},180_000);
  const image = parts.find((part) => part.inlineData)?.inlineData;
  if (!image?.data) throw new ProviderError("Gemini returned no image.");
  return `data:${image.mimeType || "image/png"};base64,${image.data}`;
}
