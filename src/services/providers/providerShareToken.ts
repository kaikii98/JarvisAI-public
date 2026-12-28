import type { ServiceType } from '@/types/provider';

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

/** 纯 JS 同步 SHA-256（零外部 ESM 依赖，兼容 Jest / Hermes / JSC）。 */
function sha256(data: Uint8Array): Uint8Array {
  const bitLen = data.length * 8;
  const paddedLen = Math.ceil((data.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(data, 0);
  padded[data.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15]!, 7) ^ rotr(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3);
      const s1 = rotr(w[i - 2]!, 17) ^ rotr(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i]! + w[i]!) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false); outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false); outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false); outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false); outView.setUint32(28, h7, false);
  return out;
}

export type ShareApiType = 'openai' | 'anthropic' | 'gemini';

export interface ShareModelSummary {
  apiModelId: string;
  displayName: string;
  contextWindowTokens: number;
  maxOutputTokens: number;
}

export interface ProviderSharePayload {
  v: 1;
  name: string;
  apiType: ShareApiType;
  serviceType: ServiceType;
  presetKey: string | null;
  baseUrl: string;
  chatCompletionsPath: string;
  modelsPath: string;
  models: ShareModelSummary[];
  hasKey: boolean;
  encrypted?: boolean;
  saltHex?: string;
  cipherHex?: string;
  macHex?: string;
}

export interface DecodedProviderShare {
  name: string;
  apiType: ShareApiType;
  serviceType: ServiceType;
  presetKey: string | null;
  baseUrl: string;
  chatCompletionsPath: string;
  modelsPath: string;
  models: ShareModelSummary[];
  hasKey: boolean;
  requiresPin: boolean;
  apiKey: string | null;
}

export const SHARE_TOKEN_PREFIX = 'jarvisai://provider/import?config=';
const PIN_PATTERN = /^\d{4,6}$/;

function utf8ToBytes(str: string): Uint8Array {
  const encoded = encodeURIComponent(str);
  const bytes: number[] = [];
  for (let i = 0; i < encoded.length; i++) {
    if (encoded[i] === '%') {
      bytes.push(parseInt(encoded.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(encoded.charCodeAt(i));
    }
  }
  return new Uint8Array(bytes);
}

function bytesToUtf8(bytes: Uint8Array): string {
  let pct = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i] ?? 0;
    pct += '%' + b.toString(16).padStart(2, '0');
  }
  return decodeURIComponent(pct);
}

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const b1 = i + 1 < bytes.length ? (bytes[i + 1] ?? 0) : 0;
    const b2 = i + 2 < bytes.length ? (bytes[i + 2] ?? 0) : 0;
    out += B64_CHARS[b0 >> 2];
    out += B64_CHARS[((b0 & 3) << 4) | (b1 >> 4)];
    out += i + 1 < bytes.length ? B64_CHARS[((b1 & 15) << 2) | (b2 >> 6)] : '=';
    out += i + 2 < bytes.length ? B64_CHARS[b2 & 63] : '=';
  }
  return out;
}

function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/[\r\n\s]/g, '');
  if (clean.length === 0 || clean.length % 4 !== 0) {
    throw new Error('口令编码格式无效');
  }
  const bytes: number[] = [];
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = B64_CHARS.indexOf(clean[i] ?? '');
    const c1 = B64_CHARS.indexOf(clean[i + 1] ?? '');
    const c2 = clean[i + 2] === '=' ? -1 : B64_CHARS.indexOf(clean[i + 2] ?? '');
    const c3 = clean[i + 3] === '=' ? -1 : B64_CHARS.indexOf(clean[i + 3] ?? '');
    if (c0 < 0 || c1 < 0 || (clean[i + 2] !== '=' && c2 < 0) || (clean[i + 3] !== '=' && c3 < 0)) {
      throw new Error('口令包含非法字符');
    }
    bytes.push((c0 << 2) | (c1 >> 4));
    if (c2 >= 0) bytes.push(((c1 & 15) << 4) | (c2 >> 2));
    if (c3 >= 0) bytes.push(((c2 & 3) << 6) | c3);
  }
  return new Uint8Array(bytes);
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += (bytes[i] ?? 0).toString(16).padStart(2, '0');
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  if (hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) {
    throw new Error('密文格式无效');
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function randomSaltBytes(len = 16): Uint8Array {
  const out = new Uint8Array(len);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(out);
    return out;
  }
  for (let i = 0; i < len; i++) {
    out[i] = Math.floor(Math.random() * 256);
  }
  return out;
}

