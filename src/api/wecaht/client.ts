import type { WechatSession } from "../../session.ts";
import type { WechatConfig } from "./config.ts";
import { aesKeyHexToMessageKey, type PreparedMediaUpload } from "./media.ts";

export type BotQrcodeResponse = {
  readonly qrcode: string;
  readonly qrcodeUrl: string;
  readonly raw: unknown;
};

export type QrcodeStatus = "wait" | "scaned" | "confirmed" | "expired" | "scaned_but_redirect";

export type QrcodeStatusResponse = {
  readonly status: QrcodeStatus;
  readonly botToken?: string;
  readonly accountId?: string;
  readonly baseUrl?: string;
  readonly userId?: string;
  readonly raw: unknown;
};

export type WechatMessage = {
  readonly fromUserId: string;
  readonly contextToken: string;
  readonly raw: Record<string, unknown>;
};

export type GetUpdatesResponse = {
  readonly ret: number;
  readonly errcode?: number;
  readonly errmsg?: string;
  readonly messages: readonly WechatMessage[];
  readonly getUpdatesBuf: string;
  readonly longPollingTimeoutMs?: number;
  readonly raw: unknown;
};

export type UploadUrlResponse = {
  readonly uploadParam: string;
  readonly uploadFullUrl?: string;
  readonly raw: unknown;
};

export type UploadMediaResponse = {
  readonly encryptedParam: string;
  readonly status: number;
  readonly rawHeaders: readonly [string, string][];
};

export class WechatApiClient {
  readonly #config: WechatConfig;

  constructor(config: WechatConfig) {
    this.#config = config;
  }

  async getBotQrcode(): Promise<BotQrcodeResponse> {
    const response = await this.getJson("/ilink/bot/get_bot_qrcode", {
      bot_type: "3",
    });
    const qrcode = readQrcode(response);

    return {
      qrcode,
      qrcodeUrl: readQrcodeUrl(response),
      raw: response,
    };
  }

  async getQrcodeStatus(qrcode: string, baseUrl?: string): Promise<QrcodeStatusResponse> {
    const response = await this.getJson(
      "/ilink/bot/get_qrcode_status",
      {
        qrcode,
      },
      baseUrl,
    );

    return readQrcodeStatus(response);
  }

  async getUpdates(params: {
    readonly session: WechatSession;
    readonly wechatUin: string;
    readonly getUpdatesBuf: string;
    readonly timeoutMs: number;
  }): Promise<GetUpdatesResponse> {
    try {
      const response = await this.postJson(
        "/ilink/bot/getupdates",
        params.session,
        params.wechatUin,
        {
          get_updates_buf: params.getUpdatesBuf,
          base_info: {
            channel_version: this.#config.channelVersion,
          },
        },
        params.timeoutMs,
      );

      return readGetUpdatesResponse(response, params.getUpdatesBuf);
    } catch (error) {
      if (isAbortError(error)) {
        return {
          ret: 0,
          messages: [],
          getUpdatesBuf: params.getUpdatesBuf,
          raw: {
            ret: 0,
            msgs: [],
            get_updates_buf: params.getUpdatesBuf,
          },
        };
      }

      throw error;
    }
  }

  async sendTextMessage(params: {
    readonly session: WechatSession;
    readonly wechatUin: string;
    readonly toUserId: string;
    readonly contextToken: string;
    readonly clientId: string;
    readonly text: string;
  }): Promise<void> {
    await this.postJson(
      "/ilink/bot/sendmessage",
      params.session,
      params.wechatUin,
      {
        msg: {
          from_user_id: "",
          to_user_id: params.toUserId,
          client_id: params.clientId,
          message_type: 2,
          message_state: 2,
          context_token: params.contextToken,
          item_list: [
            {
              type: 1,
              text_item: {
                text: params.text,
              },
            },
          ],
        },
        base_info: {
          channel_version: this.#config.channelVersion,
        },
      },
    );
  }

  async getUploadUrl(params: {
    readonly session: WechatSession;
    readonly wechatUin: string;
    readonly toUserId: string;
    readonly mediaType: number;
    readonly upload: PreparedMediaUpload;
  }): Promise<UploadUrlResponse> {
    const response = await this.postJson(
      "/ilink/bot/getuploadurl",
      params.session,
      params.wechatUin,
      {
        filekey: params.upload.filekey,
        media_type: params.mediaType,
        to_user_id: params.toUserId,
        rawsize: params.upload.rawsize,
        rawfilemd5: params.upload.rawfilemd5,
        filesize: params.upload.filesize,
        no_need_thumb: true,
        aeskey: params.upload.aeskeyHex,
        base_info: {
          channel_version: this.#config.channelVersion,
        },
      },
    );

    return readUploadUrlResponse(response);
  }

