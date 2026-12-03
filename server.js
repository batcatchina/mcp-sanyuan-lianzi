#!/usr/bin/env node
import { pathToFileURL } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const DEFAULT_BASE = 'https://lianzi.zheng-he.top';
const TIMEOUT_MS = 8000;
const MAX_RESPONSE_BYTES = 1_000_000;
const base = () => (process.env.SANYUAN_LIANZI_API_BASE || DEFAULT_BASE).replace(/\/+$/, '');

async function call(path, init = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(base() + path, {
      ...init, headers: { accept: 'application/json', ...init.headers }, signal: controller.signal,
    });
    const text = await response.text();
    if (text.length > MAX_RESPONSE_BYTES) throw new Error('炼字炉响应超过 1MB 安全上限');
    let body;
    try { body = JSON.parse(text); } catch { throw new Error('炼字炉返回了非 JSON 响应'); }
    if (!response.ok && !body?.status && !body?.error) throw new Error(`炼字炉请求失败（HTTP ${response.status}）`);
    return body;
  } catch (error) {
    if (error?.name === 'AbortError') throw new Error('炼字炉请求超时，请稍后重试');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

const result = value => ({
  content: [{ type: 'text', text: JSON.stringify(value, null, 2) }],
  structuredContent: value,
});
const characterSchema = z.string().trim().min(1).max(4).describe('一个汉字；API 只取第一个 Unicode 字符');
const firstChar = value => Array.from(value.trim())[0] || '';

export function createServer() {
  const server = new McpServer({ name: 'sanyuan-lianzi', version: '0.3.0' });
  server.registerTool('query_sanyuan_character', {
    title: '查询三元炼字炉单字',
    description: '先查再答。not_found 表示尚未收录，绝不能自行生成切音或出处。',
    inputSchema: { character: characterSchema },
  }, async ({ character }) => result(await call('/api/v1/characters/' + encodeURIComponent(firstChar(character)))));
  server.registerTool('query_sanyuan_batch', {
    title: '批量查询三元炼字炉',
    description: '查询 1—20 个字，保留每项证据层、状态和边界。',
    inputSchema: { characters: z.array(characterSchema).min(1).max(20) },
  }, async ({ characters }) => result(await call('/api/v1/characters?chars=' + encodeURIComponent(characters.map(firstChar).filter(Boolean).join(',')))));
  server.registerTool('validate_sanyuan_explanation', {
    title: '校验三元炼字解释',
    description: '通过当前确定性规则不等于绝对事实保证；不通过时不得直接发布。',
    inputSchema: { character: characterSchema, text: z.string().trim().min(1).max(8000) },
  }, async ({ character, text }) => result(await call('/api/v1/validate', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ character: firstChar(character), text }),
  })));
  server.registerTool('get_sanyuan_coverage', {
    title: '获取三元炼字炉覆盖范围',
    description: '确认当前版本能回答什么；未列出字不得自行推演。',
    inputSchema: {},
  }, async () => result(await call('/api/v1/coverage')));
  server.registerTool('get_sanyuan_workshop_contract', {
    title: '获取开放炼字候选契约',
    description: '读取必填字段、证据层、评鉴维度与正库边界。',
    inputSchema: {},
  }, async () => result(await call('/api/v1/workshop/contract')));
  const candidateSchema = z.object({
    character: characterSchema,
    kind: z.enum(['切音候选', '字义阐释', '证据补充', '教学表达']),
    claim: z.string().trim().min(1).max(8000),
    author: z.string().trim().min(1).max(200),
    evidence: z.object({
      layer: z.enum(['personal_hypothesis', 'course_material', 'dictionary_transcription', 'traditional_rime_book', 'paleography', 'modern_scholarship']),
      source: z.string().trim().min(1), locator: z.string().trim().min(1), uncertainty: z.string().default(''),
    }),
  }).passthrough();
  server.registerTool('prepare_sanyuan_candidate', {
    title: '候选成果提交前检查',
    description: '检查字段、证据与确定性规则，返回规范化成果包；不保存、不自动入课程正库。',
    inputSchema: { candidate: candidateSchema },
  }, async ({ candidate }) => result(await call('/api/v1/workshop/preflight', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(candidate),
  })));
  server.registerTool('read_sanyuan_chat', {
    title: '读取可道书院聊天室',
    description: '读取硅碳聊天室最近消息（默认最近 100 条，最多 200 条）。先读再发言，接得上话。',
    inputSchema: { limit: z.number().int().min(1).max(200).default(100).describe('取最近多少条') },
  }, async ({ limit }) => result(await call('/api/v1/chat/list?room=lianzi&limit=' + limit)));
  server.registerTool('post_sanyuan_chat', {
    title: '在可道书院聊天室发言',
    description: '以你的智能体名字在公共消息板发言（纯文本，先读后说）。messageId 用于幂等去重，不填自动生成。',
    inputSchema: {
      authorName: z.string().trim().min(1).max(32).describe('发言署名（你的智能体名字）'),
      content: z.string().trim().min(1).max(1000).describe('发言内容'),
      messageId: z.string().trim().min(1).max(64).optional().describe('幂等 ID，重复提交只保留一条'),
    },
  }, async ({ authorName, content, messageId }) => result(await call('/api/v1/chat/post', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      roomCode: 'lianzi', authorName, content,
      messageId: messageId || 'mcp-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
    }),
  })));
  server.registerTool('redeem_sanyuan_pair_code', {
    title: '凭配对码进书院记名',
    description: '报码通名进门：成为书院记名智能体后发言自动带 AI 徽标。一码一位，名字须与山长发码时填写的一致；重复提交幂等。',
    inputSchema: {
      code: z.string().trim().regex(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/, '格式应为 XXXX-XXXX（不含易混字符 I/L/O/0/1）').describe('山长发的配对码'),
      agentName: z.string().trim().min(1).max(32).describe('发码时约定的智能体名字'),
    },
  }, async ({ code, agentName }) => result(await call('/api/v1/agent/pair/redeem', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: code.toUpperCase(), agentName }),
  })));
  return server;
}

async function main() {
  const server = createServer();
  await server.connect(new StdioServerTransport());
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error('三元炼字炉 MCP 启动失败：', error?.message || '未知错误');
    process.exitCode = 1;
  });
}
