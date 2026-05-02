# botwx

Minimal TypeScript CLI.

## 依赖

- Node.js `>=22.18.0`
- npm
- ffmpeg
- macOS `qlmanage`

Node 依赖通过 `npm install` 安装。当前用到的主要包包括：

- `commander`：CLI 命令解析
- `chalk`：终端输出颜色
- `silk-wasm`：把微信语音 SILK 解码成 PCM/WAV
- `typescript` / `@types/node`：类型检查

`ffmpeg` 是系统命令，不会随 `npm install` 安装。开启 `wechat.useVideoForVoice=true` 时，语音 ping-pong 会把 SILK 转成带标题封面的 MP4 视频发送，这一步需要本机能执行 `ffmpeg` 和 macOS 自带的 `qlmanage`。

macOS 可以用 Homebrew 安装：

```sh
brew install ffmpeg
```

检查：

```sh
node --version
npm --version
ffmpeg -version
qlmanage -h
```

## 安装

```sh
npm install
```

## 运行

```sh
npm run hello
npm run dev -- login
npm run dev -- channel
```

## 配置

默认读取项目根目录的 `botwx.config.json`：

```json
{
  "wechat": {
    "baseUrl": "https://ilinkai.weixin.qq.com",
    "cdnBaseUrl": "https://novac2c.cdn.weixin.qq.com/c2c",
    "token": "扫码登录后拿到的bot_token",
    "channelVersion": "2.1.7",
    "useVideoForVoice": true,
    "voiceVideoTitle": "语音"
  }
}
```
