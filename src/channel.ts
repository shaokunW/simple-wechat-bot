import { randomUUID } from "node:crypto";

import chalk from "chalk";

import type { WechatApiClient, WechatMessage } from "./api/wecaht/client.ts";
import {
  convertSilkToVoiceVideo,
  decodeReceivedImageBody,
  decodeReceivedMediaBody,
  prepareMediaUpload,
} from "./api/wecaht/media.ts";
import type { SessionStore, WechatSession } from "./session.ts";

const initialLongPollTimeoutMs = 40_000;
const longPollTimeoutPaddingMs = 5_000;
const temporaryRetryDelayMs = 2_000;
const repeatedFailureDelayMs = 30_000;
const expiredSessionPauseMs = 60 * 60 * 1_000;
const repeatedFailureThreshold = 3;
const wechatSilkEncodeType = 6;
const wechatSilkSampleRate = 24_000;

const WechatMessageItemType = {
  Text: 1,
  Image: 2,
  Voice: 3,
  File: 4,
  Video: 5,
} as const;

const WechatMediaType = {
  Image: 1,
  Video: 2,
  File: 3,
  Voice: 4,
} as const;

type ReceivedMediaRef = {
  readonly fullUrl?: string;
  readonly encryptQueryParam?: string;
  readonly aeskeyHex?: string;
};

export async function runChannelLongPoll(params: {
  readonly apiClient: WechatApiClient;
  readonly sessionStore: SessionStore;
  readonly session: WechatSession;
  readonly wechatUin: string;
  readonly useVideoForVoice: boolean;
  readonly voiceVideoTitle: string;
}): Promise<void> {
  const channelState = params.sessionStore.loadChannelState();
  let getUpdatesBuf = channelState.getUpdatesBuf;
  let longPollTimeoutMs = initialLongPollTimeoutMs;
  let consecutiveFailures = 0;

  console.log(chalk.green("Long poll started."));

  for (;;) {
    try {
      const updates = await params.apiClient.getUpdates({
        session: params.session,
        wechatUin: params.wechatUin,
        getUpdatesBuf,
        timeoutMs: longPollTimeoutMs + longPollTimeoutPaddingMs,
      });

      console.log(`getupdates: ${JSON.stringify(updates.raw)}`);

      if (updates.ret === -14 || updates.errcode === -14) {
        console.log(chalk.yellow("Session expired. Run \"botwx login\" again."));
        await sleep(expiredSessionPauseMs);
        continue;
      }

      if (updates.ret !== 0) {
        throw new Error(`getupdates failed: ret=${updates.ret} errcode=${updates.errcode ?? ""} ${updates.errmsg ?? ""}`);
      }

      consecutiveFailures = 0;
      getUpdatesBuf = updates.getUpdatesBuf;
      params.sessionStore.saveChannelState({ getUpdatesBuf });

      if (updates.longPollingTimeoutMs !== undefined) {
        longPollTimeoutMs = updates.longPollingTimeoutMs;
      }

      for (const message of updates.messages) {
        await handleMessage({
          apiClient: params.apiClient,
          sessionStore: params.sessionStore,
          session: params.session,
          wechatUin: params.wechatUin,
          useVideoForVoice: params.useVideoForVoice,
          voiceVideoTitle: params.voiceVideoTitle,
          message,
        });
      }
    } catch (error) {
      consecutiveFailures += 1;
      const delayMs =
        consecutiveFailures >= repeatedFailureThreshold ? repeatedFailureDelayMs : temporaryRetryDelayMs;

      console.log(chalk.yellow(`Long poll failed. Retry in ${delayMs / 1_000}s.`));
      console.log(error instanceof Error ? error.message : String(error));
      await sleep(delayMs);
    }
  }
}

