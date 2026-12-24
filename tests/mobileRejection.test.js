const { CookieJar } = require('tough-cookie');

jest.mock('../src/post/mobileCommon', () => ({
  ...jest.requireActual('../src/post/mobileCommon'),
  createMobileClient: jest.fn(),
}));

const { createMobileClient, WRITE_UPLOAD_URL } = require('../src/post/mobileCommon');
const { createMobilePost, deleteMobilePost } = require('../src/post/mobileWrite');
const { createMobileComment, deleteMobileComment } = require('../src/comment/mobileComment');

const turnstile = action => `<div id="dc-turnstile"></div><script>var dcTsSiteKey = 'site-key', dcTsAction = '${action}';</script>`;
const page = extra => `<meta name="csrf-token" content="csrf"><input id="user_id" value="member">
  <form id="writeForm"><input name="subject"><textarea name="memo"></textarea></form>${extra}`;

function mockClient(html, responses) {
  const post = jest.fn(async (url) => {
    if (url.endsWith('/ajax/access')) return { status: 200, data: { Block_key: 'key' } };
    const match = Object.keys(responses).find(suffix => url.endsWith(suffix));
    return { status: 200, data: match ? responses[match] : '' };
  });
  createMobileClient.mockReturnValue({ post, get: async () => ({ status: 200, headers: {}, data: html }) });
  return post;
}

const callTo = (post, suffix) => post.mock.calls.find(([url]) => url.endsWith(suffix));
const postOptions = () => ({ galleryId: 'g', subject: '제목', content: '본문', jar: new CookieJar() });

describe('삭제 응답 해석', () => {
  const targets = [
    ['deleteComment', '/del/comment', () => deleteMobileComment({ galleryId: 'g', postId: 1, commentId: 2, password: 'pw' })],
    ['deletePost', '/del/board', () => deleteMobilePost({ galleryId: 'g', postId: 1, password: 'pw' })],
  ];

  describe.each(targets)('%s', (_, endpoint, run) => {
    test.each([
      ['{"result":false,"cause":"비밀번호가 맞지 않습니다."}', false, '비밀번호가 맞지 않습니다.'],
      ['{"result":"0","cause":"권한 없음"}', false, '권한 없음'],
      ['{"result":true}', true, undefined],
      ['{"result":1}', true, undefined],
      ["<script>alert('권한이 없습니다.');</script>", false, '권한이 없습니다.'],
      ["<script>alert('삭제되었습니다.');</script>", true, '삭제되었습니다.'],
    ])('%s', async (body, success, message) => {
      mockClient(page(''), { [endpoint]: body });
      const result = await run();
      expect(result.success).toBe(success);
      expect(result.message).toBe(message);
    });
  });
});

describe('Turnstile 보안 확인', () => {
  const cause = '보안 확인 진행 중입니다. 1~2초 뒤 다시 등록해 주세요.';

  test('사전검사에서 거절되면 글을 제출하지 않고 보안 확인 정보를 돌려준다', async () => {
    const post = mockClient(page(turnstile('write')), { '/ajax/w_filter': { result: false, cause } });
    const result = await createMobilePost(postOptions());
    expect(result).toMatchObject({
      success: false,
      message: cause,
      challenge: { type: 'turnstile', siteKey: 'site-key', action: 'write', pageUrl: 'https://m.dcinside.com/write/g' },
    });
    expect(callTo(post, WRITE_UPLOAD_URL)).toBeUndefined();
  });

  test('위젯이 없는 페이지의 거절에는 challenge를 붙이지 않는다', async () => {
    mockClient(page(''), { '/ajax/w_filter': { result: false, cause: '금지 단어' } });
    const result = await createMobilePost(postOptions());
    expect(result).toMatchObject({ success: false, message: '금지 단어' });
    expect(result.challenge).toBeUndefined();
  });

  test('turnstileToken을 사전검사와 최종 폼에 함께 싣는다', async () => {
    const post = mockClient(page(turnstile('write')), {
      '/ajax/w_filter': { result: true },
      '/write_new.php': "<script>location.href='/board/g/123';</script>",
    });
    const result = await createMobilePost({ ...postOptions(), turnstileToken: 'user-token' });
    expect(result).toMatchObject({ success: true, postId: '123' });
    expect(callTo(post, '/ajax/w_filter')[1]).toContain('cf-turnstile-response=user-token');
    const form = callTo(post, WRITE_UPLOAD_URL)[1].getBuffer().toString();
    expect(form).toMatch(/name="cf-turnstile-response"\r\n\r\nuser-token/);
  });

  test('댓글도 토큰을 전달하고 거절 시 보안 확인 정보를 돌려준다', async () => {
    const post = mockClient(page(turnstile('comment')), { '/ajax/comment-write': { result: false, cause } });
    const result = await createMobileComment({ galleryId: 'g', postId: 1, content: '댓글', jar: new CookieJar(), turnstileToken: 'user-token' });
    expect(result).toMatchObject({ success: false, message: cause, challenge: { action: 'comment' } });
    expect(callTo(post, '/ajax/comment-write')[1]).toContain('cf-turnstile-response=user-token');
  });
});
