import { parseRedirectFromHtml } from './mobileCommon';

/**
 * /del/board, /del/comment 응답을 해석합니다.
 * 두 엔드포인트는 HTTP 200과 함께 `{ result, cause }` JSON으로 실패를 알리므로 상태 코드만으로 판단하면 안 됩니다.
 */
export function parseDeleteResponse(status: number, body: unknown): { success: boolean; message?: string } {
  const statusOk = status >= 200 && status < 400;
  let json: any = body && typeof body === 'object' ? body : undefined;
  if (typeof body === 'string' && body.trim().startsWith('{')) {
    try {
      json = JSON.parse(body);
    } catch (_) {
      // JSON이 아니면 아래에서 HTML로 해석
    }
  }

  if (json) {
    const message = json.cause || json.message || undefined;
    const accepted = json.result === undefined ? !message : [true, 1, '1'].includes(json.result);
    return { success: statusOk && accepted, message };
  }

  const { message } = parseRedirectFromHtml(typeof body === 'string' ? body : '');
  return { success: statusOk && (!message || /삭제되었습니다|완료/.test(message)), message };
}