async function handleMessage(params: {
  readonly apiClient: WechatApiClient;
  readonly sessionStore: SessionStore;
  readonly session: WechatSession;
  readonly wechatUin: string;
  readonly useVideoForVoice: boolean;
  readonly voiceVideoTitle: string;
  readonly message: WechatMessage;
}): Promise<void> {
  const itemList = params.message.raw.item_list;

  if (!Array.isArray(itemList)) {
    return;
  }

  for (const item of itemList) {
    if (!isObject(item)) {
      continue;
    }

    await handleMessageItem({
      apiClient: params.apiClient,
      sessionStore: params.sessionStore,
      session: params.session,
      wechatUin: params.wechatUin,
      useVideoForVoice: params.useVideoForVoice,
      voiceVideoTitle: params.voiceVideoTitle,
      message: params.message,
      item,
    });
  }
}

async function handleMessageItem(params: {
  readonly apiClient: WechatApiClient;
  readonly sessionStore: SessionStore;
  readonly session: WechatSession;
  readonly wechatUin: string;
  readonly useVideoForVoice: boolean;
  readonly voiceVideoTitle: string;
  readonly message: WechatMessage;
  readonly item: Record<string, unknown>;
}): Promise<void> {
  switch (params.item.type) {
    case WechatMessageItemType.Text:
      await handleTextItem(params);
      break;
    case WechatMessageItemType.Image:
      await handleImageItem(params);
      break;
    case WechatMessageItemType.Voice:
      await handleVoiceItem(params);
      break;
    case WechatMessageItemType.File:
      await handleFileItem(params);
      break;
    case WechatMessageItemType.Video:
      await handleVideoItem(params);
      break;
    default:
      console.log(`skip unsupported item type: ${String(params.item.type)}`);
      break;
  }
}

async function handleTextItem(params: {
  readonly apiClient: WechatApiClient;
  readonly sessionStore: SessionStore;
  readonly session: WechatSession;
  readonly wechatUin: string;
  readonly useVideoForVoice: boolean;
  readonly voiceVideoTitle: string;
  readonly message: WechatMessage;
  readonly item: Record<string, unknown>;
}): Promise<void> {
  const text = extractTextFromItem(params.item);

  if (text.length === 0) {
    return;
  }

  console.log(`recv text ${params.message.fromUserId}: ${text}`);

  await sendEchoText({
    apiClient: params.apiClient,
    session: params.session,
    wechatUin: params.wechatUin,
    message: params.message,
    text,
    label: "text",
  });
}

async function sendEchoText(params: {
  readonly apiClient: WechatApiClient;
  readonly session: WechatSession;
  readonly wechatUin: string;
  readonly message: WechatMessage;
  readonly text: string;
  readonly label: string;
}): Promise<void> {
  await params.apiClient.sendTextMessage({
    session: params.session,
    wechatUin: params.wechatUin,
    toUserId: params.message.fromUserId,
    contextToken: params.message.contextToken,
    clientId: randomUUID(),
    text: params.text,
  });

  console.log(`sent ${params.label} ${params.message.fromUserId}: ${params.text}`);
}

