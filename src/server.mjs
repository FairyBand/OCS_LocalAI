import http from 'node:http';
import { URL } from 'node:url';

const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 8060);
const CLIENT_HOST = process.env.CLIENT_HOST || (HOST === '0.0.0.0' ? '127.0.0.1' : HOST);
const LMSTUDIO_BASE_URL = trimTrailingSlash(process.env.LMSTUDIO_BASE_URL || 'http://127.0.0.1:1234/v1');
const LMSTUDIO_MODEL = process.env.LMSTUDIO_MODEL || '';
const LMSTUDIO_TEMPERATURE = Number(process.env.LMSTUDIO_TEMPERATURE ?? 0);
const LMSTUDIO_MAX_TOKENS = Number(process.env.LMSTUDIO_MAX_TOKENS || 256);
const LMSTUDIO_TIMEOUT_MS = Number(process.env.LMSTUDIO_TIMEOUT_MS || 60000);
const MIN_CONFIDENCE = Number(process.env.MIN_CONFIDENCE || 0);
const MAX_BODY_BYTES = Number(process.env.MAX_BODY_BYTES || 1024 * 128);

const QUESTION_TYPE_LABELS = {
  single: 'single choice',
  multiple: 'multiple choice',
  judgement: 'true/false judgement',
  completion: 'fill in the blank'
};

const QUESTION_TYPE_NUMBERS = {
  0: 'single',
  1: 'multiple',
  3: 'completion',
  4: 'judgement'
};

if (process.argv.includes('--print-config')) {
  process.stdout.write(`${JSON.stringify(makeOcsConfig(), null, 2)}\n`);
  process.exit(0);
}

if (process.argv.includes('--check-lmstudio')) {
  try {
    const result = await checkLmStudio();
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    process.exit(result.ok ? 0 : 1);
  } catch (error) {
    process.stderr.write(`${error.stack || error.message}\n`);
    process.exit(1);
  }
}

const server = http.createServer(async (req, res) => {
  withCors(res);

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || `${HOST}:${PORT}`}`);

    if (req.method === 'GET' && url.pathname === '/') {
      sendJson(res, 200, {
        name: 'ocs-lmstudio-adapter',
        endpoints: ['/health', '/config', '/answer']
      });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/health') {
      sendJson(res, 200, await health());
      return;
    }

    if (req.method === 'GET' && url.pathname === '/config') {
      sendJson(res, 200, makeOcsConfig());
      return;
    }

    if (req.method === 'POST' && url.pathname === '/answer') {
      const payload = await readJson(req);
      sendJson(res, 200, await answerQuestion(payload));
      return;
    }

    sendJson(res, 404, { code: 0, error: 'Not found' });
  } catch (error) {
    const status = error.statusCode || 500;
    sendJson(res, status, {
      code: 0,
      error: error.message || String(error)
    });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`OCS LM Studio adapter listening on http://${HOST}:${PORT}`);
  console.log(`OCS config: http://${HOST}:${PORT}/config`);
  console.log(`LM Studio base URL: ${LMSTUDIO_BASE_URL}`);
});

async function answerQuestion(payload) {
  const question = normalizeText(payload.title ?? payload.question ?? payload.q);
  const type = normalizeQuestionType(payload.type);
  const options = normalizeOptions(payload.options);

  if (!question) {
    return {
      code: 0,
      error: 'Missing question title'
    };
  }

  const modelResult = await askLmStudio({ question, type, options });
  const answer = normalizeAnswer(modelResult.answer, type);
  const confidence = clampNumber(modelResult.confidence, 0, 1, 0);

  if (!answer) {
    return {
      code: 0,
      question,
      answer: '',
      confidence,
      explanation: modelResult.explanation || '',
      error: 'LM Studio returned an empty answer'
    };
  }

  if (confidence < MIN_CONFIDENCE) {
    return {
      code: 0,
      question,
      answer,
      confidence,
      explanation: modelResult.explanation || '',
      error: `Answer confidence ${confidence} is below MIN_CONFIDENCE ${MIN_CONFIDENCE}`
    };
  }

  return {
    code: 1,
    question,
    answer,
    confidence,
    explanation: modelResult.explanation || '',
    model: modelResult.model,
    source: 'lmstudio'
  };
}

