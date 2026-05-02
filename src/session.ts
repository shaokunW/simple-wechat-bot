import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { homedir } from "node:os";

export type WechatSession = {
  readonly token: string;
  readonly baseUrl: string;
  readonly userId: string;
  readonly accountId: string;
  readonly updatedAt: string;
};

export type LoadWechatSessionResult =
  | {
      readonly ok: true;
      readonly session: WechatSession;
    }
  | {
      readonly ok: false;
      readonly message: string;
    };

export type ChannelState = {
  readonly getUpdatesBuf: string;
  readonly updatedAt: string;
};

export class SessionStore {
  readonly path: string;
  readonly channelStatePath: string;
  readonly mediaDir: string;

  constructor(path = join(homedir(), ".botwx", "session.json")) {
    this.path = path;
    this.channelStatePath = join(dirname(path), "channel.json");
    this.mediaDir = join(dirname(path), "media");
  }

  saveWechatSession(session: Omit<WechatSession, "updatedAt">): void {
    const savedSession: WechatSession = {
      ...session,
      updatedAt: new Date().toISOString(),
    };

    mkdirSync(dirname(this.path), { recursive: true });
    writeFileSync(this.path, `${JSON.stringify(savedSession, null, 2)}\n`, { mode: 0o600 });
    chmodSync(this.path, 0o600);
  }

  loadWechatSession(): LoadWechatSessionResult {
    let rawSession: string;

    try {
      rawSession = readFileSync(this.path, "utf8");
    } catch {
      return {
        ok: false,
        message: `No login session found at ${this.path}. Run "botwx login" first.`,
      };
    }

    try {
      const parsedSession: unknown = JSON.parse(rawSession);

      if (!isWechatSession(parsedSession)) {
        return {
          ok: false,
          message: `Invalid login session at ${this.path}. Run "botwx login" again.`,
        };
      }

      return {
        ok: true,
        session: parsedSession,
      };
    } catch {
      return {
        ok: false,
        message: `Could not parse login session at ${this.path}. Run "botwx login" again.`,
      };
    }
  }

  loadChannelState(): ChannelState {
    try {
      const parsedState: unknown = JSON.parse(readFileSync(this.channelStatePath, "utf8"));

      if (isChannelState(parsedState)) {
        return parsedState;
      }
    } catch {
      return {
        getUpdatesBuf: "",
        updatedAt: new Date(0).toISOString(),
      };
    }

    return {
      getUpdatesBuf: "",
      updatedAt: new Date(0).toISOString(),
    };
  }

  saveChannelState(state: Omit<ChannelState, "updatedAt">): void {
    const savedState: ChannelState = {
      ...state,
      updatedAt: new Date().toISOString(),
    };

    mkdirSync(dirname(this.channelStatePath), { recursive: true });
    writeFileSync(this.channelStatePath, `${JSON.stringify(savedState, null, 2)}\n`, { mode: 0o600 });
    chmodSync(this.channelStatePath, 0o600);
  }

  saveMediaFile(fileName: string, body: Buffer): string {
    const path = join(this.mediaDir, sanitizeFileName(fileName));

    mkdirSync(this.mediaDir, { recursive: true });
    writeFileSync(path, body, { mode: 0o600 });
    chmodSync(path, 0o600);

    return path;
  }
}

function isWechatSession(value: unknown): value is WechatSession {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }

  const session = value as Record<string, unknown>;

  return (
    typeof session.token === "string" &&
    session.token.length > 0 &&
    typeof session.baseUrl === "string" &&
    session.baseUrl.length > 0 &&
    typeof session.userId === "string" &&
    session.userId.length > 0 &&
    typeof session.accountId === "string" &&
    session.accountId.length > 0 &&
    typeof session.updatedAt === "string" &&
    session.updatedAt.length > 0
  );
}

function isChannelState(value: unknown): value is ChannelState {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }

  const state = value as Record<string, unknown>;

  return (
    typeof state.getUpdatesBuf === "string" &&
    typeof state.updatedAt === "string" &&
    state.updatedAt.length > 0
  );
}

function sanitizeFileName(fileName: string): string {
  return fileName.replace(/[^a-zA-Z0-9._-]/g, "_");
}