async function handleImageItem(params: {
  readonly apiClient: WechatApiClient;
  readonly sessionStore: SessionStore;
  readonly session: WechatSession;
  readonly wechatUin: string;
  readonly useVideoForVoice: boolean;
  readonly voiceVideoTitle: string;
  readonly message: WechatMessage;
  readonly item: Record<string, unknown>;
}): Promise<void> {
  const image = readImageItem(params.item);

  if (image === undefined) {
    console.log(`recv image ${params.message.fromUserId}: missing image_item`);
    return;
  }

  console.log(
    `recv image ${params.message.fromUserId}: ${formatImageSize(image.thumbWidth, image.thumbHeight)} ${image.media.fullUrl ?? "<no full_url>"}`.trim(),
  );

  console.log(
    `image debug: aeskey=${maskAeskey(image.media.aeskeyHex)} fullUrl=${image.media.fullUrl === undefined ? "missing" : image.media.fullUrl.length} encryptQueryParam=${image.media.encryptQueryParam === undefined ? "missing" : image.media.encryptQueryParam.length}`,
  );

  const downloadedBody = await params.apiClient.downloadCdnMedia(image.media);
  console.log(`image debug: downloaded=${downloadedBody.byteLength} signature=${readSignatureHex(downloadedBody)}`);

  const decodedImage = decodeReceivedImageBody(downloadedBody, image.media.aeskeyHex);
  console.log(
    `image debug: decode=${decodedImage.source} plain=${decodedImage.body.byteLength} signature=${decodedImage.signatureHex}`,
  );

  const upload = prepareMediaUpload(decodedImage.body);
  console.log(
    `image debug: upload filekey=${upload.filekey} rawsize=${upload.rawsize} filesize=${upload.filesize} md5=${upload.rawfilemd5} aeskey=${maskAeskey(upload.aeskeyHex)}`,
  );

  const uploadUrlResponse = await params.apiClient.getUploadUrl({
    session: params.session,
    wechatUin: params.wechatUin,
    toUserId: params.message.fromUserId,
    mediaType: WechatMediaType.Image,
    upload,
  });
  console.log(`image debug: getuploadurl=${JSON.stringify(uploadUrlResponse.raw)}`);

  const uploadResponse = await params.apiClient.uploadMedia({
    upload,
    uploadUrlResponse,
  });
  console.log(
    `image debug: cdn upload status=${uploadResponse.status} encryptedParamLength=${uploadResponse.encryptedParam.length} headers=${JSON.stringify(uploadResponse.rawHeaders)}`,
  );

  const sendResponse = await params.apiClient.sendImageMessage({
    session: params.session,
    wechatUin: params.wechatUin,
    toUserId: params.message.fromUserId,
    contextToken: params.message.contextToken,
    clientId: randomUUID(),
    encryptedParam: uploadResponse.encryptedParam,
    aeskeyHex: upload.aeskeyHex,
    midSize: upload.filesize,
  });
  console.log(`image debug: sendmessage=${JSON.stringify(sendResponse)}`);

  console.log(`sent image ${params.message.fromUserId}: ${upload.filesize} bytes`);
}

