import { randomBytes } from "node:crypto";

export function createWechatUin(): string {
  const uin = randomBytes(4).readUInt32BE(0);

  return Buffer.from(String(uin)).toString("base64");
}

export function encodeClientVersion(channelVersion: string): number {
  const versionParts = channelVersion.split(".");

  if (versionParts.length !== 3) {
    throw new Error(`Invalid channel version: ${channelVersion}`);
  }

  const [major, minor, patch] = versionParts.map((part) => {
    const value = Number(part);

    if (!Number.isInteger(value) || value < 0 || value > 255) {
      throw new Error(`Invalid channel version: ${channelVersion}`);
    }

    return value;
  });

  return (major << 16) | (minor << 8) | patch;
}
