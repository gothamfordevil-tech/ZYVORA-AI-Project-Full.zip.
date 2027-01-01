// Gemini Live sessions: the browser gets a one-use token whose model and instructions are locked here.
import { providerFetch, upstreamError, ProviderError } from "./providers.js";

const env = process.env;
export const liveModel = () => env.GEMINI_LIVE_MODEL || "gemini-3.8-live";

export async function geminiLiveSession(resumeHandle) {
  const setup = {
    model:`models/${liveModel()}`,
    generationConfig:{responseModalities:["AUDIO"]},
    systemInstruction:{parts:[{text:"You are ZYVORA AI, a voice assistant. Keep replies short and natural. Answer in the user's language. When they speak Arabic, answer in clear Arabic."}]},
    inputAudioTranscription:{},
    outputAudioTranscription:{},
    sessionResumption:resumeHandle ? {handle:resumeHandle} : {},
  };
  const response = await providerFetch("Google Gemini","https://generativelanguage.googleapis.com/v1alpha/auth_tokens",{
    method:"POST",
    headers:{"x-goog-api-key":env.GEMINI_API_KEY,"Content-Type":"application/json"},
    body:JSON.stringify({uses:1,bidiGenerateContentSetup:setup}),
  },30_000);
  if (!response.ok) throw upstreamError("Google Gemini",response.status);
  const data = await response.json();
  if (!data.name) throw new ProviderError("Google Gemini returned no voice token.");
  return {
    provider:"gemini",
    url:`wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained?access_token=${encodeURIComponent(data.name)}`,
    setup,
  };
}