async function handleVoiceItem(params: {
  readonly apiClient: WechatApiClient;
  readonly sessionStore: SessionStore;
  readonly session: WechatSession;
  readonly wechatUin: string;
  readonly useVideoForVoice: boolean;
  readonly voiceVideoTitle: string;
  readonly message: WechatMessage;
  readonly item: Record<string, unknown>;
}): Promise<void> {
  const voice = readVoiceItem(params.item);

  if (voice === undefined) {
    console.log(`recv voice ${params.message.fromUserId}: missing voice_item`);
    return;
  }

  console.log(
    `recv voice ${params.message.fromUserId}: playtime=${voice.playtime ?? "<unknown>"}ms sampleRate=${voice.sampleRate ?? "<unknown>"} textLength=${voice.text.length}`,
  );

  if (!hasDownloadableMedia(voice.media)) {
    console.log(`recv voice ${params.message.fromUserId}: missing media full_url and encrypt_query_param`);

    if (voice.text.length > 0) {
      await sendEchoText({
        apiClient: params.apiClient,
        session: params.session,
        wechatUin: params.wechatUin,
        message: params.message,
        text: voice.text,
        label: "voice text",
      });
    }

    return;
  }

  const downloadedBody = await params.apiClient.downloadCdnMedia(voice.media);
  console.log(`voice debug: downloaded=${downloadedBody.byteLength} signature=${readSignatureHex(downloadedBody)}`);

  const decodedVoice = decodeReceivedMediaBody(downloadedBody, voice.media.aeskeyHex);
  const voiceBaseName = String(params.message.raw.message_id ?? randomUUID());
  const silkFileName = `${voiceBaseName}.silk`;
  const savedPath = params.sessionStore.saveMediaFile(silkFileName, decodedVoice.body);
  console.log(
    `voice debug: decode=${decodedVoice.source} bytes=${decodedVoice.body.byteLength} signature=${decodedVoice.signatureHex} saved=${savedPath}`,
  );

  if (params.useVideoForVoice) {
    const voiceVideo = await prepareVoiceVideoFile({
      sessionStore: params.sessionStore,
      fileBaseName: voiceBaseName,
      silkBody: decodedVoice.body,
      sampleRate: voice.sampleRate ?? wechatSilkSampleRate,
      title: params.voiceVideoTitle,
    });

    const upload = prepareMediaUpload(voiceVideo.body);
    console.log(
      `voice video debug: upload filekey=${upload.filekey} rawsize=${upload.rawsize} filesize=${upload.filesize} md5=${upload.rawfilemd5} aeskey=${maskAeskey(upload.aeskeyHex)}`,
    );

    const uploadUrlResponse = await params.apiClient.getUploadUrl({
      session: params.session,
      wechatUin: params.wechatUin,
      toUserId: params.message.fromUserId,
      mediaType: WechatMediaType.Video,
      upload,
    });
    console.log(`voice video debug: getuploadurl=${JSON.stringify(uploadUrlResponse.raw)}`);

    const uploadResponse = await params.apiClient.uploadMedia({
      upload,
      uploadUrlResponse,
    });
    console.log(
      `voice video debug: cdn upload status=${uploadResponse.status} encryptedParamLength=${uploadResponse.encryptedParam.length} headers=${JSON.stringify(uploadResponse.rawHeaders)}`,
    );

    const sendResponse = await params.apiClient.sendVideoMessage({
      session: params.session,
      wechatUin: params.wechatUin,
      toUserId: params.message.fromUserId,
      contextToken: params.message.contextToken,
      clientId: randomUUID(),
      encryptedParam: uploadResponse.encryptedParam,
      aesKeyForMessage: Buffer.from(upload.aeskeyHex).toString("base64"),
      videoSize: upload.filesize,
    });
    console.log(`voice video debug: sendmessage=${JSON.stringify(sendResponse)}`);
    console.log(`sent voice as video ${params.message.fromUserId}: ${voiceVideo.fileName} ${upload.filesize} bytes`);
    return;
  }

  const upload = prepareMediaUpload(decodedVoice.body);
  console.log(
    `voice debug: upload filekey=${upload.filekey} rawsize=${upload.rawsize} filesize=${upload.filesize} md5=${upload.rawfilemd5} aeskey=${maskAeskey(upload.aeskeyHex)}`,
  );

  const uploadUrlResponse = await params.apiClient.getUploadUrl({
    session: params.session,
    wechatUin: params.wechatUin,
    toUserId: params.message.fromUserId,
    mediaType: WechatMediaType.Voice,
    upload,
  });
  console.log(`voice debug: getuploadurl=${JSON.stringify(uploadUrlResponse.raw)}`);

  const uploadResponse = await params.apiClient.uploadMedia({
    upload,
    uploadUrlResponse,
  });
  console.log(
    `voice debug: cdn upload status=${uploadResponse.status} encryptedParamLength=${uploadResponse.encryptedParam.length} headers=${JSON.stringify(uploadResponse.rawHeaders)}`,
  );

  const aesKeyForMessage = Buffer.from(upload.aeskeyHex).toString("base64");

  const sendResponse = await params.apiClient.sendVoiceMessage({
    session: params.session,
    wechatUin: params.wechatUin,
    toUserId: params.message.fromUserId,
    contextToken: params.message.contextToken,
    clientId: randomUUID(),
    encryptedParam: uploadResponse.encryptedParam,
    aesKeyForMessage,
    encodeType: wechatSilkEncodeType,
    sampleRate: wechatSilkSampleRate,
    playtime: voice.playtime ?? 0,
  });
  console.log(`voice debug: sendmessage=${JSON.stringify(sendResponse)}`);

  console.log(`sent voice ${params.message.fromUserId}: ${upload.filesize} bytes`);
}

async function prepareVoiceVideoFile(params: {
  readonly sessionStore: SessionStore;
  readonly fileBaseName: string;
  readonly silkBody: Buffer;
  readonly sampleRate: number;
  readonly title: string;
}): Promise<{ readonly fileName: string; readonly body: Buffer }> {
  const videoBody = await convertSilkToVoiceVideo(params.silkBody, params.sampleRate, params.title);
  const videoFileName = `${params.fileBaseName}.mp4`;
  const videoPath = params.sessionStore.saveMediaFile(videoFileName, videoBody);

  console.log(
    `voice video debug: mp4 title=${params.title} sampleRate=${params.sampleRate} bytes=${videoBody.byteLength} signature=${readSignatureHex(videoBody)} saved=${videoPath}`,
  );

  return {
    fileName: videoFileName,
    body: videoBody,
  };
}

