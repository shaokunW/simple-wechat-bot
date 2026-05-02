import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export async function openUrlInBrowser(url: string): Promise<void> {
  const command = getOpenCommand();

  await execFileAsync(command.name, [...command.args, url]);
}

function getOpenCommand(): { readonly name: string; readonly args: readonly string[] } {
  if (process.platform === "darwin") {
    return { name: "open", args: [] };
  }

  if (process.platform === "win32") {
    return { name: "cmd", args: ["/c", "start", ""] };
  }

  return { name: "xdg-open", args: [] };
}