  async uploadMedia(params: {
    readonly upload: PreparedMediaUpload;
    readonly uploadUrlResponse: UploadUrlResponse;
  }): Promise<UploadMediaResponse> {
    const uploadUrl = this.resolveUploadUrl(params.upload, params.uploadUrlResponse);
    const encryptedBody = toArrayBuffer(params.upload.encryptedBody);
    const response = await fetch(uploadUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Length": String(params.upload.encryptedBody.byteLength),
      },
      body: encryptedBody,
    });

    if (!response.ok) {
      const responseBody = await response.text();

      throw new Error(`Wechat CDN upload failed: ${response.status} ${response.statusText}\n${responseBody}`);
    }

    const encryptedParam = response.headers.get("x-encrypted-param");

    if (encryptedParam === null || encryptedParam.length === 0) {
      throw new Error("Wechat CDN upload response did not contain x-encrypted-param.");
    }

    return {
      encryptedParam,
      status: response.status,
      rawHeaders: [...response.headers.entries()],
    };
  }

  async downloadCdnMedia(params: { readonly fullUrl?: string; readonly encryptQueryParam?: string }): Promise<Buffer> {
    const url = this.resolveDownloadUrl(params);
    const response = await fetch(url);

    if (!response.ok) {
      const responseBody = await response.text();

      throw new Error(`Wechat CDN download failed: ${response.status} ${response.statusText}\n${responseBody}`);
    }

    return Buffer.from(await response.arrayBuffer());
  }

  async sendImageMessage(params: {
    readonly session: WechatSession;
    readonly wechatUin: string;
    readonly toUserId: string;
    readonly contextToken: string;
    readonly clientId: string;
    readonly encryptedParam: string;
    readonly aeskeyHex: string;
    readonly midSize: number;
  }): Promise<unknown> {
    return this.postJson(
      "/ilink/bot/sendmessage",
      params.session,
      params.wechatUin,
      {
        msg: {
          from_user_id: "",
          to_user_id: params.toUserId,
          client_id: params.clientId,
          message_type: 2,
          message_state: 2,
          context_token: params.contextToken,
          item_list: [
            {
              type: 2,
              image_item: {
                media: {
                  encrypt_query_param: params.encryptedParam,
                  aes_key: aesKeyHexToMessageKey(params.aeskeyHex),
                  encrypt_type: 1,
                },
                mid_size: params.midSize,
              },
            },
          ],
        },
        base_info: {
          channel_version: this.#config.channelVersion,
        },
      },
    );
  }

  async sendVoiceMessage(params: {
    readonly session: WechatSession;
    readonly wechatUin: string;
    readonly toUserId: string;
    readonly contextToken: string;
    readonly clientId: string;
    readonly encryptedParam: string;
    readonly aesKeyForMessage: string;
    readonly encodeType: number;
    readonly sampleRate: number;
    readonly playtime: number;
  }): Promise<unknown> {
    const body = {
      msg: {
        from_user_id: "",
        to_user_id: params.toUserId,
        client_id: params.clientId,
        message_type: 2,
        message_state: 2,
        context_token: params.contextToken,
        item_list: [
          {
            type: 3,
            voice_item: {
              media: {
                encrypt_query_param: params.encryptedParam,
                aes_key: params.aesKeyForMessage,
                encrypt_type: 1,
              },
              encode_type: params.encodeType,
              sample_rate: params.sampleRate,
              playtime: params.playtime,
            },
          },
        ],
      },
      base_info: {
        channel_version: this.#config.channelVersion,
      },
    };

    console.log(`voice debug: send payload=${JSON.stringify(body)}`);

    return this.postJson(
      "/ilink/bot/sendmessage",
      params.session,
      params.wechatUin,
      pruneUndefined(body),
    );
  }

  async sendFileMessage(params: {
    readonly session: WechatSession;
    readonly wechatUin: string;
    readonly toUserId: string;
    readonly contextToken: string;
    readonly clientId: string;
    readonly encryptedParam: string;
    readonly aesKeyForMessage: string;
    readonly fileName: string;
    readonly rawsize: number;
  }): Promise<unknown> {
    const body = {
      msg: {
        from_user_id: "",
        to_user_id: params.toUserId,
        client_id: params.clientId,
        message_type: 2,
        message_state: 2,
        context_token: params.contextToken,
        item_list: [
          {
            type: 4,
            file_item: {
              media: {
                encrypt_query_param: params.encryptedParam,
                aes_key: params.aesKeyForMessage,
                encrypt_type: 1,
              },
              file_name: params.fileName,
              len: String(params.rawsize),
            },
          },
        ],
      },
      base_info: {
        channel_version: this.#config.channelVersion,
      },
    };

    console.log(`file debug: send payload=${JSON.stringify(body)}`);

    return this.postJson(
      "/ilink/bot/sendmessage",
      params.session,
      params.wechatUin,
      body,
    );
  }

  async sendVideoMessage(params: {
    readonly session: WechatSession;
    readonly wechatUin: string;
    readonly toUserId: string;
    readonly contextToken: string;
    readonly clientId: string;
    readonly encryptedParam: string;
    readonly aesKeyForMessage: string;
    readonly videoSize: number;
  }): Promise<unknown> {
    const body = {
      msg: {
        from_user_id: "",
        to_user_id: params.toUserId,
        client_id: params.clientId,
        message_type: 2,
        message_state: 2,
        context_token: params.contextToken,
        item_list: [
          {
            type: 5,
            video_item: {
              media: {
                encrypt_query_param: params.encryptedParam,
                aes_key: params.aesKeyForMessage,
                encrypt_type: 1,
              },
              video_size: params.videoSize,
            },
          },
        ],
      },
      base_info: {
        channel_version: this.#config.channelVersion,
      },
    };

    console.log(`video debug: send payload=${JSON.stringify(body)}`);

    return this.postJson(
      "/ilink/bot/sendmessage",
      params.session,
      params.wechatUin,
      body,
    );
  }

  async getJson(path: string, searchParams: Record<string, string>, baseUrl = this.#config.baseUrl): Promise<unknown> {
    const url = new URL(path, baseUrl);

    for (const [key, value] of Object.entries(searchParams)) {
      url.searchParams.set(key, value);
    }

    const response = await fetch(url, {
      headers: {
        "iLink-App-Id": "bot",
        "iLink-App-ClientVersion": this.#config.clientVersion,
      },
    });

    if (!response.ok) {
      const body = await response.text();

      throw new Error(`Wechat API request failed: ${response.status} ${response.statusText}\n${body}`);
    }

    return response.json();
  }

  async postJson(
    path: string,
    session: WechatSession,
    wechatUin: string,
    body: unknown,
    timeoutMs?: number,
  ): Promise<unknown> {
    const url = new URL(path, session.baseUrl);
    const requestBody = JSON.stringify(body);
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": String(Buffer.byteLength(requestBody, "utf8")),
        AuthorizationType: "ilink_bot_token",
        Authorization: `Bearer ${session.token}`,
        "X-WECHAT-UIN": wechatUin,
        "iLink-App-Id": "bot",
        "iLink-App-ClientVersion": this.#config.clientVersion,
      },
      body: requestBody,
      signal: timeoutMs === undefined ? undefined : AbortSignal.timeout(timeoutMs),
    });

    if (!response.ok) {
      const responseBody = await response.text();

      throw new Error(`Wechat API request failed: ${response.status} ${response.statusText}\n${responseBody}`);
    }

    const responseBody = await response.text();

    return responseBody.length === 0 ? {} : JSON.parse(responseBody);
  }

  private resolveUploadUrl(upload: PreparedMediaUpload, response: UploadUrlResponse): string {
    if (response.uploadFullUrl !== undefined) {
      return response.uploadFullUrl;
    }

    const url = new URL("upload", withTrailingSlash(this.#config.cdnBaseUrl));
    url.searchParams.set("encrypted_query_param", response.uploadParam);
    url.searchParams.set("filekey", upload.filekey);

    return url.toString();
  }

  private resolveDownloadUrl(params: { readonly fullUrl?: string; readonly encryptQueryParam?: string }): string {
    if (params.fullUrl !== undefined && params.fullUrl.length > 0) {
      return params.fullUrl;
    }

    if (params.encryptQueryParam === undefined || params.encryptQueryParam.length === 0) {
      throw new Error("Wechat CDN media is missing full_url and encrypt_query_param.");
    }

    const url = new URL("download", withTrailingSlash(this.#config.cdnBaseUrl));
    url.searchParams.set("encrypted_query_param", params.encryptQueryParam);

    return url.toString();
  }
}

function withTrailingSlash(url: string): string {
  return url.endsWith("/") ? url : `${url}/`;
}

function pruneUndefined(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(pruneUndefined);
  }

  if (!isObject(value)) {
    return value;
  }

  const pruned: Record<string, unknown> = {};

  for (const [key, item] of Object.entries(value)) {
    if (item !== undefined) {
      pruned[key] = pruneUndefined(item);
    }
  }

  return pruned;
}

function toArrayBuffer(buffer: Buffer): ArrayBuffer {
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
}

function readQrcode(response: unknown): string {
  if (!isObject(response)) {
    throw new Error("Wechat API qrcode response must be a JSON object.");
  }

  const qrcode = response.qrcode;

  if (typeof qrcode === "string" && qrcode.length > 0) {
    return qrcode;
  }

  const data = response.data;

  if (isObject(data) && typeof data.qrcode === "string" && data.qrcode.length > 0) {
    return data.qrcode;
  }

  throw new Error("Wechat API qrcode response did not contain qrcode.");
}

function readQrcodeUrl(response: unknown): string {
  if (!isObject(response)) {
    throw new Error("Wechat API qrcode response must be a JSON object.");
  }

  const qrcodeUrl = response.qrcode_img_content;

  if (typeof qrcodeUrl === "string" && qrcodeUrl.length > 0) {
    return qrcodeUrl;
  }

  const data = response.data;

  if (isObject(data) && typeof data.qrcode_img_content === "string" && data.qrcode_img_content.length > 0) {
    return data.qrcode_img_content;
  }

  throw new Error("Wechat API qrcode response did not contain qrcode_img_content.");
}

function readQrcodeStatus(response: unknown): QrcodeStatusResponse {
  const payload = readPayloadObject(response, "Wechat API status response must be a JSON object.");
  const status = readStatus(payload.status);

  return {
    status,
    botToken: readOptionalString(payload, "bot_token"),
    accountId: readOptionalString(payload, "ilink_bot_id"),
    baseUrl: readOptionalString(payload, "baseurl"),
    userId: readOptionalString(payload, "ilink_user_id"),
    raw: response,
  };
}

function readGetUpdatesResponse(response: unknown, fallbackBuf: string): GetUpdatesResponse {
  if (!isObject(response)) {
    throw new Error("Wechat API getupdates response must be a JSON object.");
  }

  const ret = readOptionalNumber(response, "ret") ?? 0;
  const messages = readMessages(response.msgs);
  const getUpdatesBuf = readOptionalString(response, "get_updates_buf") ?? fallbackBuf;

  return {
    ret,
    errcode: readOptionalNumber(response, "errcode"),
    errmsg: readOptionalString(response, "errmsg"),
    messages,
    getUpdatesBuf,
    longPollingTimeoutMs: readOptionalNumber(response, "longpolling_timeout_ms"),
    raw: response,
  };
}

function readUploadUrlResponse(response: unknown): UploadUrlResponse {
  if (!isObject(response)) {
    throw new Error("Wechat API getuploadurl response must be a JSON object.");
  }

  const uploadParam = readOptionalString(response, "upload_param");
  const uploadFullUrl = readOptionalString(response, "upload_full_url");

  if (uploadParam === undefined && uploadFullUrl === undefined) {
    throw new Error("Wechat API getuploadurl response must contain upload_param or upload_full_url.");
  }

  return {
    uploadParam: uploadParam ?? "",
    uploadFullUrl,
    raw: response,
  };
}

function readMessages(value: unknown): readonly WechatMessage[] {
  if (!Array.isArray(value)) {
    return [];
  }

  const messages: WechatMessage[] = [];

  for (const item of value) {
    if (!isObject(item)) {
      continue;
    }

    const fromUserId = readOptionalString(item, "from_user_id");
    const contextToken = readOptionalString(item, "context_token");

    if (fromUserId === undefined || contextToken === undefined) {
      continue;
    }

    messages.push({
      fromUserId,
      contextToken,
      raw: item,
    });
  }

  return messages;
}

function readNumber(value: unknown, name: string): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  throw new Error(`Wechat API response field must be a number: ${name}`);
}

function readOptionalNumber(payload: Record<string, unknown>, key: string): number | undefined {
  const value = payload[key];

  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  return undefined;
}

function readPayloadObject(response: unknown, message: string): Record<string, unknown> {
  if (!isObject(response)) {
    throw new Error(message);
  }

  if (typeof response.status === "string") {
    return response;
  }

  if (isObject(response.data)) {
    return response.data;
  }

  return response;
}

function readStatus(status: unknown): QrcodeStatus {
  if (
    status === "wait" ||
    status === "scaned" ||
    status === "confirmed" ||
    status === "expired" ||
    status === "scaned_but_redirect"
  ) {
    return status;
  }

  throw new Error(`Unexpected qrcode status: ${String(status)}`);
}

function readOptionalString(payload: Record<string, unknown>, key: string): string | undefined {
  const value = payload[key];

  if (typeof value === "string" && value.length > 0) {
    return value;
  }

  return undefined;
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError");
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