async function handleFileItem(params: {
  readonly apiClient: WechatApiClient;
  readonly sessionStore: SessionStore;
  readonly session: WechatSession;
  readonly wechatUin: string;
  readonly useVideoForVoice: boolean;
  readonly message: WechatMessage;
  readonly item: Record<string, unknown>;
}): Promise<void> {
  const file = readFileItem(params.item);

  if (file === undefined) {
    console.log(`recv file ${params.message.fromUserId}: missing file_item`);
    return;
  }

  if (!hasDownloadableMedia(file.media)) {
    console.log(`recv file ${params.message.fromUserId}: missing media full_url and encrypt_query_param`);
    return;
  }

  console.log(
    `recv file ${params.message.fromUserId}: ${file.fileName} len=${file.len ?? "<unknown>"} fullUrl=${file.media.fullUrl === undefined ? "missing" : file.media.fullUrl.length}`,
  );

  const downloadedBody = await params.apiClient.downloadCdnMedia(file.media);
  console.log(`file debug: downloaded=${downloadedBody.byteLength} signature=${readSignatureHex(downloadedBody)}`);

  const decodedFile = decodeReceivedMediaBody(downloadedBody, file.media.aeskeyHex);
  const savedPath = params.sessionStore.saveMediaFile(file.fileName, decodedFile.body);
  console.log(
    `file debug: decode=${decodedFile.source} bytes=${decodedFile.body.byteLength} signature=${decodedFile.signatureHex} saved=${savedPath}`,
  );

  await sendFilePingPong({
    apiClient: params.apiClient,
    session: params.session,
    wechatUin: params.wechatUin,
    message: params.message,
    fileName: file.fileName,
    body: decodedFile.body,
    label: "file",
  });
}

async function sendFilePingPong(params: {
  readonly apiClient: WechatApiClient;
  readonly session: WechatSession;
  readonly wechatUin: string;
  readonly message: WechatMessage;
  readonly fileName: string;
  readonly body: Buffer;
  readonly label: string;
}): Promise<void> {
  const upload = prepareMediaUpload(params.body);
  console.log(
    `${params.label} debug: upload filekey=${upload.filekey} rawsize=${upload.rawsize} filesize=${upload.filesize} md5=${upload.rawfilemd5} aeskey=${maskAeskey(upload.aeskeyHex)}`,
  );

  const uploadUrlResponse = await params.apiClient.getUploadUrl({
    session: params.session,
    wechatUin: params.wechatUin,
    toUserId: params.message.fromUserId,
    mediaType: WechatMediaType.File,
    upload,
  });
  console.log(`${params.label} debug: getuploadurl=${JSON.stringify(uploadUrlResponse.raw)}`);

  const uploadResponse = await params.apiClient.uploadMedia({
    upload,
    uploadUrlResponse,
  });
  console.log(
    `${params.label} debug: cdn upload status=${uploadResponse.status} encryptedParamLength=${uploadResponse.encryptedParam.length} headers=${JSON.stringify(uploadResponse.rawHeaders)}`,
  );

  const sendResponse = await params.apiClient.sendFileMessage({
    session: params.session,
    wechatUin: params.wechatUin,
    toUserId: params.message.fromUserId,
    contextToken: params.message.contextToken,
    clientId: randomUUID(),
    encryptedParam: uploadResponse.encryptedParam,
    aesKeyForMessage: Buffer.from(upload.aeskeyHex).toString("base64"),
    fileName: params.fileName,
    rawsize: upload.rawsize,
  });
  console.log(`${params.label} debug: send file message=${JSON.stringify(sendResponse)}`);
  console.log(`sent ${params.label} ${params.message.fromUserId}: ${params.fileName} ${upload.rawsize} bytes`);
}

