const http = require('node:http');
const http2 = require('node:http2');
const net = require('node:net');
const { once } = require('node:events');
const { gzipSync } = require('node:zlib');
const { requestApp } = require('../src/app/transport');
const pool = require('../src/app/connection-pool');
const { closeAppConnections } = pool;

afterEach(() => jest.restoreAllMocks());

test('Node 내장 전송은 앱 헤더를 유지해 같은 호스트의 리다이렉트를 따라간다', async () => {
  const requests = [];
  const server = http.createServer((request, response) => {
    requests.push({
      path: request.url, agent: request.headers['user-agent'], referer: request.headers.referer,
      connection: request.headers.connection, encoding: request.headers['accept-encoding'],
    });
    if (request.url === '/api/redirect.php') {
      response.writeHead(302, { Location: '/api/gall_list_new.php' });
      response.end();
    } else {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end('{"result":true}');
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    jest.spyOn(pool, 'acquireH2').mockResolvedValue(null);
    const response = await requestApp(`${base}/api/redirect.php`, {
      headers: { 'User-Agent': 'dcinside.app', Referer: 'http://www.dcinside.com' },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ result: true });
    expect(requests).toEqual([
      { path: '/api/redirect.php', agent: 'dcinside.app', referer: 'http://www.dcinside.com', connection: 'Keep-Alive', encoding: 'gzip' },
      { path: '/api/gall_list_new.php', agent: 'dcinside.app', referer: 'http://www.dcinside.com', connection: 'Keep-Alive', encoding: 'gzip' },
    ]);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('Node 내장 전송은 OkHttp처럼 gzip 요청의 응답을 해제한다', async () => {
  const server = http.createServer((_request, response) => {
    response.writeHead(200, { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' });
    response.end(gzipSync('{"result":true}'));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    jest.spyOn(pool, 'acquireH2').mockResolvedValue(null);
    const response = await requestApp(`http://127.0.0.1:${server.address().port}/api/x`, {});
    expect(await response.json()).toEqual({ result: true });
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('Node 내장 전송은 거절 응답을 성공으로 바꾸지 않는다', async () => {
  const server = http.createServer((_request, response) => {
    response.writeHead(403, { 'Content-Type': 'text/html', 'cf-mitigated': 'challenge' });
    response.end('blocked');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    jest.spyOn(pool, 'acquireH2').mockResolvedValue(null);
    const response = await requestApp(`http://127.0.0.1:${server.address().port}/api/x`, {});
    expect(response.status).toBe(403);
    expect(response.headers.get('cf-mitigated')).toBe('challenge');
    expect(await response.text()).toBe('blocked');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('TLS 협상이 멈추면 기존 대기자는 유지하고 다음 요청은 새 연결을 연다', async () => {
  const sockets = [];
  const server = net.createServer(socket => {
    sockets.push(socket);
    socket.on('error', () => {});
    socket.resume(); // TCP 연결만 수락하고 TLS 협상에는 답하지 않는다.
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `https://127.0.0.1:${server.address().port}/api/x`;
  const first = new AbortController();
  const shared = new AbortController();
  try {
    const connected = once(server, 'connection');
    const a = requestApp(url, { signal: first.signal });
    const b = requestApp(url, { signal: shared.signal }).catch(error => error);
    await connected;
    first.abort();
    await expect(a).rejects.toMatchObject({ name: 'AbortError' });
    expect(sockets).toHaveLength(1);
    expect(sockets[0].destroyed).toBe(false);

    await expect(requestApp(url, { signal: AbortSignal.timeout(200) })).rejects.toMatchObject({ name: 'TimeoutError' });
    expect(sockets).toHaveLength(2);
    expect(sockets[0].destroyed).toBe(false);
    shared.abort();
    await expect(b).resolves.toMatchObject({ name: 'AbortError' });

    await expect(requestApp(url, { signal: AbortSignal.timeout(200) })).rejects.toMatchObject({ name: 'TimeoutError' });
    expect(sockets).toHaveLength(3);
    expect(sockets[0].destroyed).toBe(true);
    expect(sockets[1].destroyed).toBe(true);
  } finally {
    shared.abort();
    closeAppConnections();
    sockets.forEach(socket => socket.destroy());
    await new Promise(resolve => server.close(resolve));
  }
});

test.each([false, true])('HTTP/2 리다이렉트와 gzip 응답을 처리한다 (GOAWAY=%s)', async goaway => {
  const requests = [];
  const sessions = new Set();
  const server = http2.createServer();
  server.on('stream', (stream, headers) => {
    sessions.add(stream.session);
    requests.push({ path: headers[':path'], agent: headers['user-agent'], referer: headers.referer, encoding: headers['accept-encoding'] });
    if (headers[':path'] === '/api/redirect.php') {
      stream.respond({ ':status': 302, location: '/api/gall_list_new.php' });
      if (goaway) stream.session.goaway(0, stream.id);
      stream.end();
    } else {
      stream.respond({ ':status': 200, 'content-type': 'application/json', 'content-encoding': 'gzip' });
      stream.end(gzipSync('{"result":true}'));
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const origin = `http://127.0.0.1:${server.address().port}`;
    const lease = await pool.acquireH2(origin);
    const closed = once(lease.session, 'close');
    lease.release();
    const response = await requestApp(`${origin}/api/redirect.php`, {
      headers: { 'User-Agent': 'dcinside.app', Referer: 'http://www.dcinside.com' },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ result: true });
    expect(sessions.size).toBe(goaway ? 2 : 1);
    if (goaway) await closed; // 서버가 먼저 소켓을 닫지 않아도 클라이언트가 정리해야 한다.
    expect(requests).toEqual([
      { path: '/api/redirect.php', agent: 'dcinside.app', referer: 'http://www.dcinside.com', encoding: 'gzip' },
      { path: '/api/gall_list_new.php', agent: 'dcinside.app', referer: 'http://www.dcinside.com', encoding: 'gzip' },
    ]);
  } finally {
    closeAppConnections();
    for (const session of sessions) session.destroy();
    await new Promise(resolve => server.close(resolve));
  }
});

test('GET 리다이렉트는 다른 원점에 요청을 보내지 않는다', async () => {
  const server = http.createServer((_request, response) => {
    response.writeHead(302, { Location: 'https://local.invalid/' });
    response.end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    jest.spyOn(pool, 'acquireH2').mockResolvedValue(null);
    await expect(requestApp(`http://127.0.0.1:${server.address().port}/start`)).rejects.toThrow('다른 호스트');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test.each(['GET', 'POST'])('HTTP/2 %s 응답을 읽는 중에도 요청을 취소할 수 있다', async method => {
  const controller = new AbortController();
  const server = http2.createServer();
  let received = 0;
  server.on('stream', stream => {
    received++;
    stream.on('error', () => {});
    stream.resume();
    stream.respond({ ':status': 200 });
    stream.write('partial', () => controller.abort());
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const url = `http://127.0.0.1:${server.address().port}/stream`;
    const body = method === 'POST' ? new URLSearchParams({ text: 'test' }) : undefined;
    await expect(requestApp(url, { method, body, signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(received).toBe(1);
  } finally {
    closeAppConnections();
    await new Promise(resolve => server.close(resolve));
  }
});

test.each(['raw', 'gzip'])('응답 크기 제한은 %s 본문에도 적용된다', async format => {
  const bytes = Buffer.alloc(5 * 1024 * 1024 + 1);
  const server = http.createServer((_request, response) => {
    if (format === 'gzip') response.setHeader('Content-Encoding', 'gzip');
    response.end(format === 'gzip' ? gzipSync(bytes) : bytes);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    jest.spyOn(pool, 'acquireH2').mockResolvedValue(null);
    const response = requestApp(`http://127.0.0.1:${server.address().port}/large`);
    if (format === 'gzip') {
      await expect(response).rejects.toMatchObject({ code: 'ERR_BUFFER_TOO_LARGE' });
    } else {
      await expect(response).rejects.toThrow('허용 크기');
    }
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
