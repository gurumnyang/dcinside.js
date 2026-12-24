jest.mock('../src/http', () => ({ getWithRetry: jest.fn(), postWithRetry: jest.fn() }));
jest.mock('../src/config', () => {
  const actual = jest.requireActual('../src/config');
  return { ...actual, CRAWL: { ...actual.CRAWL, COMMENT_PAGE_SIZE: 2, DELAY_BETWEEN_REQUESTS: 0 } };
});

const { getWithRetry, postWithRetry } = require('../src/http');
const { getMobilePostContent } = require('../src/scraper/post/mobilePost');

const li = (no, reply) => `<li class="${reply ? 'comment-add' : 'comment'}" no="${no}"><button class="nick">n${no}</button><p class="txt">c${no}</p></li>`;
const list = (...items) => `<ul class="all-comment-lst">${items.join('')}</ul>`;
const postHtml = (total, comments) => `
  <span class="tit">제목</span><div class="thum-txtin">본문</div>
  <input id="id" value="real-id"><input id="no" value="77"><input id="reple_totalCnt" value="${total}">${comments}`;

beforeEach(() => jest.clearAllMocks());

test('댓글이 한 페이지면 추가 요청을 하지 않는다', async () => {
  getWithRetry.mockResolvedValue(postHtml(2, list(li(1), li(2))));
  const post = await getMobilePostContent('g', 77);
  expect(post.comments.items.map(c => c.id)).toEqual(['1', '2']);
  expect(postWithRetry).not.toHaveBeenCalled();
});

test('모든 페이지를 등록순으로 합치고 경계에 걸린 답글의 부모와 중복을 처리한다', async () => {
  // 서버는 최신 페이지를 1페이지로 준다. 3번은 2번의 답글이고, 4번은 페이지가 밀려 두 번 내려온다.
  getWithRetry.mockResolvedValue(postHtml(5, list(li(4), li(5))));
  postWithRetry
    .mockResolvedValueOnce(list(li(3, true), li(4)))
    .mockResolvedValueOnce(list(li(1), li(2)));

  const post = await getMobilePostContent('g', 77, { retryCount: 1, proxy: false });

  expect(post.comments.totalCount).toBe(5);
  expect(post.comments).not.toHaveProperty('incomplete');
  expect(post.comments.items.map(c => [c.id, c.parent])).toEqual([['1', '0'], ['2', '0'], ['3', '2'], ['4', '0'], ['5', '0']]);
  expect(postWithRetry).toHaveBeenCalledTimes(2);
  const [url, body, options] = postWithRetry.mock.calls[0];
  expect(url).toBe('https://m.dcinside.com/ajax/response-comment');
  expect(Object.fromEntries(new URLSearchParams(body))).toMatchObject({ id: 'real-id', no: '77', cpage: '2' });
  expect(options).toMatchObject({ retryCount: 1, proxy: false });
});

test('추가 페이지 수집이 실패해도 본문과 받은 댓글은 반환하고 오류를 남긴다', async () => {
  const error = jest.spyOn(console, 'error').mockImplementation(() => {});
  getWithRetry.mockResolvedValue(postHtml(4, list(li(3), li(4))));
  postWithRetry.mockRejectedValue(new Error('boom'));

  const post = await getMobilePostContent('g', 77);

  expect(post.content).toBe('본문');
  expect(post.comments.totalCount).toBe(4);
  expect(post.comments.incomplete).toBe(true);
  expect(post.comments.items.map(c => c.id)).toEqual(['3', '4']);
  expect(error).toHaveBeenCalledWith(expect.stringContaining('댓글 일부 수집 실패'));
  error.mockRestore();
});
