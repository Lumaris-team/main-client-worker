const SITE = "https://lumaris.fr.eu.org";
export const apiHeaders = {
  "Content-Type":"application/json; charset=utf-8",
  "Vary":"Origin",
  "Access-Control-Allow-Origin":SITE,
  "Access-Control-Allow-Methods":"GET, POST, DELETE, PUT, PATCH, OPTIONS",
  "Access-Control-Allow-Headers":"Authorization, Content-Type, Filter, Accept, X-Request-Name, X-File-Size",
  "Access-Control-Expose-Headers":"Content-Disposition",
  "Cache-Control":"private, no-store",
  "X-Content-Type-Options":"nosniff",
  "Referrer-Policy":"no-referrer",
  "X-Frame-Options":"DENY",
  "Cross-Origin-Resource-Policy":"same-origin",
  "Content-Security-Policy":"default-src 'none'; frame-ancestors 'none'; sandbox",
  "Strict-Transport-Security":"max-age=31536000"
};

export function acceptTransport(request) {
  const origin = request.headers.get("Origin");
  return request.url.startsWith("https://") && (origin === null || origin === SITE);
}

// Consume the stream only once, after authorization. Cap streamed bodies even
// when a client has no Content-Length. Preserve file bytes and boundaries.
export async function readBody(request, path) {
  if (!request.body || ["GET","HEAD"].includes(request.method)) return {};
  const large = /^\/api\/(files\/upload|learning\/|settings\/import)/.test(path);
  const lumaAudio = path === "/api/luma/transcribe";
  const limit = path.startsWith("/api/auth/") || path === "/api/quiz/confirm" ? 16384 : large ? 64*1024*1024 : lumaAudio ? 16*1024*1024 : 4*1024*1024;
  if (Number(request.headers.get("Content-Length")) > limit) throw new RangeError();
  const type = request.headers.get("Content-Type") || "";
  const reader = request.body.getReader();
  let length = 0;
  const stream = new ReadableStream({
    async pull(controller) {
      const {done,value} = await reader.read();
      if (done) return controller.close();
      length += value.byteLength;
      if (length > limit) {
        controller.error(new RangeError());
        await reader.cancel();
        return;
      }
      controller.enqueue(value);
    },
    cancel() {return reader.cancel();}
  });
  const body = new Response(stream,{headers:{"Content-Type":type}});
  if (type.startsWith("multipart/form-data") && large) return body.formData();
  const text = await body.text();
  if (!text.trim()) return {};
  return JSON.parse(text);
}

export function acceptsPublicRoute(path, method) {
  if (path.startsWith("/api/ai/")) {
    const route = path.slice("/api/ai/".length);
    if (method === "GET") return /^(categories|limits|quota|conversations(\/[a-zA-Z0-9_-]+)?)\/?$/.test(route);
    if (method === "DELETE") return /^conversations\/[a-zA-Z0-9_-]+\/?$/.test(route);
    return method === "POST" && (/^(translate|chat|(basic|ai|reasonning|reasoning|search_web|search-web|pictures|notes_remarks)(\/ask)?)\/?$/.test(route) ||
      /^conversations\/[a-zA-Z0-9_-]+\/truncate\/?$/.test(route));
  }
  if (path.startsWith("/api/files/")) return /^\/api\/files\/(?:(?:list|read|delete|content)\/.*|upload|upload-stream|folder|rename|grant)?$/.test(path);
  if (path.startsWith("/api/settings/credentials/")) {
    return /^\/api\/settings\/credentials\/(?:(?:mega|ai)-client-worker\/[A-Z_]+)?$/.test(path);
  }
  if (path.startsWith("/api/ed/")) {
    const route = path.slice("/api/ed/".length).replace(/\/$/, "");
    if (method === "GET") return ["grades", "averages", "new-grades", "homeworks", "homeworks/pending", "timetable", "subjects", "marks"].includes(route);
    if (method === "POST") return ["import", "homeworks/done", "homeworks/queue-done", "marks"].includes(route);
    return false;
  }
  if (path.startsWith("/api/settings/export") || path.startsWith("/api/settings/ai-models")) return method === "GET";
  return true;
}

// The Files extension never receives the web or native session credentials.
// Its device grant only lists and opens documents and adds new items.
export function acceptsFileGrant(path:string, method:string, type:string) {
  if (method === "GET") return /^\/api\/files\/(list\/.*|content\/.+)$/.test(path);
  if (method !== "POST") return false;
  if (path === "/api/files/folder") return true;
  return (path === "/api/files/upload" && /^multipart\/form-data;/i.test(type)) ||
    (path === "/api/files/upload-stream" && /^application\/octet-stream$/i.test(type));
}
