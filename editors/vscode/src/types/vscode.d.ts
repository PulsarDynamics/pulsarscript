declare module "vscode" {
  export interface Disposable {
    dispose(): unknown;
  }

  export interface OutputChannel extends Disposable {
    readonly name: string;
    append(value: string): void;
    appendLine(value: string): void;
    clear(): void;
    show(preserveFocus?: boolean): void;
    hide(): void;
  }

  export interface ExtensionContext {
    readonly subscriptions: Disposable[];
    readonly extensionPath: string;
    asAbsolutePath(relativePath: string): string;
  }

  export interface WorkspaceConfiguration {
    get<T>(section: string): T | undefined;
    get<T>(section: string, defaultValue: T): T;
  }

  export interface WorkspaceFolder {
    readonly uri: { readonly fsPath: string };
    readonly name: string;
  }

  export interface FileSystemWatcher extends Disposable {}

  export interface ConfigurationChangeEvent {
    affectsConfiguration(section: string): boolean;
  }

  export namespace workspace {
    export const workspaceFolders: readonly WorkspaceFolder[] | undefined;
    export function getConfiguration(section?: string): WorkspaceConfiguration;
    export function createFileSystemWatcher(globPattern: string): FileSystemWatcher;
    export function onDidChangeConfiguration(
      listener: (e: ConfigurationChangeEvent) => unknown,
    ): Disposable;
  }

  export namespace window {
    export function createOutputChannel(name: string): OutputChannel;
    export function showInformationMessage(message: string): Promise<string | undefined>;
    export function showErrorMessage(message: string): Promise<string | undefined>;
  }

  export namespace commands {
    export function registerCommand(
      command: string,
      callback: (...args: unknown[]) => unknown,
    ): Disposable;
  }
}
