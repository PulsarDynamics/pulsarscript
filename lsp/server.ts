import pkg from "../package.json";
import { LspMessageReader, writeLspMessage, type JsonRpcRequest } from "./protocol";
import {
  getCodeActions,
  getCompletions,
  getDefinition,
  getDiagnostics,
  getDocumentSymbols,
  getFormattingEdits,
  getHover,
  getSignatureHelp,
  type LspDiagnostic,
  type LspPosition,
  type LspRange,
} from "./analysis";

const documents = new Map<string, string>();
let shutdownRequested = false;
let configuredManifestPath: string | undefined;

function publishDiagnostics(uri: string, text: string): void {
  writeLspMessage({
    jsonrpc: "2.0",
    method: "textDocument/publishDiagnostics",
    params: {
      uri,
      diagnostics: getDiagnostics(uri, text, { manifestPath: configuredManifestPath }),
    },
  });
}

function republishAllDiagnostics(): void {
  for (const [uri, text] of documents) {
    publishDiagnostics(uri, text);
  }
}

function handleRequest(msg: JsonRpcRequest): void {
  const { id, method, params } = msg;
  const p = (params ?? {}) as Record<string, any>;

  if (id === undefined) {
    // Notification
    if (method === "exit") {
      process.exit(shutdownRequested ? 0 : 1);
    }
    if (method === "textDocument/didOpen") {
      const doc = p.textDocument;
      if (doc?.uri && typeof doc.text === "string") {
        documents.set(doc.uri, doc.text);
        publishDiagnostics(doc.uri, doc.text);
      }
    } else if (method === "textDocument/didChange") {
      const uri = p.textDocument?.uri;
      const changes = p.contentChanges;
      if (uri && Array.isArray(changes) && changes.length > 0) {
        const latest = changes[changes.length - 1];
        if (typeof latest.text === "string") {
          documents.set(uri, latest.text);
          publishDiagnostics(uri, latest.text);
        }
      }
    } else if (method === "textDocument/didSave") {
      const uri = p.textDocument?.uri;
      const text = typeof p.text === "string" ? p.text : documents.get(uri);
      if (uri && typeof text === "string") {
        documents.set(uri, text);
        publishDiagnostics(uri, text);
      }
    } else if (method === "textDocument/didClose") {
      const uri = p.textDocument?.uri;
      if (uri) {
        documents.delete(uri);
        writeLspMessage({
          jsonrpc: "2.0",
          method: "textDocument/publishDiagnostics",
          params: { uri, diagnostics: [] },
        });
      }
    } else if (method === "workspace/didChangeConfiguration") {
      const nextManifest = p.settings?.pulsarscript?.manifestPath;
      if (typeof nextManifest === "string") {
        configuredManifestPath = nextManifest.trim() ? nextManifest.trim() : undefined;
        republishAllDiagnostics();
      }
    } else if (method === "workspace/didChangeWatchedFiles") {
      republishAllDiagnostics();
    }
    return;
  }

  let result: unknown = null;
  switch (method) {
    case "initialize": {
      const initManifest = p.initializationOptions?.manifestPath;
      if (typeof initManifest === "string" && initManifest.trim()) {
        configuredManifestPath = initManifest.trim();
      }
      result = {
        capabilities: {
          textDocumentSync: 1,
          completionProvider: {
            resolveProvider: false,
            triggerCharacters: [".", "(", "@", "\""],
          },
          hoverProvider: true,
          definitionProvider: true,
          signatureHelpProvider: {
            triggerCharacters: ["(", ","],
          },
          documentSymbolProvider: true,
          documentFormattingProvider: true,
          codeActionProvider: {
            codeActionKinds: ["quickfix"],
          },
        },
        serverInfo: {
          name: "pulsarscript-lsp",
          version: pkg.version,
        },
      };
      break;
    }
    case "shutdown":
      shutdownRequested = true;
      result = null;
      break;
    case "textDocument/completion": {
      const uri = p.textDocument?.uri as string;
      const pos = p.position as LspPosition;
      const text = documents.get(uri) ?? "";
      result = { isIncomplete: false, items: getCompletions(uri, text, pos) };
      break;
    }
    case "textDocument/hover": {
      const uri = p.textDocument?.uri as string;
      const pos = p.position as LspPosition;
      const text = documents.get(uri) ?? "";
      result = getHover(uri, text, pos);
      break;
    }
    case "textDocument/definition": {
      const uri = p.textDocument?.uri as string;
      const pos = p.position as LspPosition;
      const text = documents.get(uri) ?? "";
      result = getDefinition(uri, text, pos);
      break;
    }
    case "textDocument/signatureHelp": {
      const uri = p.textDocument?.uri as string;
      const pos = p.position as LspPosition;
      const text = documents.get(uri) ?? "";
      result = getSignatureHelp(uri, text, pos);
      break;
    }
    case "textDocument/documentSymbol": {
      const uri = p.textDocument?.uri as string;
      const text = documents.get(uri) ?? "";
      result = getDocumentSymbols(text);
      break;
    }
    case "textDocument/formatting": {
      const uri = p.textDocument?.uri as string;
      const text = documents.get(uri) ?? "";
      result = getFormattingEdits(text);
      break;
    }
    case "textDocument/codeAction": {
      const uri = p.textDocument?.uri as string;
      const range = p.range as LspRange;
      const diagnostics = (p.context?.diagnostics ?? []) as LspDiagnostic[];
      const text = documents.get(uri) ?? "";
      result = getCodeActions(uri, text, range, diagnostics, { manifestPath: configuredManifestPath });
      break;
    }
    default:
      writeLspMessage({
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Method not found: ${method}` },
      });
      return;
  }

  writeLspMessage({ jsonrpc: "2.0", id, result });
}

const reader = new LspMessageReader();
process.stdin.on("data", (chunk: Buffer) => {
  for (const msg of reader.push(chunk)) {
    if ("method" in msg) {
      handleRequest(msg as JsonRpcRequest);
    }
  }
});
process.stdin.on("end", () => {
  process.exit(shutdownRequested ? 0 : 0);
});