function deriveKeyMaterial(pin: string, salt: Uint8Array): { encKey: Uint8Array; macKey: Uint8Array } {
  const pinBytes = utf8ToBytes(pin);
  let state: Uint8Array = new Uint8Array(pinBytes.length + salt.length);
  state.set(pinBytes, 0);
  state.set(salt, pinBytes.length);
  // 2000 轮 SHA-256 拉伸 4–6 位 PIN，兼顾移动端性能与抗暴力破解
  for (let i = 0; i < 2000; i++) {
    state = sha256(state);
  }
  const encInput = new Uint8Array(state.length + 3);
  encInput.set(state, 0);
  encInput.set(utf8ToBytes('enc'), state.length);
  const macInput = new Uint8Array(state.length + 3);
  macInput.set(state, 0);
  macInput.set(utf8ToBytes('mac'), state.length);
  return { encKey: sha256(encInput), macKey: sha256(macInput) };
}

function xorKeystream(data: Uint8Array, encKey: Uint8Array): Uint8Array {
  const out = new Uint8Array(data.length);
  let counter = 0;
  for (let offset = 0; offset < data.length; offset += 32) {
    const blockIn = new Uint8Array(encKey.length + 4);
    blockIn.set(encKey, 0);
    blockIn[encKey.length] = (counter >> 24) & 0xff;
    blockIn[encKey.length + 1] = (counter >> 16) & 0xff;
    blockIn[encKey.length + 2] = (counter >> 8) & 0xff;
    blockIn[encKey.length + 3] = counter & 0xff;
    const keystream = sha256(blockIn);
    const chunkLen = Math.min(32, data.length - offset);
    for (let j = 0; j < chunkLen; j++) {
      out[offset + j] = (data[offset + j] ?? 0) ^ (keystream[j] ?? 0);
    }
    counter += 1;
  }
  return out;
}

function computeMac(macKey: Uint8Array, salt: Uint8Array, cipher: Uint8Array): Uint8Array {
  const input = new Uint8Array(macKey.length + salt.length + cipher.length);
  input.set(macKey, 0);
  input.set(salt, macKey.length);
  input.set(cipher, macKey.length + salt.length);
  return sha256(input);
}

export function isValidSharePin(pin: string): boolean {
  return PIN_PATTERN.test(pin.trim());
}

export function encodeProviderShareToken(opts: {
  name: string;
  apiType: ShareApiType;
  serviceType: ServiceType;
  presetKey: string | null;
  baseUrl: string;
  chatCompletionsPath: string;
  modelsPath: string;
  models: ShareModelSummary[];
  includeApiKey: boolean;
  apiKey?: string | null;
  pin?: string;
}): string {
  const includeKey = opts.includeApiKey && typeof opts.apiKey === 'string' && opts.apiKey.trim().length > 0;
  const payload: ProviderSharePayload = {
    v: 1,
    name: opts.name.trim() || '自定义服务商',
    apiType: opts.apiType,
    serviceType: opts.serviceType,
    presetKey: opts.presetKey,
    baseUrl: opts.baseUrl.trim(),
    chatCompletionsPath: opts.chatCompletionsPath.trim() || '/chat/completions',
    modelsPath: opts.modelsPath.trim() || '/models',
    models: opts.models.map((m) => ({
      apiModelId: m.apiModelId,
      displayName: m.displayName,
      contextWindowTokens: m.contextWindowTokens,
      maxOutputTokens: m.maxOutputTokens,
    })),
    hasKey: includeKey,
  };

  if (includeKey) {
    const cleanPin = (opts.pin ?? '').trim();
    if (!isValidSharePin(cleanPin)) {
      throw new Error('包含 API Key 时必须设置 4–6 位数字提取码（PIN）');
    }
    const salt = randomSaltBytes(16);
    const { encKey, macKey } = deriveKeyMaterial(cleanPin, salt);
    const plainBytes = utf8ToBytes(opts.apiKey!.trim());
    const cipher = xorKeystream(plainBytes, encKey);
    const mac = computeMac(macKey, salt, cipher);
    payload.encrypted = true;
    payload.saltHex = bytesToHex(salt);
    payload.cipherHex = bytesToHex(cipher);
    payload.macHex = bytesToHex(mac);
  }

  const jsonBytes = utf8ToBytes(JSON.stringify(payload));
  return `${SHARE_TOKEN_PREFIX}${encodeURIComponent(bytesToBase64(jsonBytes))}`;
}

