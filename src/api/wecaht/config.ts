import type { AppConfig } from "../../deps.ts";

import { encodeClientVersion } from "./utils.ts";

export type WechatConfig = {
  readonly baseUrl: string;
  readonly cdnBaseUrl: string;
  readonly token: string;
  readonly channelVersion: string;
  readonly clientVersion: string;
  readonly useVideoForVoice: boolean;
  readonly voiceVideoTitle: string;
};

export function readWechatConfig(config: AppConfig): WechatConfig {
  const rawWechatConfig = config.wechat;

  if (!isObject(rawWechatConfig)) {
    throw new Error("Config must contain a wechat object.");
  }

  const channelVersion = readString(rawWechatConfig, "channelVersion");

  return {
    baseUrl: readString(rawWechatConfig, "baseUrl"),
    cdnBaseUrl: readString(rawWechatConfig, "cdnBaseUrl"),
    token: readString(rawWechatConfig, "token"),
    channelVersion,
    clientVersion: String(encodeClientVersion(channelVersion)),
    useVideoForVoice: readOptionalBoolean(rawWechatConfig, "useVideoForVoice", false),
    voiceVideoTitle: readOptionalString(rawWechatConfig, "voiceVideoTitle", "语音"),
  };
}

function readString(config: Record<string, unknown>, key: string): string {
  const value = config[key];

  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`Config wechat.${key} must be a non-empty string.`);
  }

  return value;
}

function readOptionalBoolean(config: Record<string, unknown>, key: string, defaultValue: boolean): boolean {
  const value = config[key];

  if (value === undefined) {
    return defaultValue;
  }

  if (typeof value !== "boolean") {
    throw new Error(`Config wechat.${key} must be a boolean.`);
  }

  return value;
}

function readOptionalString(config: Record<string, unknown>, key: string, defaultValue: string): string {
  const value = config[key];

  if (value === undefined) {
    return defaultValue;
  }

  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`Config wechat.${key} must be a non-empty string.`);
  }

  return value;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
