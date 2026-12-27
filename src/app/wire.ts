export type AppPacket = Record<string, any>;

export class AppApiError extends Error {
  constructor(message: string, readonly status: number, readonly cause?: string) {
    super(message);
    this.name = 'AppApiError';
  }
}

export function firstPacket(value: unknown): AppPacket {
  if (Array.isArray(value)) return firstPacket(value[0]);
  if (!value || typeof value !== 'object') return {};
  const packet = value as AppPacket;
  const keys = Object.keys(packet);
  if (keys.length && keys.every(key => /^\d+$/.test(key))) return firstPacket(packet[keys[0]]);
  return packet;
}

export async function readPacket(response: Response): Promise<AppPacket> {
  const text = (await response.text()).trim();
  if (response.headers.get('cf-mitigated') === 'challenge') {
    throw new AppApiError(`Cloudflare 보안 확인이 필요합니다. (HTTP ${response.status})`, response.status, 'cloudflare_challenge');
  }
  if (response.status === 403 && /Sorry, you have been blocked/i.test(text) && /Cloudflare/i.test(text)) {
    throw new AppApiError('Cloudflare에서 앱 API 요청을 차단했습니다. (HTTP 403)', 403, 'cloudflare_block');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.startsWith('(') && text.endsWith(')') ? text.slice(1, -1) : text);
  } catch {
    throw new AppApiError(`앱 API가 JSON 응답을 보내지 않았습니다. (HTTP ${response.status})`, response.status);
  }
  if (!response.ok) {
    const packet = firstPacket(parsed);
    throw new AppApiError(String(packet.cause || packet.msg || `앱 API HTTP ${response.status}`), response.status);
  }
  return firstPacket(parsed);
}

export function failed(packet: AppPacket): boolean {
  const value = packet.result;
  return value === false || value === 0 || ['false', '0', 'fail', 'N', 'n'].includes(String(value));
}

export function packetMessage(packet: AppPacket): string {
  return String(packet.cause || packet.msg || '앱 API 요청이 거절되었습니다.');
}

/** Java URLEncoder의 공백과 일부 기호 처리에 맞춘 UTF-8 인코딩. */
export function appEncode(value: string): string {
  return encodeURIComponent(value)
    .replace(/[!'()~]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(/%20/g, '+');
}

export function asString(value: unknown): string {
  return value === null || value === undefined ? '' : String(value);
}

export function asNumber(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
