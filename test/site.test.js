import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { onRequest, wantsMarkdown, markdownPath } from "../functions/_middleware.js";

const root = new URL("../", import.meta.url);
const read = (p) => readFileSync(new URL(p, root), "utf8");
const PAGES = ["/", "/index.html"];

// Mimics Pages: serves files from the repo, pretty URLs for .html, 404.html for anything else.
function pagesAssets(path) {
  const candidates = path === "/" ? ["index.html"] : [path.slice(1), `${path.slice(1)}.html`];
  const hit = candidates.find((f) => f && existsSync(new URL(f, root)));
  if (!hit) return new Response(read("404.html"), { status: 404, headers: { "Content-Type": "text/html; charset=utf-8" } });
  const type = hit.endsWith(".html") ? "text/html; charset=utf-8" : hit.endsWith(".md") ? "text/markdown" : "application/octet-stream";
  return new Response(readFileSync(new URL(hit, root)), { headers: { "Content-Type": type } });
}

function call(path, accept) {
  const request = new Request(`https://fransman.se${path}`, { headers: accept ? { Accept: accept } : {} });
  const env = { ASSETS: { fetch: (u) => Promise.resolve(pagesAssets(new URL(u).pathname)) } };
  return onRequest({ request, env, next: () => Promise.resolve(pagesAssets(new URL(request.url).pathname)) });
}

test("wantsMarkdown follows Accept preference", () => {
  assert.equal(wantsMarkdown("text/markdown"), true);
  assert.equal(wantsMarkdown("text/markdown, text/html;q=0.9"), true);
  assert.equal(wantsMarkdown("text/html,application/xhtml+xml,*/*;q=0.8"), false);
  assert.equal(wantsMarkdown("text/html, text/markdown;q=0.5"), false);
  assert.equal(wantsMarkdown("text/markdown;q=0"), false);
  assert.equal(wantsMarkdown("*/*"), false);
  assert.equal(wantsMarkdown(null), false);
});

test("markdownPath maps routes to .md twins", () => {
  assert.equal(markdownPath("/"), "/index.md");
  assert.equal(markdownPath("/index.html"), "/index.md");
  assert.equal(markdownPath("/about"), "/about.md");
  assert.equal(markdownPath("/about/"), "/about.md");
  assert.equal(markdownPath("/about.html"), "/about.md");
});

for (const path of PAGES) {
  test(`${path} serves Markdown for Accept: text/markdown`, async () => {
    const res = await call(path, "text/markdown");
    assert.equal(res.status, 200);
    assert.match(res.headers.get("Content-Type"), /^text\/markdown/);
    assert.match(res.headers.get("Vary"), /Accept/);
    assert.match(await res.text(), /^# /);
  });

  test(`${path} serves HTML with Vary: Accept for browsers`, async () => {
    const res = await call(path, "text/html,application/xhtml+xml,*/*;q=0.8");
    assert.equal(res.status, 200);
    assert.match(res.headers.get("Content-Type"), /^text\/html/);
    assert.match(res.headers.get("Vary"), /Accept/);
    assert.match(await res.text(), /^<!DOCTYPE html>/);
  });
}

test("removed pages return a Markdown 404 for agents", async () => {
  const res = await call("/about", "text/markdown");
  assert.equal(res.status, 404);
  assert.match(res.headers.get("Content-Type"), /^text\/markdown/);
  const body = await res.text();
  assert.ok(body.length >= 20);
  assert.match(body, /llms\.txt/);
  assert.match(body, /sitemap\.xml/);
});

test("missing page keeps the HTML 404 for browsers", async () => {
  const res = await call("/__nope", "text/html");
  assert.equal(res.status, 404);
  assert.match(res.headers.get("Content-Type"), /^text\/html/);
});

test("non-HTML assets pass through untouched", async () => {
  const res = await call("/robots.txt", "text/markdown");
  assert.equal(res.status, 200);
  assert.match(await res.text(), /Sitemap:/);
});

test("sitemap lists every page with lastmod", () => {
  const xml = read("sitemap.xml");
  assert.match(xml, /^<\?xml version="1.0" encoding="UTF-8"\?>\n<urlset xmlns="http:\/\/www.sitemaps.org\/schemas\/sitemap\/0.9">/);
  const locs = [...xml.matchAll(/<url><loc>([^<]+)<\/loc><lastmod>\d{4}-\d{2}-\d{2}<\/lastmod><\/url>/g)].map((m) => m[1]);
  assert.deepEqual(locs, ["https://fransman.se/"]);
  assert.match(read("robots.txt"), /^Sitemap: https:\/\/fransman.se\/sitemap.xml$/m);
});

test("llms.txt follows the format and has when-to-use guidance", () => {
  const txt = read("llms.txt");
  assert.match(txt, /^# .+\n\n> .+/);
  assert.match(txt, /^## When to use this site$/m);
  assert.ok(txt.includes("https://fransman.se/"));
  assert.doesNotMatch(txt, /@fransman\.se|@gmail/, "no email address on the site");
});

test("Person JSON-LD has a description", () => {
  const json = JSON.parse(read("index.html").match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  assert.equal(json["@type"], "Person");
  assert.ok(json.description.length > 20);
});

test("Markdown twin carries the same About copy and roles as the HTML", () => {
  const html = read("index.html"), md = read("index.md");
  for (const phrase of ["co-founder and lead developer", "Kotlin Multiplatform", "Daresay by Knightec", "CB radio"]) {
    assert.ok(html.includes(phrase) && md.includes(phrase), phrase);
  }
});
