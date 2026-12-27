import { randomUUID } from 'node:crypto';

const MAX_REQUEST_BYTES = 20 * 1024 * 1024;

export type PreparedBody = { bytes: Buffer; contentType: string };

/** OkHttp FormBody.Builder.add()의 UTF-8 인코딩. 공백은 %20이며 +는 %2B이다. */
function formComponent(value: string): string {
  return encodeURIComponent(value).replace(/[!'()~]/g, character =>
    `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
}

function quote(value: string): string {
  return `"${value.replace(/\n/g, '%0A').replace(/\r/g, '%0D').replace(/"/g, '%22')}"`;
}

/** OkHttp MultipartBody의 UUID 경계, 부분 헤더, CRLF 형식에 맞춘다. */
async function multipartBody(form: FormData): Promise<PreparedBody> {
  const boundary = randomUUID();
  const chunks: Buffer[] = [];
  for (const [name, value] of form.entries()) {
    const data = typeof value === 'string' ? Buffer.from(value, 'utf8') : Buffer.from(await value.arrayBuffer());
    const filename = typeof value === 'string' ? '' : `; filename=${quote(encodeURIComponent(value.name || 'blob').replace(/%20/g, '+'))}`;
    const type = typeof value === 'string' || !value.type ? '' : `Content-Type: ${value.type}\r\n`;
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name=${quote(name)}${filename}\r\n${type}Content-Length: ${data.length}\r\n\r\n`, 'utf8'));
    chunks.push(data, Buffer.from('\r\n'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  const bytes = Buffer.concat(chunks);
  if (bytes.length > MAX_REQUEST_BYTES) throw new Error('앱 API 요청 본문이 허용 크기를 넘었습니다.');
  return { bytes, contentType: `multipart/form-data; boundary=${boundary}` };
}

export async function prepareAppPost(body: BodyInit | null | undefined): Promise<PreparedBody> {
  if (body instanceof FormData) return multipartBody(body);
  if (body instanceof URLSearchParams) {
    const encoded = Array.from(body, ([name, value]) => `${formComponent(name)}=${formComponent(value)}`).join('&');
    const bytes = Buffer.from(encoded, 'utf8');
    if (bytes.length > MAX_REQUEST_BYTES) throw new Error('앱 API 요청 본문이 허용 크기를 넘었습니다.');
    return { bytes, contentType: 'application/x-www-form-urlencoded' };
  }
  throw new Error('앱 API POST는 FormData 또는 URLSearchParams 본문이 필요합니다.');
}
