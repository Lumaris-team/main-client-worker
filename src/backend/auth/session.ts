// Authenticate against the account's issuer and live session registry.
// Outages are not invalid credentials: clients must retain their session.
export async function verifySessionToken(env, token): Promise<{valid:boolean,payload?:any,unavailable?:boolean}> {
  if (typeof token !== "string" || !token || token.length > 2048) return {valid:false};
  try {
    const response = await env.AUTH_CLIENT_WORKER.fetch("https://authentication-client-worker/api/session/check", {
      method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({token})
    });
    if (!response.ok) return {valid:false,unavailable:true};
    const result = await response.json();
    if (result?.valid !== true || !result.payload?.sub || !result.payload.sid ||
        !["student","parent"].includes(result.payload.role)) return {valid:false};
    return {valid:true,payload:result.payload};
  } catch { return {valid:false,unavailable:true}; }
}
