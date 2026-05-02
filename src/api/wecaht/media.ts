import { execFile } from "node:child_process";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { decode as decodeSilk } from "silk-wasm";

const execFileAsync = promisify(execFile);

export type PreparedMediaUpload = {
  readonly filekey: string;
  readonly aeskeyHex: string;
  readonly rawsize: number;
  readonly rawfilemd5: string;
  readonly filesize: number;
  readonly encryptedBody: Buffer;
};

export type DecodedImageBody = {
  readonly body: Buffer;
  readonly source: "plain" | "decrypted";
  readonly signatureHex: string;
};

export type DecodedMediaBody = {
  readonly body: Buffer;
  readonly source: "downloaded" | "decrypted";
  readonly signatureHex: string;
};

export function prepareMediaUpload(plainBody: Buffer): PreparedMediaUpload {
  const aeskeyHex = randomBytes(16).toString("hex");
  const encryptedBody = encryptAes128Ecb(plainBody, aeskeyHex);

  return {
    filekey: randomBytes(16).toString("hex"),
    aeskeyHex,
    rawsize: plainBody.byteLength,
    rawfilemd5: createHash("md5").update(plainBody).digest("hex"),
    filesize: encryptedBody.byteLength,
    encryptedBody,
  };
}

export function aesKeyHexToMessageKey(aeskeyHex: string): string {
  return Buffer.from(aeskeyHex).toString("base64");
}

export function decodeReceivedImageBody(downloadedBody: Buffer, aeskeyHex: string | undefined): DecodedImageBody {
  if (isKnownImageBody(downloadedBody)) {
    return {
      body: downloadedBody,
      source: "plain",
      signatureHex: readSignatureHex(downloadedBody),
    };
  }

  if (aeskeyHex === undefined) {
    throw new Error("Downloaded image is encrypted but image aeskey is missing.");
  }

  const decryptedBody = decryptAes128Ecb(downloadedBody, aeskeyHex);

  if (!isKnownImageBody(decryptedBody)) {
    throw new Error("Downloaded image could not be decrypted into a known image format.");
  }

  return {
    body: decryptedBody,
    source: "decrypted",
    signatureHex: readSignatureHex(decryptedBody),
  };
}

export function decodeReceivedMediaBody(downloadedBody: Buffer, aeskeyHex: string | undefined): DecodedMediaBody {
  if (isKnownPlainMediaBody(downloadedBody)) {
    return {
      body: downloadedBody,
      source: "downloaded",
      signatureHex: readSignatureHex(downloadedBody),
    };
  }

  if (aeskeyHex === undefined) {
    return {
      body: downloadedBody,
      source: "downloaded",
      signatureHex: readSignatureHex(downloadedBody),
    };
  }

  const decryptedBody = decryptAes128Ecb(downloadedBody, aeskeyHex);

  return {
    body: decryptedBody,
    source: "decrypted",
    signatureHex: readSignatureHex(decryptedBody),
  };
}

export async function convertSilkToWav(silkBody: Buffer, sampleRate: number): Promise<Buffer> {
  const decoded = await decodeSilk(silkBody, sampleRate);
  const pcmBody = Buffer.from(decoded.data);

  return createWavBody(pcmBody, sampleRate);
}

export async function convertSilkToVoiceVideo(silkBody: Buffer, sampleRate: number, title: string): Promise<Buffer> {
  const wavBody = await convertSilkToWav(silkBody, sampleRate);

  return convertWavToVoiceVideo(wavBody, title);
}

async function convertWavToVoiceVideo(wavBody: Buffer, title: string): Promise<Buffer> {
  const tempDir = await mkdtemp(join(tmpdir(), "botwx-voice-video-"));
  const coverPath = join(tempDir, "cover.svg.png");
  const wavPath = join(tempDir, "voice.wav");
  const mp4Path = join(tempDir, "voice.mp4");

  try {
    await writeFile(wavPath, wavBody);
    await renderTitleCoverPng(tempDir, title);
    await execFileAsync(
      "ffmpeg",
      [
        "-y",
        "-loop",
        "1",
        "-i",
        coverPath,
        "-i",
        wavPath,
        "-shortest",
        "-c:v",
        "libx264",
        "-tune",
        "stillimage",
        "-pix_fmt",
        "yuv420p",
        "-profile:v",
        "baseline",
        "-level",
        "3.0",
        "-c:a",
        "aac",
        "-ac",
        "1",
        "-ar",
        "44100",
        "-b:a",
        "64k",
        "-movflags",
        "+faststart",
        mp4Path,
      ],
      {
        maxBuffer: 4 * 1024 * 1024,
      },
    );

    return await readFile(mp4Path);
  } catch (error) {
    if (isMissingExecutableError(error)) {
      throw new Error("ffmpeg and qlmanage are required to convert voice to titled mp4 video. Install them or set useVideoForVoice=false.");
    }

    throw error;
  } finally {
    await rm(tempDir, { force: true, recursive: true });
  }
}

