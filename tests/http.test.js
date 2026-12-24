const http = require('http');

jest.mock('../src/config', () => {
  const actual = jest.requireActual('../src/config');
  return { ...actual, HTTP: { ...actual.HTTP, RETRY_DELAY: 1 } };
});

const { getWithRetry, postWithRetry } = require('../src/http');
const { CrawlError, createHttpError } = require('../src/util');

let server;
let baseUrl;
let hits;

beforeAll(done => {
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  server = http.createServer((req, res) => {
    hits += 1;
    res.statusCode = Number(req.url.slice(1));
    res.end('body');
  });
  server.listen(0, '127.0.0.1', () => {
    baseUrl = `http://127.0.0.1:${server.address().port}`;
    done();
  });
});

afterAll(done => {
  console.warn.mockRestore();
  server.close(done);
});

beforeEach(() => { hits = 0; });

test.each([[400, 'network'], [403, 'auth'], [404, 'notFound']])('%i 응답은 재시도하지 않는다', async (status, type) => {
  const err = await getWithRetry(`${baseUrl}/${status}`).catch(e => e);
  expect(err).toBeInstanceOf(CrawlError);
  expect(err.type).toBe(type);
  expect(hits).toBe(1);
});

test.each([[429, 'rate_limit'], [500, 'server']])('%i 응답은 기본 3회 재시도한다', async (status, type) => {
  await expect(getWithRetry(`${baseUrl}/${status}`)).rejects.toMatchObject({ type });
  expect(hits).toBe(4);
});

test.each([[0, 1], [2, 3]])('retryCount %i은 GET과 POST에 모두 적용된다', async (retryCount, expected) => {
  await expect(getWithRetry(`${baseUrl}/500`, { retryCount })).rejects.toBeInstanceOf(CrawlError);
  expect(hits).toBe(expected);
  hits = 0;
  await expect(postWithRetry(`${baseUrl}/500`, '', { retryCount })).rejects.toBeInstanceOf(CrawlError);
  expect(hits).toBe(expected);
});

test('타임아웃과 연결 거부는 계속 재시도 대상이다', () => {
  expect(createHttpError({ code: 'ECONNABORTED' }, 'x').isRetryable()).toBe(true);
  expect(createHttpError({ code: 'ECONNREFUSED' }, 'x').isRetryable()).toBe(true);
});