async function askLmStudio({ question, type, options }) {
  const model = LMSTUDIO_MODEL || (await getDefaultModel());
  const requestBody = buildChatCompletionBody({ model, question, type, options, structured: true });

  try {
    return parseLmStudioResponse(await postChatCompletion(requestBody), model);
  } catch (error) {
    if (!isLikelyResponseFormatError(error)) {
      throw error;
    }

    const fallbackBody = buildChatCompletionBody({ model, question, type, options, structured: false });
    return parseLmStudioResponse(await postChatCompletion(fallbackBody), model);
  }
}

function buildChatCompletionBody({ model, question, type, options, structured }) {
  const optionText = options.length ? options.map((option, index) => `${letterAt(index)}. ${option}`).join('\n') : 'No options';
  const body = {
    model,
    temperature: LMSTUDIO_TEMPERATURE,
    max_tokens: LMSTUDIO_MAX_TOKENS,
    stream: false,
    messages: [
      {
        role: 'system',
        content: [
          'You are a local quiz answer adapter for OCS.',
          'Return JSON only. Do not use markdown.',
          'Use the exact output format expected by OCS.',
          'For single choice, answer with exactly one uppercase option letter, such as A.',
          'For multiple choice, answer with uppercase option letters in ascending order, such as AC.',
          'For true/false judgement, answer with 正确 or 错误.',
          'For fill-in-the-blank, answer with concise text. Separate multiple blanks with #.',
          'If the answer is unknown, return an empty answer and confidence below 0.5.'
        ].join('\n')
      },
      {
        role: 'user',
        content: JSON.stringify(
          {
            question,
            question_type: type || 'unknown',
            question_type_hint: QUESTION_TYPE_LABELS[type] || 'unknown',
            options: optionText
          },
          null,
          2
        )
      }
    ]
  };

  if (structured) {
    body.response_format = {
      type: 'json_schema',
      json_schema: {
        name: 'ocs_answer',
        strict: true,
        schema: {
          type: 'object',
          properties: {
            answer: {
              type: 'string',
              description: 'OCS-compatible answer. Choices use letters, multi-choice uses letters like AC.'
            },
            confidence: {
              type: 'number',
              minimum: 0,
              maximum: 1
            },
            explanation: {
              type: 'string'
            }
          },
          required: ['answer', 'confidence', 'explanation'],
          additionalProperties: false
        }
      }
    };
  }

  return body;
}

async function postChatCompletion(body) {
  return fetchJson(`${LMSTUDIO_BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body)
  });
}

async function getDefaultModel() {
  const models = await fetchJson(`${LMSTUDIO_BASE_URL}/models`, {
    method: 'GET'
  });
  const id = models?.data?.[0]?.id;
  if (!id) {
    throw new Error('No LM Studio model is loaded. Set LMSTUDIO_MODEL or load a model in LM Studio.');
  }
  return id;
}

async function health() {
  const result = await checkLmStudio();
  return {
    adapter: {
      ok: true,
      host: HOST,
      port: PORT,
      configUrl: `http://${CLIENT_HOST}:${PORT}/config`
    },
    lmstudio: result
  };
}

async function checkLmStudio() {
  try {
    const models = await fetchJson(`${LMSTUDIO_BASE_URL}/models`, { method: 'GET' }, 5000);
    return {
      ok: true,
      baseUrl: LMSTUDIO_BASE_URL,
      model: LMSTUDIO_MODEL || models?.data?.[0]?.id || '',
      models: Array.isArray(models?.data) ? models.data.map((model) => model.id).filter(Boolean) : []
    };
  } catch (error) {
    return {
      ok: false,
      baseUrl: LMSTUDIO_BASE_URL,
      error: error.message || String(error)
    };
  }
}

