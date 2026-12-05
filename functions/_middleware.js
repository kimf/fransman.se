// Markdown content negotiation (acceptmarkdown.com): same URL, Markdown body when the client prefers text/markdown.
const MD = "text/markdown; charset=utf-8";

// q-value of the best matching Accept entry for a type, 0 if not acceptable.
export function q(accept, type) {
  let best = 0;
  for (const part of accept.split(",")) {
    const [range, ...params] = part.trim().toLowerCase().split(";");
    const [main, sub] = range.trim().split("/");
    const [tMain, tSub] = type.split("/");
    if (!((main === tMain || main === "*") && (sub === tSub || sub === "*"))) continue;
    const qp = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
    const v = qp ? Number(qp.slice(2)) : 1;
    if (Number.isFinite(v)) best = Math.max(best, v);
  }
  return best;
}

export function wantsMarkdown(accept) {
  // Only an explicit text/markdown entry opts in; a bare */* (curl's default) keeps HTML.
  if (!accept || !accept.toLowerCase().includes("text/markdown")) return false;
  const md = q(accept, "text/markdown");
  return md > 0 && md >= q(accept, "text/html");
}

// "/" -> "/index.md", "/about" or "/about.html" -> "/about.md"
export function markdownPath(pathname) {
  const p = pathname.replace(/\.html$/, "").replace(/\/index$/, "/").replace(/(.)\/$/, "$1");
  return p === "/" ? "/index.md" : `${p}.md`;
}

function withVary(res) {
  const out = new Response(res.body, res);
  out.headers.append("Vary", "Accept");
  return out;
}

export async function onRequest({ request, env, next }) {
  const url = new URL(request.url);
  if (!["GET", "HEAD"].includes(request.method) || !wantsMarkdown(request.headers.get("Accept"))) {
    const res = await next();
    return (res.headers.get("Content-Type") || "").startsWith("text/html") ? withVary(res) : res;
  }

  const md = await env.ASSETS.fetch(new URL(markdownPath(url.pathname), url));
  if (md.ok) return new Response(md.body, { headers: { "Content-Type": MD, Vary: "Accept" } });

  // No Markdown twin: let real assets through, otherwise answer 404 in Markdown.
  const res = await next();
  if (res.status !== 404) return withVary(res);
  const notFound = await env.ASSETS.fetch(new URL("/404.md", url));
  return new Response(notFound.body, { status: 404, headers: { "Content-Type": MD, Vary: "Accept" } });
}