async function handleVideoItem(params: {
  readonly apiClient: WechatApiClient;
  readonly sessionStore: SessionStore;
  readonly session: WechatSession;
  readonly wechatUin: string;
  readonly useVideoForVoice: boolean;
  readonly message: WechatMessage;
  readonly item: Record<string, unknown>;
}): Promise<void> {
  const video = readVideoItem(params.item);

  if (video === undefined) {
    console.log(`recv video ${params.message.fromUserId}: missing video_item`);
    return;
  }

  if (!hasDownloadableMedia(video.media)) {
    console.log(`recv video ${params.message.fromUserId}: missing media full_url and encrypt_query_param`);
    return;
  }

  console.log(
    `recv video ${params.message.fromUserId}: size=${video.videoSize ?? "<unknown>"} fullUrl=${video.media.fullUrl === undefined ? "missing" : video.media.fullUrl.length}`,
  );

  const downloadedBody = await params.apiClient.downloadCdnMedia(video.media);
  console.log(`video debug: downloaded=${downloadedBody.byteLength} signature=${readSignatureHex(downloadedBody)}`);

  const decodedVideo = decodeReceivedMediaBody(downloadedBody, video.media.aeskeyHex);
  const videoFileName = `${String(params.message.raw.message_id ?? randomUUID())}.mp4`;
  const savedPath = params.sessionStore.saveMediaFile(videoFileName, decodedVideo.body);
  console.log(
    `video debug: decode=${decodedVideo.source} bytes=${decodedVideo.body.byteLength} signature=${decodedVideo.signatureHex} saved=${savedPath}`,
  );

  const upload = prepareMediaUpload(decodedVideo.body);
  console.log(
    `video debug: upload filekey=${upload.filekey} rawsize=${upload.rawsize} filesize=${upload.filesize} md5=${upload.rawfilemd5} aeskey=${maskAeskey(upload.aeskeyHex)}`,
  );

  const uploadUrlResponse = await params.apiClient.getUploadUrl({
    session: params.session,
    wechatUin: params.wechatUin,
    toUserId: params.message.fromUserId,
    mediaType: WechatMediaType.Video,
    upload,
  });
  console.log(`video debug: getuploadurl=${JSON.stringify(uploadUrlResponse.raw)}`);

  const uploadResponse = await params.apiClient.uploadMedia({
    upload,
    uploadUrlResponse,
  });
  console.log(
    `video debug: cdn upload status=${uploadResponse.status} encryptedParamLength=${uploadResponse.encryptedParam.length} headers=${JSON.stringify(uploadResponse.rawHeaders)}`,
  );

  const sendResponse = await params.apiClient.sendVideoMessage({
    session: params.session,
    wechatUin: params.wechatUin,
    toUserId: params.message.fromUserId,
    contextToken: params.message.contextToken,
    clientId: randomUUID(),
    encryptedParam: uploadResponse.encryptedParam,
    aesKeyForMessage: Buffer.from(upload.aeskeyHex).toString("base64"),
    videoSize: upload.filesize,
  });
  console.log(`video debug: sendmessage=${JSON.stringify(sendResponse)}`);

  console.log(`sent video ${params.message.fromUserId}: ${upload.filesize} bytes`);
}

async function handleVoiceTextFallback(params: {
  readonly apiClient: WechatApiClient;
  readonly session: WechatSession;
  readonly wechatUin: string;
  readonly message: WechatMessage;
  readonly text: string;
}): Promise<void> {
  if (params.text.length > 0) {
    await sendEchoText({
      apiClient: params.apiClient,
      session: params.session,
      wechatUin: params.wechatUin,
      message: params.message,
      text: params.text,
      label: "voice text",
    });
  }
}

function extractTextFromItem(item: Record<string, unknown>): string {
  if (!isObject(item.text_item)) {
    return "";
  }

  const text = item.text_item.text;

  return typeof text === "string" ? text : "";
}

function formatImageSize(width: number | undefined, height: number | undefined): string {
  if (width === undefined || height === undefined) {
    return "";
  }

  return `${width}x${height}`;
}

