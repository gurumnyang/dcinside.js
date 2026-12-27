const http2 = require('node:http2');
const http = require('node:http');
const { gzipSync } = require('node:zlib');
const { prepareAppPost } = require('../src/app/body');
const { requestApp } = require('../src/app/transport');
const pool = require('../src/app/connection-pool');
const { closeAppConnections } = pool;

test('앱 form POST는 HTTP/2에서 한 번만 전송하고 응답을 받는다', async () => {
  const received = [];
  const server = http2.createServer();
  server.on('stream', (stream, headers) => {
    const chunks = [];
    stream.on('data', chunk => chunks.push(chunk));
    stream.on('end', () => {
      received.push({ headers, body: Buffer.concat(chunks).toString() });
      stream.respond({ ':status': 200, 'content-type': 'application/json' });
      stream.end('{"result":true}');
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const body = new URLSearchParams({ id: 'programming', memo: '한 글' });
    const response = await requestApp(`http://127.0.0.1:${server.address().port}/api/comment_ok.php`, {
      method: 'POST', body,
      headers: { 'User-Agent': 'dcinside.app', Referer: 'http://www.dcinside.com' },
    });
    expect(await response.json()).toEqual({ result: true });
    expect(received).toHaveLength(1);
    expect(received[0].headers[':method']).toBe('POST');
    expect(received[0].headers['content-type']).toBe('application/x-www-form-urlencoded');
    expect(received[0].headers['accept-encoding']).toBe('gzip');
    expect(received[0].body).toBe('id=programming&memo=%ED%95%9C%20%EA%B8%80');
  } finally {
    closeAppConnections();
    await new Promise(resolve => server.close(resolve));
  }
});

test('앱 GET과 POST는 같은 원점의 HTTP/2 연결을 재사용한다', async () => {
  const sessions = new Set();
  const server = http2.createServer();
  server.on('stream', (stream) => {
    sessions.add(stream.session);
    stream.respond({ ':status': 200, 'content-type': 'application/json' });
    stream.end('{"result":true}');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const url = `http://127.0.0.1:${server.address().port}/api/x`;
    await requestApp(url);
    await requestApp(url);
    await requestApp(url, { method: 'POST', body: new URLSearchParams({ id: 'programming' }) });
    expect(sessions.size).toBe(1);
  } finally {
    closeAppConnections();
    await new Promise(resolve => server.close(resolve));
  }
});

test('POST 본문 전송 뒤 스트림 오류는 자동 재전송하지 않는다', async () => {
  let received = 0;
  const server = http2.createServer();
  server.on('stream', stream => {
    stream.on('error', () => {});
    stream.on('data', () => {});
    stream.on('end', () => {
      received++;
      stream.close(http2.constants.NGHTTP2_INTERNAL_ERROR);
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const url = `http://127.0.0.1:${server.address().port}/api/comment_ok.php`;
    await expect(requestApp(url, { method: 'POST', body: new URLSearchParams({ memo: '댓글' }) })).rejects.toThrow();
    expect(received).toBe(1);
  } finally {
    closeAppConnections();
    await new Promise(resolve => server.close(resolve));
  }
});

test('OkHttp FormBody 인코딩은 공백, 더하기, 퍼센트, 한글을 구별한다', async () => {
  const body = new URLSearchParams({ 'a b': 'a+b % 한글!~' });
  const prepared = await prepareAppPost(body);
  expect(prepared.bytes.toString()).toBe('a%20b=a%2Bb%20%25%20%ED%95%9C%EA%B8%80%21%7E');
});

test('앱 글쓰기 multipart는 OkHttp 형식의 UUID 경계와 부분 길이를 쓴다', async () => {
  const form = new FormData();
  form.append('subject', '제목');
  form.append('content', '본문');
  const { bytes, contentType } = await prepareAppPost(form);
  const boundary = contentType.split('boundary=')[1];
  const text = bytes.toString('utf8');
  expect(boundary).toMatch(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
  expect(text).toContain(`--${boundary}\r\nContent-Disposition: form-data; name="subject"\r\nContent-Length: 6\r\n\r\n제목\r\n`);
  expect(text).toContain('Content-Disposition: form-data; name="content"\r\nContent-Length: 6\r\n\r\n본문\r\n');
  expect(text.endsWith(`--${boundary}--\r\n`)).toBe(true);
});

test('HTTP/2를 사용할 수 없으면 HTTP/1.1로 POST를 한 번 전송하고 gzip을 해제한다', async () => {
  const requests = [];
  const server = http.createServer((request, response) => {
    const chunks = [];
    request.on('data', chunk => chunks.push(chunk));
    request.on('end', () => {
      requests.push({ method: request.method, body: Buffer.concat(chunks).toString() });
      response.writeHead(200, { 'Content-Encoding': 'gzip', 'Content-Type': 'application/json' });
      response.end(gzipSync('{"result":true}'));
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const acquire = jest.spyOn(pool, 'acquireH2').mockResolvedValue(null);
  try {
    const url = `http://127.0.0.1:${server.address().port}/post`;
    const response = await requestApp(url, { method: 'POST', body: new URLSearchParams({ text: 'a b' }) });
    expect(await response.json()).toEqual({ result: true });
    expect(requests).toEqual([{ method: 'POST', body: 'text=a%20b' }]);
  } finally {
    acquire.mockRestore();
    await new Promise(resolve => server.close(resolve));
  }
});

test('HTTP/2 연결 직후 취소된 POST는 스트림을 열지 않고 연결을 반환한다', async () => {
  const controller = new AbortController();
  const session = { request: jest.fn() };
  const release = jest.fn();
  const acquire = jest.spyOn(pool, 'acquireH2').mockImplementation(async () => {
    controller.abort();
    return { session, release };
  });
  try {
    const response = requestApp('https://local.invalid/post', {
      method: 'POST', body: new URLSearchParams(), signal: controller.signal,
    });
    await expect(response).rejects.toMatchObject({ name: 'AbortError' });
    expect(session.request).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledTimes(1);
  } finally {
    acquire.mockRestore();
  }
});

test('HTTP/2 POST의 리다이렉트는 따라가지 않고 첫 응답을 반환한다', async () => {
  const server = http2.createServer();
  let received = 0;
  server.on('stream', stream => {
    received++;
    stream.resume();
    stream.respond({ ':status': 307, location: '/other' });
    stream.end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const url = `http://127.0.0.1:${server.address().port}/post`;
    const response = await requestApp(url, { method: 'POST', body: new URLSearchParams({ text: 'test' }) });
    expect(response.status).toBe(307);
    expect(received).toBe(1);
  } finally {
    closeAppConnections();
    await new Promise(resolve => server.close(resolve));
  }
});
