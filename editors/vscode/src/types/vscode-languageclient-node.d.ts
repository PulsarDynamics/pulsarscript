declare module "vscode-languageclient/node" {
  import type * as vscode from "vscode";

  export enum TransportKind {
    stdio = 0,
    ipc = 1,
    pipe = 2,
    socket = 3,
  }

  export interface NodeModule {
    module: string;
    transport?: TransportKind;
    args?: string[];
    options?: { cwd?: string; env?: Record<string, string | undefined> };
  }

  export interface Executable {
    command: string;
    args?: string[];
    options?: { cwd?: string; env?: Record<string, string | undefined> };
  }

  export type ServerOptions =
    | Executable
    | NodeModule
    | { run: Executable | NodeModule; debug: Executable | NodeModule };

  export interface LanguageClientOptions {
    documentSelector?: { scheme?: string; language?: string }[];
    synchronize?: { fileEvents?: unknown };
    initializationOptions?: unknown;
    outputChannel?: vscode.OutputChannel;
  }

  export class LanguageClient {
    constructor(
      id: string,
      name: string,
      serverOptions: ServerOptions,
      clientOptions: LanguageClientOptions,
    );
    start(): Promise<void>;
    stop(): Promise<void>;
    sendNotification(method: string, params?: unknown): Promise<void>;
  }
}