export function decodeProviderShareToken(
  rawToken: string,
  pin?: string,
): DecodedProviderShare {
  const trimmed = rawToken.trim();
  if (!trimmed.startsWith(SHARE_TOKEN_PREFIX)) {
    throw new Error('口令格式无效：请粘贴以 jarvisai://provider/import?config= 开头的分享口令');
  }
  const rawConfig = trimmed.slice(SHARE_TOKEN_PREFIX.length).split('&')[0] ?? '';
  if (!rawConfig) {
    throw new Error('口令内容为空');
  }

  let payload: ProviderSharePayload;
  try {
    const b64 = decodeURIComponent(rawConfig);
    const jsonStr = bytesToUtf8(base64ToBytes(b64));
    payload = JSON.parse(jsonStr) as ProviderSharePayload;
  } catch {
    throw new Error('口令解析失败，请确认口令完整未截断');
  }

  if (
    !payload ||
    payload.v !== 1 ||
    typeof payload.name !== 'string' ||
    typeof payload.baseUrl !== 'string'
  ) {
    throw new Error('口令结构无效或版本不受支持');
  }

  const apiType: ShareApiType =
    payload.apiType === 'anthropic' || payload.apiType === 'gemini' ? payload.apiType : 'openai';
  const serviceType: ServiceType =
    payload.serviceType === 'subscription' || payload.serviceType === 'custom'
      ? payload.serviceType
      : 'pay_as_you_go';

  const models: ShareModelSummary[] = Array.isArray(payload.models)
    ? payload.models
        .filter((m) => m && typeof m.apiModelId === 'string' && m.apiModelId.trim().length > 0)
        .map((m) => ({
          apiModelId: m.apiModelId.trim(),
          displayName: typeof m.displayName === 'string' && m.displayName.trim() ? m.displayName.trim() : m.apiModelId.trim(),
          contextWindowTokens: Number(m.contextWindowTokens) > 0 ? Math.floor(Number(m.contextWindowTokens)) : 32768,
          maxOutputTokens: Number(m.maxOutputTokens) > 0 ? Math.floor(Number(m.maxOutputTokens)) : 4096,
        }))
    : [];

  let apiKey: string | null = null;
  const hasKey = Boolean(payload.hasKey);
  const requiresPin = Boolean(hasKey && payload.encrypted);

  if (hasKey && payload.encrypted) {
    const cleanPin = (pin ?? '').trim();
    if (!cleanPin) {
      return {
        name: payload.name,
        apiType,
        serviceType,
        presetKey: typeof payload.presetKey === 'string' ? payload.presetKey : null,
        baseUrl: payload.baseUrl,
        chatCompletionsPath: payload.chatCompletionsPath || '/chat/completions',
        modelsPath: payload.modelsPath || '/models',
        models,
        hasKey: true,
        requiresPin: true,
        apiKey: null,
      };
    }
    if (!isValidSharePin(cleanPin)) {
      throw new Error('提取码格式错误，请输入 4–6 位数字 PIN');
    }
    if (!payload.saltHex || !payload.cipherHex || !payload.macHex) {
      throw new Error('口令加密字段不完整');
    }
    const salt = hexToBytes(payload.saltHex);
    const cipher = hexToBytes(payload.cipherHex);
    const expectedMac = hexToBytes(payload.macHex);
    const { encKey, macKey } = deriveKeyMaterial(cleanPin, salt);
    const actualMac = computeMac(macKey, salt, cipher);
    let diff = actualMac.length ^ expectedMac.length;
    for (let i = 0; i < actualMac.length; i++) {
      diff |= (actualMac[i] ?? 0) ^ (expectedMac[i] ?? 0);
    }
    if (diff !== 0) {
      throw new Error('提取码（PIN）错误，无法解密 API Key');
    }
    apiKey = bytesToUtf8(xorKeystream(cipher, encKey));
  }

  return {
    name: payload.name,
    apiType,
    serviceType,
    presetKey: typeof payload.presetKey === 'string' ? payload.presetKey : null,
    baseUrl: payload.baseUrl,
    chatCompletionsPath: payload.chatCompletionsPath || '/chat/completions',
    modelsPath: payload.modelsPath || '/models',
    models,
    hasKey,
    requiresPin,
    apiKey,
  };
}

/** 按忽略大小写与首尾空格查找同名服务商，用于导入防误覆盖。 */
export function findConflictingProvider<T extends { name: string }>(
  targetName: string,
  providers: readonly T[],
): T | null {
  const normalized = targetName.trim().toLowerCase();
  if (normalized.length === 0) {
    return null;
  }
  return (
    providers.find((item) => item.name.trim().toLowerCase() === normalized) ??
    null
  );
}

/** 同名时生成不冲突的新名称（如 `Claude (副本)`、`Claude (副本 2)`）。 */
export function resolveUniqueProviderName(
  baseName: string,
  existingNames: readonly string[],
): string {
  const clean = baseName.trim() || '自定义服务商';
  const used = new Set(existingNames.map((n) => n.trim().toLowerCase()));
  if (!used.has(clean.toLowerCase())) {
    return clean;
  }
  const firstCandidate = `${clean} (副本)`;
  if (!used.has(firstCandidate.toLowerCase())) {
    return firstCandidate;
  }
  let index = 2;
  while (used.has(`${clean} (副本 ${index})`.toLowerCase())) {
    index += 1;
  }
  return `${clean} (副本 ${index})`;
}
