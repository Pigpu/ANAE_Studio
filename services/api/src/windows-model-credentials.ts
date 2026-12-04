import { execFile } from "node:child_process";
import { join } from "node:path";

export interface CredentialProtection {
  encrypt(value: string): Promise<string>;
  decrypt(value: string): Promise<string>;
}

export function windowsCredentialProtection(): CredentialProtection | undefined {
  if (process.platform !== "win32") return undefined;
  const executable = join(process.env.SystemRoot ?? "C:/Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const prepare = "$ErrorActionPreference='Stop'; " +
    "[void][Reflection.Assembly]::LoadWithPartialName('System.Security'); " +
    "$scope=[System.Security.Cryptography.DataProtectionScope]::CurrentUser; ";
  const transform = (script: string, value: string): Promise<string> => new Promise((resolve, reject) => {
    const process = execFile(executable, ["-NoProfile", "-NonInteractive", "-Command", prepare + script], {
      windowsHide: true,
      timeout: 5000,
      maxBuffer: 64 * 1024,
    }, (error, output) => error ? reject(new Error("Windows credential protection failed.")) : resolve(output.trim()));
    process.stdin?.on("error", () => reject(new Error("Windows credential protection is unavailable.")));
    process.stdin?.end(value);
  });
  return {
    encrypt: value => transform(
      "$bytes=[Text.Encoding]::UTF8.GetBytes([Console]::In.ReadToEnd()); " +
      "try { [Console]::Out.Write([Convert]::ToBase64String([System.Security.Cryptography.ProtectedData]::Protect($bytes,$null,$scope))) } " +
      "finally { [Array]::Clear($bytes,0,$bytes.Length) }",
      value,
    ),
    decrypt: value => transform(
      "$protected=[Convert]::FromBase64String([Console]::In.ReadToEnd()); " +
      "$bytes=[System.Security.Cryptography.ProtectedData]::Unprotect($protected,$null,$scope); " +
      "try { [Console]::Out.Write([Text.Encoding]::UTF8.GetString($bytes)) } " +
      "finally { [Array]::Clear($bytes,0,$bytes.Length) }",
      value,
    ),
  };
}
