import * as cheerio from 'cheerio';
import type { TurnstileChallenge } from '../types';

/** 브라우저 위젯이 토큰을 실어 보내는 폼 필드 이름 */
export const TURNSTILE_FIELD = 'cf-turnstile-response';

/** 페이지에 Cloudflare Turnstile 위젯이 있으면 보안 확인에 필요한 정보를 돌려줍니다. */
export function findTurnstileChallenge(html: string | undefined, pageUrl: string): TurnstileChallenge | undefined {
  if (!html || !cheerio.load(html)('#dc-turnstile').length) return undefined;
  return {
    type: 'turnstile',
    siteKey: html.match(/dcTsSiteKey\s*=\s*['"]([^'"]+)['"]/)?.[1],
    action: html.match(/dcTsAction\s*=\s*['"]([^'"]+)['"]/)?.[1],
    pageUrl,
  };
}
