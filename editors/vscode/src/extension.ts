import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import * as vscode from "vscode";
import {
  LanguageClient,
  TransportKind,
  type LanguageClientOptions,
  type ServerOptions,
} from "vscode-languageclient/node";

let client: LanguageClient | undefined;
let outputChannel: vscode.OutputChannel | undefined;

function resolveServerOptions(context: vscode.ExtensionContext): ServerOptions | undefined {
  const config = vscode.workspace.getConfiguration("pulsarscript");
  const configured = config.get<string[]>("serverCommand", []).filter((part) => typeof part === "string" && part.length > 0);
  const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  const cwdOption = workspaceRoot ? { cwd: workspaceRoot } : undefined;

  if (configured.length > 0) {
    const [command, ...args] = configured;
    return {
      run: { command, args, options: cwdOption },
      debug: { command, args, options: cwdOption },
    };
  }

  const bundledServer = context.asAbsolutePath(join("dist", "server.js"));
  if (existsSync(bundledServer)) {
    return {
      run: { module: bundledServer, transport: TransportKind.stdio, options: cwdOption },
      debug: { module: bundledServer, transport: TransportKind.stdio, options: cwdOption },
    };
  }

  const localDevServer = workspaceRoot ? join(workspaceRoot, "lsp", "server.ts") : "";
  const repoDevServer = resolve(context.extensionPath, "..", "..", "lsp", "server.ts");
  const devTarget =
    localDevServer && existsSync(localDevServer)
      ? localDevServer
      : existsSync(repoDevServer)
        ? repoDevServer
        : undefined;

  if (devTarget) {
    return {
      run: { command: "bun", args: ["run", devTarget], options: cwdOption },
      debug: { command: "bun", args: ["run", devTarget], options: cwdOption },
    };
  }

  return undefined;
}

async function startLanguageClient(context: vscode.ExtensionContext): Promise<void> {
  const serverOptions = resolveServerOptions(context);
  if (!serverOptions) {
    const msg =
      "PulsarScript Language Server could not find dist/server.js or lsp/server.ts. Run `bun run build:vscode` or set `pulsarscript.serverCommand`.";
    outputChannel?.appendLine(msg);
    void vscode.window.showErrorMessage(msg);
    return;
  }

  const config = vscode.workspace.getConfiguration("pulsarscript");
  const manifestPath = config.get<string>("manifestPath", "");

  const clientOptions: LanguageClientOptions = {
    documentSelector: [{ scheme: "file", language: "pulsarscript" }],
    synchronize: {
      fileEvents: vscode.workspace.createFileSystemWatcher("**/*.{puls,poo,json}"),
    },
    initializationOptions: {
      manifestPath,
    },
    outputChannel,
  };

  client = new LanguageClient("pulsarscript", "PulsarScript Language Server", serverOptions, clientOptions);
  await client.start();
}

async function restartLanguageClient(context: vscode.ExtensionContext): Promise<void> {
  if (client) {
    const prev = client;
    client = undefined;
    await prev.stop();
  }
  await startLanguageClient(context);
}

export function activate(context: vscode.ExtensionContext): void {
  outputChannel = vscode.window.createOutputChannel("PulsarScript Language Server");
  context.subscriptions.push(outputChannel);

  context.subscriptions.push(
    vscode.commands.registerCommand("pulsarscript.restartServer", async () => {
      await restartLanguageClient(context);
      void vscode.window.showInformationMessage("PulsarScript Language Server restarted.");
    }),
    vscode.commands.registerCommand("pulsarscript.showOutput", () => {
      outputChannel?.show(true);
    }),
    vscode.workspace.onDidChangeConfiguration(async (event) => {
      if (event.affectsConfiguration("pulsarscript.serverCommand")) {
        await restartLanguageClient(context);
        return;
      }
      if (event.affectsConfiguration("pulsarscript.manifestPath") && client) {
        const manifestPath = vscode.workspace.getConfiguration("pulsarscript").get<string>("manifestPath", "");
        await client.sendNotification("workspace/didChangeConfiguration", {
          settings: { pulsarscript: { manifestPath } },
        });
      }
    }),
    {
      dispose: () => {
        void client?.stop();
      },
    },
  );

  void startLanguageClient(context);
}

export function deactivate(): Promise<void> | undefined {
  return client?.stop();
}
