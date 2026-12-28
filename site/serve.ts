// Minimal static preview server for PulsarScript's landing page, docs portal, and AI endpoints under site/.
// Run: bun run site
import { extname, normalize, resolve, sep } from "node:path";

const siteRoot = resolve(import.meta.dir);
const port = Number(process.env.PORT ?? 4173);

export const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".puls": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
  ".pdf": "application/pdf",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
};

export const ROUTE_ALIASES: Record<string, string> = {
  "/": "/index.html",
  "/docs": "/docs.html",
  "/docs/": "/docs.html",
  "/SPEC.md": "/docs/spec.md",
  "/QUICK_REFERENCE.md": "/docs/quick-reference.md",
  "/docs/spec": "/docs/spec.md",
  "/docs/stdlib": "/docs/stdlib.md",
  "/docs/host-api": "/docs/host-api.md",
  "/docs/manifest": "/docs/manifest.md",
  "/docs/examples": "/docs/examples.md",
  "/docs/security": "/docs/security.md",
  "/docs/errors": "/docs/errors.md",
  "/docs/ai-guide": "/docs/ai-guide.md",
  "/docs/first-app": "/docs/first-app-guide.md",
  "/docs/decorators": "/docs/decorators-guide.md",
  "/docs/benchmarks": "/docs/benchmarks.md",
  "/docs/quick-reference": "/docs/quick-reference.md",
  "/docs/getting-started": "/docs/getting-started.md",
  "/docs/language-reference": "/docs/language-reference.md",
  "/docs/standard-library": "/docs/standard-library.md",
  "/docs/tooling-and-ecosystem": "/docs/tooling-and-ecosystem.md",
  "/docs/release-notes": "/docs/release-notes-and-migration.md",
  "/handbook.pdf": "/pdf/pulsarscript-handbook.pdf",
};

export type ResolvedSitePath =
  | { status: 200; absPath: string; mime: string }
  | { status: 403 | 404 };

export function resolveSitePath(pathname: string, rootDir = siteRoot): ResolvedSitePath {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return { status: 404 };
  }

  if (decoded.split(/[/\\]/).includes("..")) {
    return { status: 403 };
  }

  const mapped = ROUTE_ALIASES[decoded] ?? decoded;
  const cleanRel = normalize(mapped).replace(/^(\.\.[/\\])+/, "");
  const rootResolved = resolve(rootDir);
  const rootWithSep = rootResolved.endsWith(sep) ? rootResolved : `${rootResolved}${sep}`;
  const absPath = resolve(rootResolved, `.${cleanRel.startsWith("/") ? "" : "/"}${cleanRel}`);

  if (absPath !== rootResolved && !absPath.startsWith(rootWithSep)) {
    return { status: 403 };
  }

  const mime = MIME_TYPES[extname(absPath)] ?? "application/octet-stream";
  return { status: 200, absPath, mime };
}

export async function handleSiteRequest(req: Request, rootDir = siteRoot): Promise<Response> {
  const url = new URL(req.url);
  const resolved = resolveSitePath(url.pathname, rootDir);
  if (resolved.status !== 200) {
    return new Response(resolved.status === 403 ? "Forbidden" : "Not Found", { status: resolved.status });
  }

  const { absPath, mime } = resolved;
  const file = Bun.file(absPath);
  if (!(await file.exists())) {
    return new Response("Not Found", { status: 404 });
  }

  const acceptEncoding = req.headers.get("accept-encoding") ?? "";
  if (/\bbr\b/i.test(acceptEncoding)) {
    const brFile = Bun.file(`${absPath}.br`);
    if (await brFile.exists()) {
      return new Response(brFile, {
        headers: {
          "Content-Type": mime,
          "Content-Encoding": "br",
          "Vary": "Accept-Encoding",
          "Cache-Control": "no-store",
        },
      });
    }
  }
  if (/\bgzip\b/i.test(acceptEncoding)) {
    const gzFile = Bun.file(`${absPath}.gz`);
    if (await gzFile.exists()) {
      return new Response(gzFile, {
        headers: {
          "Content-Type": mime,
          "Content-Encoding": "gzip",
          "Vary": "Accept-Encoding",
          "Cache-Control": "no-store",
        },
      });
    }
  }

  return new Response(file, {
    headers: {
      "Content-Type": mime,
      "Vary": "Accept-Encoding",
      "Cache-Control": "no-store",
    },
  });
}

if (import.meta.main) {
  const server = Bun.serve({
    port,
    fetch: (req) => handleSiteRequest(req),
  });

  console.log(`PulsarScript landing page: http://localhost:${server.port}`);
}
