# OCS LocalAI / OCS 本地 AI 题库适配器

OCS LocalAI is a zero-dependency local adapter that connects [OCS 网课助手](https://docs.ocsjs.com/) to [LM Studio](https://lmstudio.ai/). It exposes an OCS-compatible question bank endpoint, forwards questions to a local OpenAI-compatible LM Studio server, and returns answers in the format OCS can automatically match.

OCS LocalAI 是一个零依赖本地适配器，用来把 [OCS 网课助手](https://docs.ocsjs.com/) 接入 [LM Studio](https://lmstudio.ai/) 本地模型。它会提供一个 OCS 可识别的“题库接口”，把题目转发给 LM Studio，再把模型回答整理成 OCS 自动匹配/填写所需的格式。

> Use this tool responsibly. AI answers can be wrong. For graded coursework or exams, review answers manually and follow your school or platform rules.
>
> 请负责任地使用本工具。AI 可能答错；涉及正式作业或考试时，请自行核对答案，并遵守学校和平台规则。

## Features / 功能

- No npm dependencies. Runs with Node.js built-in modules only.
- Works with LM Studio's OpenAI-compatible API.
- Provides OCS-ready `AnswererWrapper` config at `/config`.
- Supports single choice, multiple choice, true/false judgement, and fill-in-the-blank questions.
- Handles reasoning models that return JSON in `reasoning_content`.
- Includes health check, configurable model selection, timeout, and confidence threshold.
- 无 npm 依赖，只使用 Node.js 内置模块。
- 支持 LM Studio 的 OpenAI 兼容接口。
- 通过 `/config` 自动生成 OCS 可粘贴的 `AnswererWrapper` 题库配置。
- 支持单选、多选、判断、填空。
- 兼容把 JSON 放在 `reasoning_content` 的推理模型。
- 内置健康检查、模型选择、超时和置信度阈值配置。

## How It Works / 工作原理

```text
OCS -> http://127.0.0.1:8060/answer -> LM Studio -> OCS-compatible answer
```

OCS sends the question title, type, and options to this adapter. The adapter asks LM Studio for a structured answer, normalizes the response, then returns JSON like:

OCS 会把题目、题型和选项发给本适配器。适配器调用 LM Studio 获取结构化答案，再把结果规整成如下格式：

```json
{
  "code": 1,
  "question": "1 + 1 = ?",
  "answer": "B",
  "confidence": 1,
  "source": "lmstudio"
}
```

OCS then uses the configured `handler` to convert the response into `[question, answer]`.

随后 OCS 通过题库配置里的 `handler` 将响应转换成 `[题目, 答案]`。

## Requirements / 环境要求

- Windows, macOS, or Linux
- Node.js 18 or newer
- LM Studio with Local Server / OpenAI-compatible server enabled
- OCS 网课助手, preferably the all-domain version if local `@connect` permission is not configured
- Node.js 18 或更高版本
- 已安装 LM Studio，并开启 Local Server / OpenAI-compatible server
- 已安装 OCS 网课助手；如果没有配置本地 `@connect` 权限，建议使用 OCS 全域名通用版

## Quick Start / 快速开始

### 1. Start LM Studio / 启动 LM Studio

Open LM Studio, load a model, then start the local OpenAI-compatible server.

打开 LM Studio，加载一个模型，然后启动本地 OpenAI 兼容服务。

Default LM Studio base URL:

LM Studio 默认地址：

```text
http://127.0.0.1:1234/v1
```

You can check the model list with:

可以用下面的命令检查模型列表：

```powershell
Invoke-RestMethod -Uri "http://127.0.0.1:1234/v1/models"
```

### 2. Start This Adapter / 启动本适配器

In this project directory:

进入本项目目录后运行：

```powershell
npm.cmd start
```

If your PowerShell allows npm scripts, `npm start` also works.

如果你的 PowerShell 允许运行 npm 脚本，也可以使用 `npm start`。

Default adapter URL:

适配器默认地址：

```text
http://127.0.0.1:8060
```

Health check:

健康检查：

```text
http://127.0.0.1:8060/health
```

### 3. Copy OCS Config / 复制 OCS 题库配置

Open:

打开：

```text
http://127.0.0.1:8060/config
```

Copy the returned JSON into:

把返回的 JSON 粘贴到：

```text
OCS -> 通用 -> 全局设置 -> 题库配置
```

The generated config looks like this:

生成的配置大致如下：

```json
[
  {
    "name": "LM Studio 本地AI",
    "url": "http://127.0.0.1:8060/answer",
    "homepage": "http://127.0.0.1:1234",
    "method": "post",
    "type": "GM_xmlhttpRequest",
    "contentType": "json",
    "headers": {
      "Content-Type": "application/json"
    },
    "data": {
      "title": "${title}",
      "type": "${type}",
      "options": "${options}"
    },
    "handler": "return (res)=> res && res.code === 1 ? [res.question, res.answer, { confidence: res.confidence, explanation: res.explanation, model: res.model }] : undefined"
  }
]
```

### 4. Allow Local Requests / 允许本地请求

If OCS warns that the domain or IP is not in the whitelist, use the all-domain OCS version or add the following metadata to the userscript:

如果 OCS 提示域名或 IP 不在白名单中，请使用 OCS 全域名通用版，或者手动给脚本添加：

```text
@connect 127.0.0.1
@connect localhost
```

## Answer Format / 答案格式

The adapter normalizes model output into formats OCS can match:

适配器会把模型输出规整成 OCS 容易匹配的格式：

| Question Type | Expected Answer | Example |
| --- | --- | --- |
| Single choice / 单选 | One uppercase letter / 一个大写字母 | `B` |
| Multiple choice / 多选 | Uppercase letters in order / 按顺序排列的大写字母 | `AC` |
| Judgement / 判断 | `正确` or `错误` | `正确` |
| Completion / 填空 | Concise text; multiple blanks use `#` / 简短文本，多个空用 `#` 分隔 | `北京` |

## API / 接口

### `GET /health`

Returns adapter and LM Studio status.

返回适配器和 LM Studio 状态。

### `GET /config`

Returns the OCS `AnswererWrapper` config.

返回 OCS 可粘贴的 `AnswererWrapper` 题库配置。

### `POST /answer`

Request:

请求：

```json
{
  "title": "1 + 1 = ?",
  "type": "single",
  "options": "A. 1\nB. 2\nC. 3"
}
```

Response:

响应：

```json
{
  "code": 1,
  "question": "1 + 1 = ?",
  "answer": "B",
  "confidence": 1,
  "explanation": "The sum of 1 + 1 equals 2.",
  "model": "your-model-id",
  "source": "lmstudio"
}
```

If no usable answer is produced, `code` is `0`.

如果没有可用答案，会返回 `code: 0`。

## Configuration / 配置

You can configure the adapter with environment variables.

可以通过环境变量配置适配器。

| Variable | Default | Description |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Adapter bind host / 适配器监听地址 |
| `PORT` | `8060` | Adapter port / 适配器端口 |
| `CLIENT_HOST` | `127.0.0.1` | Host used in generated OCS config / 生成 OCS 配置时使用的主机名 |
| `LMSTUDIO_BASE_URL` | `http://127.0.0.1:1234/v1` | LM Studio OpenAI-compatible base URL |
| `LMSTUDIO_MODEL` | empty | Model ID. Empty means auto-pick first model from `/v1/models` / 模型 ID，留空则自动取第一个 |
| `LMSTUDIO_TEMPERATURE` | `0` | Generation temperature / 生成温度 |
| `LMSTUDIO_MAX_TOKENS` | `256` | Max completion tokens / 最大输出 token |
| `LMSTUDIO_TIMEOUT_MS` | `60000` | LM Studio request timeout / 请求超时 |
| `MIN_CONFIDENCE` | `0` | Below this confidence, return `code: 0` / 低于此置信度时返回 `code: 0` |

PowerShell example:

PowerShell 示例：

```powershell
$env:LMSTUDIO_MODEL="your-model-id"
$env:MIN_CONFIDENCE="0.6"
npm.cmd start
```

## Local Testing / 本地测试

```powershell
Invoke-RestMethod `
  -Uri "http://127.0.0.1:8060/answer" `
  -Method Post `
  -ContentType "application/json" `
  -Body '{"title":"1 + 1 = ?","type":"single","options":"A. 1\nB. 2\nC. 3"}'
```

UTF-8 test with Node.js:

使用 Node.js 测试中文 UTF-8：

```powershell
node -e "const body={title:'以下哪些是偶数？',type:'multiple',options:'A. 1\nB. 2\nC. 3\nD. 4'}; const r=await fetch('http://127.0.0.1:8060/answer',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}); console.log(JSON.stringify(await r.json(),null,2));"
```

## Troubleshooting / 故障排查

### `lmstudio.ok: false`

LM Studio is not reachable. Check that the local server is running and the base URL is correct.

LM Studio 无法连接。请确认本地服务已启动，并检查 `LMSTUDIO_BASE_URL` 是否正确。

### OCS cannot connect to `127.0.0.1`

Use OCS all-domain version or add:

使用 OCS 全域名通用版，或添加：

```text
@connect 127.0.0.1
@connect localhost
```

### PowerShell blocks `npm`

Use:

如果 PowerShell 拦截 `npm.ps1`，请使用：

```powershell
npm.cmd start
```

### The model returns empty answers

Try another model, lower `MIN_CONFIDENCE`, or check whether the question/options were parsed correctly. Reasoning models are supported through `reasoning_content`, but some models may still ignore structured output.

如果模型返回空答案，可以换模型、降低 `MIN_CONFIDENCE`，或检查题目/选项是否被正确传入。推理模型的 `reasoning_content` 已做兼容，但仍可能有模型不稳定。

## References / 参考

- [OCS documentation](https://docs.ocsjs.com/)
- [OCS AnswererWrapper API](https://docs.ocsjs.com/docs/other/api)
- [LM Studio OpenAI Compatibility](https://lmstudio.ai/docs/developer/openai-compat)
- [LM Studio Structured Output](https://lmstudio.ai/docs/developer/openai-compat/structured-output)
