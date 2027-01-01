const realFetch = globalThis.fetch;

globalThis.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === "string" ? input : input.url);
  const bodyText = typeof init.body === "string" ? init.body : "";
  if (url.hostname === "generativelanguage.googleapis.com") {
    if (!bodyText) return Response.json({name:"models/mock"});
    if (url.pathname === "/v1alpha/auth_tokens") return Response.json({name:"auth_tokens/test-token"});
    const request = JSON.parse(bodyText);
    if (JSON.stringify(request).includes("simulate provider failure")) {
      return Response.json({error:{message:"Simulated provider failure"}},{status:503});
    }
    const modalities = request.generationConfig?.responseModalities || [];
    if (modalities.includes("AUDIO")) {
      return Response.json({candidates:[{content:{parts:[{inlineData:{mimeType:"audio/L16;rate=24000",data:"AAAAAA=="}}]}}]});
    }
    if (modalities.includes("IMAGE")) {
      return Response.json({candidates:[{content:{parts:[{inlineData:{mimeType:"image/png",data:"iVBORw0KGgo="}}]}}]});
    }
    return Response.json({
      candidates:[{content:{parts:[{text:"Mock Gemini analysis result"}]}}],
    });
  }
  if (url.hostname === "api.openai.com" && url.pathname === "/v1/chat/completions") {
    return Response.json({choices:[{message:{content:"Mock OpenAI response"}}]});
  }
  if (url.hostname === "api.openai.com" && url.pathname === "/v1/images/generations") {
    return Response.json({data:[{url:"https://images.example.test/generated.png"}]});
  }
  if (url.hostname === "api.openai.com" && url.pathname === "/v1/videos" && init.method === "POST") {
    return Response.json({id:"video-test-1",status:"queued"});
  }
  if (url.hostname === "api.openai.com" && url.pathname === "/v1/videos/video-test-1") {
    return Response.json({id:"video-test-1",status:"completed",progress:100});
  }
  if (url.hostname === "api.openai.com" && url.pathname === "/v1/videos/video-test-1/content") {
    return new Response(new Uint8Array([0,0,0,24,102,116,121,112]),{
      headers:{"Content-Type":"video/mp4"},
    });
  }
  if (url.hostname === "api.openai.com" && url.pathname === "/v1/realtime/client_secrets") {
    return Response.json({value:"ephemeral-test-secret"});
  }
  return realFetch(input,init);
};