function readImageItem(item: Record<string, unknown>):
  | {
      readonly fullUrl: string;
      readonly media: ReceivedMediaRef;
      readonly thumbWidth?: number;
      readonly thumbHeight?: number;
    }
  | undefined {
  if (!isObject(item.image_item)) {
    return undefined;
  }

  const media = item.image_item.media;
  const mediaRef = readReceivedMediaRef(media, item.image_item);

  if (!hasDownloadableMedia(mediaRef)) {
    return undefined;
  }

  return {
    fullUrl: mediaRef.fullUrl ?? "",
    media: mediaRef,
    thumbWidth: typeof item.image_item.thumb_width === "number" ? item.image_item.thumb_width : undefined,
    thumbHeight: typeof item.image_item.thumb_height === "number" ? item.image_item.thumb_height : undefined,
  };
}

function readVoiceItem(item: Record<string, unknown>):
  | {
      readonly text: string;
      readonly media: ReceivedMediaRef;
      readonly encodeType?: number;
      readonly playtime?: number;
      readonly sampleRate?: number;
    }
  | undefined {
  if (!isObject(item.voice_item)) {
    return undefined;
  }

  const media = item.voice_item.media;

  return {
    text: typeof item.voice_item.text === "string" ? item.voice_item.text : "",
    media: readReceivedMediaRef(media),
    encodeType: typeof item.voice_item.encode_type === "number" ? item.voice_item.encode_type : undefined,
    playtime: typeof item.voice_item.playtime === "number" ? item.voice_item.playtime : undefined,
    sampleRate: typeof item.voice_item.sample_rate === "number" ? item.voice_item.sample_rate : undefined,
  };
}

function readFileItem(item: Record<string, unknown>):
  | {
      readonly fileName: string;
      readonly len?: string;
      readonly media: ReceivedMediaRef;
    }
  | undefined {
  if (!isObject(item.file_item)) {
    return undefined;
  }

  const media = item.file_item.media;
  const fileName = typeof item.file_item.file_name === "string" && item.file_item.file_name.length > 0
    ? item.file_item.file_name
    : `${randomUUID()}.bin`;

  return {
    fileName,
    len: typeof item.file_item.len === "string" ? item.file_item.len : undefined,
    media: readReceivedMediaRef(media),
  };
}

function readVideoItem(item: Record<string, unknown>):
  | {
      readonly videoSize?: number;
      readonly media: ReceivedMediaRef;
    }
  | undefined {
  if (!isObject(item.video_item)) {
    return undefined;
  }

  const media = item.video_item.media;

  return {
    videoSize: typeof item.video_item.video_size === "number" ? item.video_item.video_size : undefined,
    media: readReceivedMediaRef(media, item.video_item),
  };
}

function readReceivedMediaRef(media: unknown, owner?: Record<string, unknown>): ReceivedMediaRef {
  const fullUrl = isObject(media) && typeof media.full_url === "string" && media.full_url.length > 0 ? media.full_url : undefined;
  const encryptQueryParam =
    isObject(media) && typeof media.encrypt_query_param === "string" && media.encrypt_query_param.length > 0
      ? media.encrypt_query_param
      : undefined;
  const ownerAeskey = owner?.aeskey;

  return {
    fullUrl,
    encryptQueryParam,
    aeskeyHex:
      typeof ownerAeskey === "string" && isAeskeyHex(ownerAeskey) ? ownerAeskey : readMediaAeskeyHex(media),
  };
}

function hasDownloadableMedia(media: ReceivedMediaRef): boolean {
  return media.fullUrl !== undefined || media.encryptQueryParam !== undefined;
}

function readMediaAeskeyHex(media: unknown): string | undefined {
  if (!isObject(media) || typeof media.aes_key !== "string") {
    return undefined;
  }

  const decodedKey = Buffer.from(media.aes_key, "base64").toString("utf8");

  if (isAeskeyHex(decodedKey)) {
    return decodedKey;
  }

  if (isAeskeyHex(media.aes_key)) {
    return media.aes_key;
  }

  return undefined;
}

function isAeskeyHex(value: string): boolean {
  return /^[0-9a-fA-F]{32}$/.test(value);
}

function readSignatureHex(body: Buffer): string {
  return body.subarray(0, 16).toString("hex");
}

function maskAeskey(aeskey: string | undefined): string {
  if (aeskey === undefined) {
    return "<missing>";
  }

  return `${aeskey.slice(0, 6)}...${aeskey.slice(-4)}`;
}

async function sleep(milliseconds: number): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
