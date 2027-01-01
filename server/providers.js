// Text providers behind one interface. Keys travel in headers, never in URLs,
// and raw provider errors never reach the client.
const env = process.env;
const TIMEOUT = 90_000;
const SYSTEM = `You are a warm, natural, witty AI companion. Answer the user's actual question first and in the language they use. Understand Arabic and other languages; when the user speaks Iraqi Arabic, reply naturally in Iraqi Arabic when appropriate. Be lightly playful only when the context welcomes it: use occasional fresh humor after the useful answer, never force jokes into serious, sad, or sensitive situations, and do not repeat jokes or punchlines already used in this conversation. Do not repeatedly name the app or its developer. Be accurate, say when you are unsure, and use Markdown for lists and code.`;

export const textProviders = {
  gemini:{ label:"Google Gemini", keyName:"GEMINI_API_KEY", model:() => env.GEMINI_MODEL || "gemini-3.5-flash-lite" },
  openai:{ label:"OpenAI", keyName:"OPENAI_API_KEY", model:() => env.OPENAI_TEXT_MODEL || "gpt-6-luna" },
};
export const isConfigured = (id) => Boolean(env[textProviders[id].keyName]);

export class ProviderError extends Error {
  constructor(message,status = 502,upstream = 0) {
    super(message);
    this.status = status;
    this.upstream = upstream;
  }
}

export function upstreamError(label,status) {
  const reason = status === 401 || status === 403 ? "rejected the API key"
    : status === 429 ? "reported a rate limit or insufficient credit"
    : status === 404 ? "does not offer the configured model"
    : status === 400 ? "rejected the request"
    : "is unavailable right now";
  return new ProviderError(`${label} ${reason} (HTTP ${status}).`,502,status);
}

export async function providerFetch(label,url,init,timeout = TIMEOUT) {
  try {
    return await fetch(url,{...init,signal:AbortSignal.timeout(timeout)});
  } catch (error) {
    if (error?.name === "TimeoutError") throw new ProviderError(`${label} did not answer in time.`,504);
    throw new ProviderError(`Could not connect to ${label}.`);
  }
}

async function readBody(label,response) {
  const data = await response.json().catch(() => null);
  if (!response.ok) throw upstreamError(label,response.status);
  if (!data) throw new ProviderError(`${label} returned an unreadable response.`);
  return data;
}

async function callGemini(messages,parts,search = false) {
  const contents = messages.map((message,index) => ({
    role:message.role === "assistant" ? "model" : "user",
    parts:[{text:message.content},...(index === messages.length - 1 ? parts : [])],
  }));
  const response = await providerFetch("Gemini",
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(textProviders.gemini.model())}:generateContent`,
    {
      method:"POST",
      headers:{"Content-Type":"application/json","x-goog-api-key":env.GEMINI_API_KEY},
      body:JSON.stringify({
        systemInstruction:{parts:[{text:SYSTEM}]},
        contents,
        generationConfig:{temperature:0.7},
        ...(search ? {tools:[{googleSearch:{}}]} : {}),
      }),
    });
  const data = await readBody("Gemini",response);
  const text = data.candidates?.[0]?.content?.parts?.map((part) => part.thought ? "" : part.text || "").join("")?.trim();
  const sources = (data.candidates?.[0]?.groundingMetadata?.groundingChunks || [])
    .map((chunk) => chunk.web)
    .filter((source) => source?.uri)
    .filter((source,index,sources) => sources.findIndex((item) => item.uri === source.uri) === index);
  return {text,sources};
}

async function callOpenAi(messages) {
  const response = await providerFetch("OpenAI","https://api.openai.com/v1/chat/completions",{
    method:"POST",
    headers:{Authorization:`Bearer ${env.OPENAI_API_KEY}`,"Content-Type":"application/json"},
    body:JSON.stringify({model:textProviders.openai.model(),messages:[{role:"system",content:SYSTEM},...messages]}),
  });
  const data = await readBody("OpenAI",response);
  return data.choices?.[0]?.message?.content?.trim();
}

// `messages` ends with the new user turn. `parts` are Gemini inline files.
export async function generateText(messages,{provider,parts = [],search = false} = {}) {
  let id = provider && textProviders[provider] ? provider : "";
  if (parts.length) id = "gemini";
  if (!id) id = isConfigured("gemini") ? "gemini" : "openai";
  if (!isConfigured(id)) {
    throw new ProviderError(provider || parts.length
      ? `${textProviders[id].label} is not configured. Add ${textProviders[id].keyName} to the server environment.`
      : "No text provider is configured. Add GEMINI_API_KEY or OPENAI_API_KEY.",503);
  }
  const call = () => id === "gemini" ? callGemini(messages,parts,search) : callOpenAi(messages).then((text) => ({text,sources:[]}));
  let result;
  try {
    result = await call();
  } catch (error) {
    // One retry, only for responses that say nothing was processed.
    if (error.upstream !== 429 && error.upstream !== 503) throw error;
    await new Promise((resolve) => setTimeout(resolve,700));
    result = await call();
  }
  if (!result.text) throw new ProviderError(`${textProviders[id].label} returned no text response.`);
  return {text:result.text,sources:result.sources || [],provider:id,model:textProviders[id].model()};
}

// Reads the configured model's metadata: proves the key works without spending credit.
export async function testProvider(id) {
  const {label,model} = textProviders[id];
  if (!isConfigured(id)) return {ok:false,message:`${textProviders[id].keyName} is not set.`};
  try {
    const response = id === "gemini"
      ? await providerFetch(label,`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model())}`,
        {headers:{"x-goog-api-key":env.GEMINI_API_KEY}},15_000)
      : await providerFetch(label,`https://api.openai.com/v1/models/${encodeURIComponent(model())}`,
        {headers:{Authorization:`Bearer ${env.OPENAI_API_KEY}`}},15_000);
    if (!response.ok) throw upstreamError(label,response.status);
    return {ok:true,message:`Connected. Model ${model()} is available.`};
  } catch (error) {
    return {ok:false,message:error.message};
  }
}
