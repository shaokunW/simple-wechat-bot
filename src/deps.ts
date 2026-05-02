import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { WechatApiClient } from "./api/wecaht/client.ts";
import { readWechatConfig, type WechatConfig } from "./api/wecaht/config.ts";
import { createWechatUin } from "./api/wecaht/utils.ts";
import { SessionStore } from "./session.ts";

export type AppConfig = Record<string, unknown>;

export class Deps {
  readonly config: AppConfig;
  readonly wechatConfig: WechatConfig;
  readonly wechatApiClient: WechatApiClient;
  readonly wechatUin: string;
  readonly sessionStore: SessionStore;

  constructor(configPath = "botwx.config.json") {
    this.config = readConfig(configPath);
    this.wechatConfig = readWechatConfig(this.config);
    this.wechatApiClient = new WechatApiClient(this.wechatConfig);
    this.wechatUin = createWechatUin();
    this.sessionStore = new SessionStore();
  }
}

function readConfig(configPath: string): AppConfig {
  const resolvedPath = resolve(process.cwd(), configPath);
  const rawConfig = readFileSync(resolvedPath, "utf8");
  const parsedConfig: unknown = JSON.parse(rawConfig);

  if (!isObject(parsedConfig)) {
    throw new Error(`Config file must contain a JSON object: ${resolvedPath}`);
  }

  return parsedConfig;
}

function isObject(value: unknown): value is AppConfig {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