async function renderTitleCoverPng(tempDir: string, title: string): Promise<void> {
  const svgPath = join(tempDir, "cover.svg");

  await writeFile(svgPath, createTitleCoverSvg(title));
  await execFileAsync("qlmanage", ["-t", "-s", "320", "-o", tempDir, svgPath], {
    maxBuffer: 4 * 1024 * 1024,
  });

  const pngPath = `${svgPath}.png`;

  if (!existsSync(pngPath)) {
    throw new Error("qlmanage did not create the voice video cover image.");
  }
}

function createTitleCoverSvg(title: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320" viewBox="0 0 320 320">
  <rect width="320" height="320" fill="black"/>
  <text x="160" y="160" dominant-baseline="middle" text-anchor="middle" fill="white" font-family="PingFang SC, Hiragino Sans GB, Arial Unicode MS, sans-serif" font-size="72" font-weight="700">${escapeXml(title)}</text>
</svg>
`;
}

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\"", "&quot;")
    .replaceAll("'", "&apos;");
}

function encryptAes128Ecb(body: Buffer, aeskeyHex: string): Buffer {
  const cipher = createCipheriv("aes-128-ecb", Buffer.from(aeskeyHex, "hex"), null);

  return Buffer.concat([cipher.update(body), cipher.final()]);
}

function decryptAes128Ecb(body: Buffer, aeskeyHex: string): Buffer {
  const decipher = createDecipheriv("aes-128-ecb", Buffer.from(aeskeyHex, "hex"), null);

  return Buffer.concat([decipher.update(body), decipher.final()]);
}

function createWavBody(pcmBody: Buffer, sampleRate: number): Buffer {
  const header = Buffer.alloc(44);
  const channelCount = 1;
  const bitsPerSample = 16;
  const byteRate = sampleRate * channelCount * (bitsPerSample / 8);
  const blockAlign = channelCount * (bitsPerSample / 8);

  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + pcmBody.byteLength, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channelCount, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(pcmBody.byteLength, 40);

  return Buffer.concat([header, pcmBody]);
}

function isKnownImageBody(body: Buffer): boolean {
  return isJpeg(body) || isPng(body) || isWebp(body) || isGif(body);
}

function isKnownPlainMediaBody(body: Buffer): boolean {
  return isKnownImageBody(body) || isSilk(body);
}

function readSignatureHex(body: Buffer): string {
  return body.subarray(0, 16).toString("hex");
}

function isJpeg(body: Buffer): boolean {
  return body.length >= 3 && body[0] === 0xff && body[1] === 0xd8 && body[2] === 0xff;
}

function isPng(body: Buffer): boolean {
  return (
    body.length >= 8 &&
    body[0] === 0x89 &&
    body[1] === 0x50 &&
    body[2] === 0x4e &&
    body[3] === 0x47 &&
    body[4] === 0x0d &&
    body[5] === 0x0a &&
    body[6] === 0x1a &&
    body[7] === 0x0a
  );
}

function isWebp(body: Buffer): boolean {
  return (
    body.length >= 12 &&
    body.subarray(0, 4).toString("ascii") === "RIFF" &&
    body.subarray(8, 12).toString("ascii") === "WEBP"
  );
}

function isGif(body: Buffer): boolean {
  if (body.length < 6) {
    return false;
  }

  const signature = body.subarray(0, 6).toString("ascii");

  return signature === "GIF87a" || signature === "GIF89a";
}

function isSilk(body: Buffer): boolean {
  return body.length >= 7 && body.subarray(0, 7).toString("ascii") === "#!SILK";
}

function isMissingExecutableError(error: unknown): boolean {
  return isObject(error) && error.code === "ENOENT";
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