async function fetchJson(url, options, timeoutMs = LMSTUDIO_TIMEOUT_MS) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal
    });
    const text = await response.text();
    const data = parsePossiblyJson(text);

    if (!response.ok) {
      const error = new Error(typeof data === 'object' ? JSON.stringify(data) : text || response.statusText);
      error.statusCode = response.status;
      error.responseData = data;
      throw error;
    }

    return data;
  } catch (error) {
    if (error.name === 'AbortError') {
      throw new Error(`Request timed out after ${timeoutMs}ms: ${url}`);
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function parseLmStudioResponse(response, model) {
  const message = response?.choices?.[0]?.message || {};
  const content = message.content || message.reasoning_content;
  const parsed = typeof content === 'object' ? content : parseAnswerJson(String(content || ''));

  return {
    answer: parsed.answer ?? '',
    confidence: parsed.confidence ?? 0,
    explanation: parsed.explanation ?? '',
    model
  };
}

function parseAnswerJson(text) {
  const trimmed = stripCodeFence(text.trim());

  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(trimmed.slice(start, end + 1));
    }
  }

  return {
    answer: trimmed,
    confidence: 0.3,
    explanation: ''
  };
}

function normalizeQuestionType(type) {
  if (type === null || type === undefined) {
    return undefined;
  }

  const raw = String(type).trim().toLowerCase();
  if (QUESTION_TYPE_NUMBERS[raw]) {
    return QUESTION_TYPE_NUMBERS[raw];
  }
  if (['single', 'multiple', 'completion', 'judgement'].includes(raw)) {
    return raw;
  }
  if (['judge', 'judgment', 'truefalse', 'true_false'].includes(raw)) {
    return 'judgement';
  }
  return undefined;
}

function normalizeOptions(options) {
  if (Array.isArray(options)) {
    return options.map((option) => normalizeOption(String(option))).filter(Boolean);
  }
  if (options === null || options === undefined) {
    return [];
  }
  return String(options)
    .split(/\r?\n/)
    .map(normalizeOption)
    .filter(Boolean);
}

function normalizeOption(option) {
  return normalizeText(option).replace(/^[A-Ha-h][.、:：)\]\s]+/, '').trim();
}

function normalizeAnswer(answer, type) {
  if (Array.isArray(answer)) {
    answer = type === 'multiple' ? answer.join('') : answer.join('#');
  }

  let result = normalizeText(String(answer ?? ''));
  if (!result) {
    return '';
  }

  if (type === 'single') {
    const letter = result.match(/[A-Ha-h]/)?.[0];
    return letter ? letter.toUpperCase() : result;
  }

  if (type === 'multiple') {
    const letters = Array.from(new Set((result.match(/[A-Ha-h]/g) || []).map((letter) => letter.toUpperCase()))).sort();
    return letters.length ? letters.join('') : result;
  }

  if (type === 'judgement') {
    const lower = result.toLowerCase();
    if (/^(true|t|yes|y|1|right|correct|对|是|正确|√|✓)$/.test(lower)) {
      return '正确';
    }
    if (/^(false|f|no|n|0|wrong|incorrect|错|否|错误|×|x)$/.test(lower)) {
      return '错误';
    }
  }

  return result.replace(/\r?\n+/g, '#').trim();
}

function makeOcsConfig() {
  return [
    {
      name: 'LM Studio 本地AI',
      url: `http://${CLIENT_HOST}:${PORT}/answer`,
      homepage: 'http://127.0.0.1:1234',
      method: 'post',
      type: 'GM_xmlhttpRequest',
      contentType: 'json',
      headers: {
        'Content-Type': 'application/json'
      },
      data: {
        title: '${title}',
        type: '${type}',
        options: '${options}'
      },
      handler:
        "return (res)=> res && res.code === 1 ? [res.question, res.answer, { confidence: res.confidence, explanation: res.explanation, model: res.model }] : undefined"
    }
  ];
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];

    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('Request body is too large'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text.trim()) {
        resolve({});
        return;
      }

      try {
        resolve(JSON.parse(text));
      } catch {
        reject(Object.assign(new Error('Invalid JSON request body'), { statusCode: 400 }));
      }
    });

    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data, null, 2);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

function withCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
}

function parsePossiblyJson(text) {
  if (!text) {
    return {};
  }
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function stripCodeFence(text) {
  return text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
}

function normalizeText(value) {
  return String(value ?? '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
}

function clampNumber(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, number));
}

function isLikelyResponseFormatError(error) {
  const message = `${error.message || ''} ${JSON.stringify(error.responseData || '')}`.toLowerCase();
  return message.includes('response_format') || message.includes('json_schema') || message.includes('schema');
}

function letterAt(index) {
  return String.fromCharCode('A'.charCodeAt(0) + index);
}

function trimTrailingSlash(value) {
  return value.replace(/\/+$/, '');
}
