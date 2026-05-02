#!/usr/bin/env node

import chalk from "chalk";
import { Command } from "commander";

import type { QrcodeStatusResponse } from "./api/wecaht/client.ts";
import { openUrlInBrowser } from "./browser.ts";
import { runChannelLongPoll } from "./channel.ts";
import { Deps } from "./deps.ts";

const loginPollIntervalMs = 2_000;
const loginTimeoutMs = 120_000;

const deps = new Deps();
const program = new Command();

program
  .name("botwx")
  .description("A minimal TypeScript CLI")
  .version("0.1.0")
  .action(() => {
    runDefaultCommand(deps);
  });

program
  .command("login")
  .description("Open the WeChat bot login qrcode in a browser")
  .action(async () => {
    await runLoginCommand(deps);
  });

program
  .command("channel")
  .description("Start the WeChat bot channel long poll")
  .action(async () => {
    await runChannelCommand(deps);
  });

await program.parseAsync();

function runDefaultCommand(deps: Deps): void {
  void deps.config;
  console.log(chalk.green("hello world"));
}

async function runLoginCommand(deps: Deps): Promise<void> {
  const result = await deps.wechatApiClient.getBotQrcode();

  await openUrlInBrowser(result.qrcodeUrl);

  console.log(chalk.green("Opened login qrcode in browser."));
  console.log(`qrcode: ${result.qrcode}`);
  console.log(`qrcodeUrl: ${result.qrcodeUrl}`);

  const waitResult = await waitForLoginConfirmation(deps, result.qrcode);
  const session = readConfirmedLoginSession(waitResult);

  deps.sessionStore.saveWechatSession(session);

  console.log(chalk.green("Login confirmed."));
  console.log(`session: ${deps.sessionStore.path}`);
  console.log(JSON.stringify(waitResult.raw, null, 2));
}

async function runChannelCommand(deps: Deps): Promise<void> {
  const loadResult = deps.sessionStore.loadWechatSession();

  if (!loadResult.ok) {
    console.log(chalk.yellow(loadResult.message));
    return;
  }

  console.log(chalk.green("Resolved login session."));
  console.log(`accountId: ${loadResult.session.accountId}`);
  console.log(`userId: ${loadResult.session.userId}`);
  console.log(`baseUrl: ${loadResult.session.baseUrl}`);
  console.log(`token: ${maskToken(loadResult.session.token)}`);

  await runChannelLongPoll({
    apiClient: deps.wechatApiClient,
    sessionStore: deps.sessionStore,
    session: loadResult.session,
    wechatUin: deps.wechatUin,
    useVideoForVoice: deps.wechatConfig.useVideoForVoice,
    voiceVideoTitle: deps.wechatConfig.voiceVideoTitle,
  });
}

async function waitForLoginConfirmation(
  deps: Deps,
  qrcode: string,
): Promise<QrcodeStatusResponse> {
  const startedAt = Date.now();
  let pollingBaseUrl: string | undefined;
  let lastStatus: string | undefined;

  while (Date.now() - startedAt < loginTimeoutMs) {
    const statusResponse = await deps.wechatApiClient.getQrcodeStatus(qrcode, pollingBaseUrl);

    if (statusResponse.status !== lastStatus) {
      console.log(`status: ${statusResponse.status}`);
      lastStatus = statusResponse.status;
    }

    if (statusResponse.status === "confirmed") {
      return statusResponse;
    }

    if (statusResponse.status === "expired") {
      throw new Error("Login qrcode expired.");
    }

    if (statusResponse.status === "scaned_but_redirect" && statusResponse.baseUrl !== undefined) {
      pollingBaseUrl = statusResponse.baseUrl;
    }

    await sleep(loginPollIntervalMs);
  }

  throw new Error("Login qrcode confirmation timed out.");
}

function readConfirmedLoginSession(statusResponse: QrcodeStatusResponse): {
  readonly token: string;
  readonly baseUrl: string;
  readonly userId: string;
  readonly accountId: string;
} {
  if (
    statusResponse.botToken === undefined ||
    statusResponse.accountId === undefined ||
    statusResponse.baseUrl === undefined ||
    statusResponse.userId === undefined
  ) {
    throw new Error("Confirmed login response is missing session fields.");
  }

  return {
    token: statusResponse.botToken,
    baseUrl: statusResponse.baseUrl,
    userId: statusResponse.userId,
    accountId: statusResponse.accountId,
  };
}

async function sleep(milliseconds: number): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

function maskToken(token: string): string {
  if (token.length <= 10) {
    return "***";
  }

  return `${token.slice(0, 6)}...${token.slice(-4)}`;
}
