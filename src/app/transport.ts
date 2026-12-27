import * as http from 'node:http';
import * as https from 'node:https';
import * as http2 from 'node:http2';
import { gunzipSync } from 'node:zlib';
import { prepareAppPost, type PreparedBody } from './body';
import { acquireH2, appHttpsAgent, H2UnavailableError } from './connection-pool';

const APP_ORIGIN = 'https://app.dcinside.com';
const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;
const MAX_REDIRECTS = 5;

type RawResponse = {
  status: number;
  headers: http.IncomingHttpHeaders | http2.IncomingHttpHeaders;
  body: Buffer;
};

// 두 프로토콜 모두 스트림을 끝까지 읽되, 상한을 넘기면 즉시 읽기를 중단한다.
async function readBody(stream: http.IncomingMessage | http2.ClientHttp2Stream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of stream) {
    bytes += chunk.length;
    if (bytes > MAX_RESPONSE_BYTES) {
      throw new Error('앱 API 응답이 허용 크기를 넘었습니다.');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, bytes);
}

function asResponse({ status, headers, body }: RawResponse): Response {
  if (status < 200 || status > 599) throw new Error('앱 API HTTP 상태가 올바르지 않습니다.');
  const responseHeaders = new Headers();
  for (const name of ['content-type', 'cf-mitigated']) {
    const value = headers[name];
    if (typeof value === 'string') responseHeaders.set(name, value);
  }
  if (headers['content-encoding'] === 'gzip') {
    body = gunzipSync(body, { maxOutputLength: MAX_RESPONSE_BYTES });
  }
  const text = [204, 205, 304].includes(status) ? null : body.toString('utf8');
  return new Response(text, { status, headers: responseHeaders });
}

function requestHeaders(target: URL, init: RequestInit, body?: PreparedBody, h2 = false) {
  const supplied = new Headers(init.headers);
  const headers: Record<string, string> = {
    'User-Agent': supplied.get('user-agent') || 'dcinside.app',
    Referer: supplied.get('referer') || 'http://www.dcinside.com',
  };
  if (!body) {
    supplied.forEach((value, name) => {
      if (!['host', 'connection', 'user-agent', 'referer', 'accept-encoding'].includes(name)) headers[name] = value;
    });
  }
  if (!h2) {
    headers.Host = target.host;
    headers.Connection = supplied.get('connection') || 'Keep-Alive';
  }
  headers['Accept-Encoding'] = supplied.get('accept-encoding') || 'gzip';
  if (body) {
    headers['Content-Type'] = body.contentType;
    headers['Content-Length'] = String(body.bytes.length);
  }
  return headers;
}

async function sendH1(target: URL, init: RequestInit, body?: PreparedBody): Promise<RawResponse> {
  const secure = target.protocol === 'https:';
  const client = secure ? https : http;
  const response = await new Promise<http.IncomingMessage>((resolve, reject) => {
    const request = client.request(target, {
      method: body ? 'POST' : 'GET',
      headers: requestHeaders(target, init, body),
      signal: init.signal,
      agent: secure ? appHttpsAgent : undefined,
    }, resolve);
    request.on('error', reject);
    request.end(body?.bytes);
  });
  return { status: response.statusCode || 0, headers: response.headers, body: await readBody(response) };
}

async function sendH2(
  session: http2.ClientHttp2Session,
  target: URL,
  init: RequestInit,
  body?: PreparedBody,
): Promise<RawResponse> {
  const fields: http2.OutgoingHttpHeaders = {
    ':method': body ? 'POST' : 'GET',
    ':scheme': target.protocol.slice(0, -1),
    ':authority': target.host,
    ':path': target.pathname + target.search,
    ...requestHeaders(target, init, body, true),
  };

  let stream: http2.ClientHttp2Stream;
  try {
    stream = session.request(fields, { signal: init.signal, endStream: !body });
  } catch (error) {
    // 세션이 요청을 받기 전에 닫힌 경우에만 전송 경로를 바꿀 수 있다.
    if (body && !init.signal?.aborted) return sendH1(target, init, body);
    throw error;
  }

  // 스트림이 열린 뒤에는 전송 여부가 불확실해도 POST를 다시 보내지 않는다.
  let headers: http2.IncomingHttpHeaders = {};
  stream.once('response', value => { headers = value; });
  if (body) stream.end(body.bytes);
  const data = await readBody(stream);
  if (stream.rstCode) throw new Error('앱 API HTTP/2 응답 전에 연결이 닫혔습니다.');
  return { status: Number(headers[':status']) || 0, headers, body: data };
}

/** HTTP/2 연결을 우선 사용하고, GET만 같은 원점의 리다이렉트를 따라간다. */
export async function requestApp(url: string, init: RequestInit = {}): Promise<Response> {
  init.signal?.throwIfAborted();
  const body = init.method?.toUpperCase() === 'POST' ? await prepareAppPost(init.body) : undefined;
  let target = new URL(url);
  const origin = target.origin;
  let useH2 = true;
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
    // 응답과 함께 GOAWAY가 올 수 있다. 다음 URL은 풀에서 사용 가능한 세션을 다시 받는다.
    let lease: Awaited<ReturnType<typeof acquireH2>> = null;
    if (useH2) {
      try {
        lease = await acquireH2(origin, init.signal);
      } catch (error) {
        if (!(error instanceof H2UnavailableError)) throw error;
      }
      useH2 = lease !== null;
    }

    let response: RawResponse;
    try {
      init.signal?.throwIfAborted();
      response = lease
        ? await sendH2(lease.session, target, init, body)
        : await sendH1(target, init, body);
    } finally {
      lease?.release();
    }

    const location = response.headers.location;
    if (body || response.status < 300 || response.status >= 400 || !location) {
      return asResponse(response);
    }
    target = new URL(location, target);
    if (target.origin !== origin) throw new Error('앱 API가 다른 호스트로 리다이렉트했습니다.');
  }
  throw new Error('앱 API 리다이렉트 횟수를 초과했습니다.');
}

const APP_POST_URLS = new Set([
  APP_ORIGIN + '/api/comment_ok.php',
  APP_ORIGIN + '/api/gall_del.php',
  APP_ORIGIN + '/api/comment_del.php',
  'https://upload.dcinside.com/_app_write_api.php',
  'https://msign.dcinside.com/api/login',
]);

export const appFetch: typeof fetch = async (input, init: RequestInit = {}) => {
  if (input instanceof Request) return fetch(input, init);
  const url = new URL(input);
  const method = (init.method || 'GET').toUpperCase();
  const appGet = method === 'GET' && url.origin === APP_ORIGIN;
  const appPost = method === 'POST' && APP_POST_URLS.has(url.origin + url.pathname);
  if (appGet || appPost) return requestApp(url.href, init);
  return fetch(input, init);
};
