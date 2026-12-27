jest.mock('../src/app/wire', () => {
  const actual = jest.requireActual('../src/app/wire');
  return { ...actual, delay: jest.fn(() => Promise.resolve()) };
});

const { createHash } = require('node:crypto');
const { AppApiClient } = require('../src/app/client');
const { readPacket, delay } = require('../src/app/wire');

const packet = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { 'Content-Type': 'application/json' },
});
const credentials = () => ({ clientToken: 'client-test', appId: 'app-test', appIdIssuedAt: Date.now() - 10_000 });
const targetOf = url => new URL(Buffer.from(new URL(url).searchParams.get('hash'), 'base64').toString('utf8'));

test('앱 API의 Cloudflare 차단과 보안 확인 HTML을 구분한다', async () => {
  const block = new Response('<title>Attention Required! | Cloudflare</title>Sorry, you have been blocked', { status: 403 });
  await expect(readPacket(block)).rejects.toMatchObject({ status: 403, cause: 'cloudflare_block' });
  const challenge = new Response('<title>Just a moment...</title>', { status: 403, headers: { 'cf-mitigated': 'challenge' } });
  await expect(readPacket(challenge)).rejects.toMatchObject({ status: 403, cause: 'cloudflare_challenge' });
});

function commentResponse(page, totalPages = 3) {
  return packet({
    result: true,
    total_comment: totalPages,
    total_page: totalPages,
    comment_list: [{ comment_no: page, comment_memo: `댓글 ${page}` }],
  });
}

test('댓글은 지정한 페이지부터 한 페이지씩 조회하고 마지막 nextPage는 요청하지 않는다', async () => {
  const pages = [];
  const fetch = jest.fn(async url => {
    const target = targetOf(url);
    expect(target.searchParams.get('id')).toBe('programming');
    expect(target.searchParams.get('no')).toBe('42');
    const page = Number(target.searchParams.get('re_page'));
    pages.push(page);
    return commentResponse(page);
  });
  const client = new AppApiClient({ fetch, credentials: credentials() });
  const second = await client.getComments({ galleryId: 'programming', postId: 42, page: 2 });
  expect(pages).toEqual([2]);
  expect(second.hasNextPage).toBe(true);

  const third = await second.nextPage();
  expect(third.items.map(item => item.id)).toEqual(['3']);
  expect(second.items.map(item => item.id)).toEqual(['2']);
  expect(third.hasNextPage).toBe(false);
  expect(await third.nextPage()).toBeNull();
  expect(pages).toEqual([2, 3]);
});

test.each([undefined, 0, 250])('댓글 전체 조회는 지정한 delayMs만 적용한다 (%s)', async delayMs => {
  delay.mockClear();
  const fetch = jest.fn(async url => commentResponse(Number(targetOf(url).searchParams.get('re_page'))));
  const client = new AppApiClient({ fetch, credentials: credentials() });
  const comments = await client.getComments({ galleryId: 'programming', postId: 42, allPages: true, delayMs });
  expect(comments.items.map(item => item.id)).toEqual(['1', '2', '3']);
  expect(await comments.nextPage()).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(delay.mock.calls).toEqual(delayMs ? [[250], [250]] : []);
});

test('댓글 전체 조회가 중단되면 실패한 페이지에서 수동으로 이어갈 수 있다', async () => {
  const fetch = jest.fn()
    .mockResolvedValueOnce(commentResponse(1))
    .mockRejectedValueOnce(new Error('network'))
    .mockResolvedValueOnce(commentResponse(2));
  const client = new AppApiClient({ fetch, credentials: credentials() });
  const partial = await client.getComments({ galleryId: 'programming', postId: 42, allPages: true });
  expect(partial).toMatchObject({ incomplete: true, hasNextPage: true });
  expect(partial.items).toHaveLength(1);
  const next = await partial.nextPage();
  expect(next.items.map(item => item.id)).toEqual(['2']);
  expect(fetch.mock.calls.map(([url]) => targetOf(url).searchParams.get('re_page'))).toEqual(['1', '2', '2']);
});

test('댓글 자동 조회가 100페이지에서 멈춰도 다음 페이지를 수동 조회할 수 있다', async () => {
  const fetch = jest.fn(async url => commentResponse(Number(targetOf(url).searchParams.get('re_page')), 101));
  const client = new AppApiClient({ fetch, credentials: credentials() });
  const partial = await client.getComments({ galleryId: 'programming', postId: 42, allPages: true });
  expect(partial).toMatchObject({ incomplete: true, hasNextPage: true });
  expect(fetch).toHaveBeenCalledTimes(100);
  const last = await partial.nextPage();
  expect(last.items[0].id).toBe('101');
  expect(last.hasNextPage).toBe(false);
});

test('로그인 계정이 바뀌면 기존 댓글 페이지에서 다른 계정으로 요청하지 않는다', async () => {
  const fetch = jest.fn()
    .mockResolvedValueOnce(packet({ result: true, user_id: 'account' }))
    .mockResolvedValueOnce(commentResponse(1));
  const client = new AppApiClient({ fetch, credentials: credentials() });
  await client.login({ userId: 'account', password: 'test' });
  const first = await client.getComments({ galleryId: 'programming', postId: 42 });
  client.clearAccount();
  await expect(first.nextPage()).rejects.toThrow('계정이 변경');
  expect(fetch).toHaveBeenCalledTimes(2);
});

test('앱 ID 발급은 5.3.44 인증 필드와 날짜 해시를 사용하고 캐시한다', async () => {
  const requests = [];
  const fetch = jest.fn(async (url, init) => {
    requests.push({ url: String(url), init });
    if (String(url).includes('app_check_A_rina_new.php')) return packet([{ date: '2026-12-25 00:00:00' }]);
    if (String(url).includes('mobile_app_verification')) return packet({ app_id: 'new-app-id' });
    throw new Error(`unexpected ${url}`);
  });
  const client = new AppApiClient({ fetch, credentials: { clientToken: 'client-test' } });
  expect(await client.ensureAppId()).toBe('new-app-id');
  expect(await client.ensureAppId()).toBe('new-app-id');
  const form = new URLSearchParams(requests[1].init.body);
  expect(form.get('value_token')).toBe(createHash('sha256').update('dcArdchk_2026-12-25 00:00:00').digest('hex'));
  expect(form.get('vCode')).toBe('100228');
  expect(form.get('vName')).toBe('5.3.44');
  expect(form.get('client_token')).toBe('client-test');
  expect(requests).toHaveLength(2);
  expect(client.exportCredentials().appId).toBe('new-app-id');
});

test('앱 ID 발급 오류는 서버 식별자를 메시지에 노출하지 않는다', async () => {
  const fetch = jest.fn(async url => String(url).includes('app_check_A_rina_new.php')
    ? packet({ date: '2026-12-25 01:00:00' })
    : packet({ app_id: 'F:2113 DC Error Description :service id mismatched. command=ice peer id=secret-identifier' }));
  const client = new AppApiClient({ fetch, credentials: { clientToken: 'client-test' } });
  const error = await client.ensureAppId().then(() => null, cause => cause);
  expect(error.message).toContain('service id mismatched');
  expect(error.message).not.toContain('secret-identifier');
});

test('앱 본문 조회는 댓글을 요청하지 않고 getComments를 호출할 때만 가져온다', async () => {
  const targets = [];
  const fetch = jest.fn(async url => {
    const target = targetOf(url);
    targets.push(target);
    if (target.pathname.endsWith('gall_list_new.php')) return packet({ result: 'true', gall_list: [{ no: 12, subject: '제목', name: '닉', ip: '1.2', hit: 3, total_comment: 1 }] });
    if (target.pathname.endsWith('gall_view_new.php')) return packet({ result: 'true', view_info: { subject: '제목', name: '닉', hit: 3, total_comment: 1 }, view_main: { memo: '<div>내용<br>둘째</div>', recommend: 2, nonrecommend: 0 } });
    if (target.pathname.endsWith('comment_new.php')) return packet({ result: 'true', total_comment: 1, total_page: 1, comment_list: [{ comment_no: 7, name: '다른닉', comment_memo: '댓글' }] });
    throw new Error(`unexpected ${target}`);
  });
  const client = new AppApiClient({ fetch, credentials: credentials() });
  const list = await client.getPostList({ galleryId: 'programming', page: 1 });
  const post = await client.getPost({ galleryId: 'programming', postNo: 12 });
  expect(list[0]).toMatchObject({ id: '12', title: '제목', count: 3, replyCount: 1 });
  expect(post).toMatchObject({ postNo: '12', title: '제목', content: '내용\n둘째', commentCount: 1 });
  expect(post).not.toHaveProperty('comments');
  expect(post).not.toHaveProperty('rawHtml');
  expect(targets.map(target => target.pathname)).toEqual(['/api/gall_list_new.php', '/api/gall_view_new.php']);

  const comments = await client.getComments({ galleryId: 'programming', postId: post.postNo });
  expect(comments.totalCount).toBe(1);
  expect(comments.items[0]).toMatchObject({ id: '7', memo: '댓글' });
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(targets.every(target => target.searchParams.get('app_id') === 'app-test')).toBe(true);
  expect(targets.find(target => target.pathname.endsWith('gall_view_new.php')).searchParams.get('client_id')).toBe('client-test');
});

test.each([
  ['<div>&lt;br&gt; 예시<br>둘째 줄</div>', '<br> 예시\n둘째 줄', undefined],
  ['<div>&lt;img src=&quot;fake.png&quot;&gt;<br/>끝</div>', '<img src="fake.png">\n끝', undefined],
  ['<span>&lt;img&gt; 예시</span><img src="real.png">', '<img> 예시\nreal.png', ['real.png']],
  ['&lt;div&gt;&amp;lt;br&amp;gt; 예시&lt;br&gt;끝&lt;/div&gt;', '<br> 예시\n끝', undefined],
])('앱 본문에서 태그 예시와 실제 마크업을 구분한다: %s', async (memo, content, images) => {
  const fetch = async () => packet({ result: true, view_info: {}, view_main: { memo } });
  const client = new AppApiClient({ fetch, credentials: credentials() });
  const post = await client.getPost({
    galleryId: 'programming', postNo: 12, extractImages: true, includeImageSource: true,
  });
  expect(post.content).toBe(content);
  expect(post.images).toEqual(images);
});

test.each([
  '  <div>내용<br><img src="a.png"></div>\n',
  '  &lt;div&gt;내용&lt;br&gt;&lt;img src=&quot;a.png&quot;&gt;&lt;/div&gt;\n',
])('includeRawHtml은 추가 요청 없이 서버 원문을 보존한다: %s', async memo => {
  const fetch = jest.fn(async () => packet({ result: true, view_info: {}, view_main: { memo } }));
  const client = new AppApiClient({ fetch, credentials: credentials() });
  const post = await client.getPost({
    galleryId: 'programming', postNo: 12, includeRawHtml: true, extractImages: true, includeImageSource: true,
  });
  expect(post).toMatchObject({ rawHtml: memo, content: '내용\na.png', images: ['a.png'] });
  expect(fetch).toHaveBeenCalledTimes(1);
});

test('앱 본문의 HTML 엔티티를 텍스트와 이미지로 변환한다', async () => {
  const fetch = jest.fn(async url => {
    const target = targetOf(url);
    if (target.pathname.endsWith('gall_view_new.php')) return packet({
      result: 'true', view_info: { subject: '제목', name: '닉' },
      view_main: { memo: '&lt;div&gt;내용&lt;br&gt;다음&lt;img src=&quot;https://example.com/a.png&quot;&gt;&lt;/div&gt;' },
    });
    throw new Error('unexpected');
  });
  const client = new AppApiClient({ fetch, credentials: credentials() });
  const post = await client.getPost({ galleryId: 'programming', postNo: 12, extractImages: true });
  expect(post.content).toBe('내용\n다음');
  expect(post.images).toEqual(['https://example.com/a.png']);
  expect(fetch).toHaveBeenCalledTimes(1);
});

test('앱 계정 로그인은 비밀번호를 저장하지 않고 계정 작성 필드를 사용한다', async () => {
  const fetch = jest.fn()
    .mockResolvedValueOnce(packet({ result: true, user_id: 'account-id', user_no: '17' }))
    .mockResolvedValueOnce(packet({ result: true, cause: '42' }))
    .mockResolvedValueOnce(packet({ result: true, cause: '88' }))
    .mockResolvedValueOnce(packet({ result: true }))
    .mockResolvedValueOnce(packet({ result: true }));
  const client = new AppApiClient({ fetch, credentials: credentials() });

  expect(await client.login({ userId: 'account-id', password: 'secret password ' })).toMatchObject({
    success: true, userId: 'account-id', userNo: '17', responseStatus: 200,
  });
  const loginForm = new URLSearchParams(fetch.mock.calls[0][1].body);
  expect(fetch.mock.calls[0][0]).toBe('https://msign.dcinside.com/api/login');
  expect(loginForm.get('user_pw')).toBe('secret password ');
  expect(loginForm.get('mode')).toBe('login_normal');
  expect(loginForm.get('client_token')).toBe('client-test');
  expect(JSON.stringify(client.exportCredentials())).not.toContain('secret password');
  expect(client.getAccount()).toEqual({ userId: 'account-id', userNo: '17' });

  expect((await client.createPost({ galleryId: 'programming', subject: '제목', content: '본문' })).success).toBe(true);
  const postForm = fetch.mock.calls[1][1].body;
  expect(postForm.get('user_id')).toBe('account-id');
  expect(postForm.has('name')).toBe(false);
  expect(postForm.has('password')).toBe(false);

  expect((await client.createComment({ galleryId: 'programming', postId: 42, content: '댓글' })).success).toBe(true);
  const commentForm = new URLSearchParams(fetch.mock.calls[2][1].body);
  expect(commentForm.get('user_id')).toBe('account-id');
  expect(commentForm.has('comment_nick')).toBe(false);
  expect(commentForm.has('comment_pw')).toBe(false);

  await client.deletePost({ galleryId: 'programming', postId: 42 });
  await client.deleteComment({ galleryId: 'programming', postId: 42, commentId: 88 });
  for (const call of fetch.mock.calls.slice(3)) {
    const form = new URLSearchParams(call[1].body);
    expect(form.get('user_id')).toBe('account-id');
    expect(form.has('write_pw')).toBe(false);
    expect(form.has('comment_pw')).toBe(false);
  }
  client.clearAccount();
  expect(client.getAccount()).toBeNull();
});

test('앱 로그인 OTP·보안문자 요구는 성공으로 취급하지 않고 OTP를 별도 전송한다', async () => {
  const fetch = jest.fn()
    .mockResolvedValueOnce(packet({ result: false, is_otp: 'Y', cause: 'OTP 입력 필요' }))
    .mockResolvedValueOnce(packet({ result: false, is_bot: 1, cause: '보안문자 입력 필요' }))
    .mockResolvedValueOnce(packet({ result: true, user_id: 'account-id' }));
  const client = new AppApiClient({ fetch, credentials: credentials() });
  expect(await client.login({ userId: 'account-id', password: 'secret' })).toMatchObject({ success: false, otpRequired: true });
  expect(client.getAccount()).toBeNull();
  expect(await client.login({ userId: 'account-id', password: 'secret', otpCode: '123456' })).toMatchObject({ success: false, captchaRequired: true });
  expect(new URLSearchParams(fetch.mock.calls[1][1].body).get('otp_num')).toBe('123456');
  expect(new URLSearchParams(fetch.mock.calls[1][1].body).get('auth_mode')).toBe('otp');
  expect(await client.login({ userId: 'account-id', password: 'secret', captcha: { key: 'key', code: 'answer' } })).toMatchObject({ success: true });
  const form = new URLSearchParams(fetch.mock.calls[2][1].body);
  expect(form.get('rand_code')).toBe('key');
  expect(form.get('captcha_code')).toBe('answer');
});

test('앱 계정 로그인 뒤 목록·본문·댓글 조회에 계정 식별자를 붙인다', async () => {
  const targets = [];
  const fetch = jest.fn(async url => {
    if (String(url).endsWith('/api/login')) return packet({ result: true, user_id: 'account-id' });
    const target = targetOf(url);
    targets.push(target);
    if (target.pathname.endsWith('gall_list_new.php')) return packet({ result: true, gall_list: [] });
    if (target.pathname.endsWith('gall_view_new.php')) return packet({ result: true, view_info: { subject: '제목' }, view_main: { memo: '<div>본문</div>' } });
    if (target.pathname.endsWith('comment_new.php')) return packet({ result: true, total_comment: 0, total_page: 1, comment_list: [] });
    throw new Error('unexpected request');
  });
  const client = new AppApiClient({ fetch, credentials: credentials() });
  await client.login({ userId: 'account-id', password: 'secret' });
  await client.getPostList({ galleryId: 'programming', page: 1 });
  await client.getPost({ galleryId: 'programming', postNo: 42 });
  await client.getComments({ galleryId: 'programming', postId: 42 });
  expect(targets[0].searchParams.get('confirm_id')).toBe('account-id');
  expect(targets[1].searchParams.get('confirm_id')).toBe('account-id');
  expect(targets[2].searchParams.get('user_id')).toBe('account-id');
});

test('글 작성은 목록 조회 없이 한 번만 전송하고 응답의 글 번호를 반환한다', async () => {
  const fetch = jest.fn().mockResolvedValueOnce(packet({ result: true, cause: '42' }));
  const client = new AppApiClient({ fetch, credentials: credentials() }).useAnonymous('닉', '비밀번호');

  const result = await client.createPost({ galleryId: 'programming', subject: '시험', content: '본문' });

  expect(fetch).toHaveBeenCalledTimes(1);
  const [url, request] = fetch.mock.calls[0];
  expect(url).toContain('_app_write_api.php');
  expect(request.method).toBe('POST');
  expect(request.body.get('mode')).toBe('write');
  expect(request.body.get('subject')).toBe('%EC%8B%9C%ED%97%98');
  expect(result).toStrictEqual({
    success: true,
    responseStatus: 200,
    postId: '42',
    redirectUrl: 'https://m.dcinside.com/board/programming/42',
  });
});

test('글 번호가 없는 성공 응답은 목록 조회 없이 그대로 성공으로 반환한다', async () => {
  const fetch = jest.fn().mockResolvedValueOnce(packet({ result: true }));
  const client = new AppApiClient({ fetch, credentials: credentials() }).useAnonymous('닉', '비밀번호');

  const result = await client.createPost({ galleryId: 'programming', subject: '시험', content: '본문' });

  expect(result.success).toBe(true);
  expect(result.postId).toBeUndefined();
  expect(result.redirectUrl).toBeUndefined();
  expect(fetch).toHaveBeenCalledTimes(1);
});

test('글쓰기 응답이 유실돼도 목록 조회나 재전송을 하지 않는다', async () => {
  const fetch = jest.fn().mockRejectedValueOnce(new Error('connection closed'));
  const client = new AppApiClient({ fetch, credentials: credentials() }).useAnonymous('닉', '비밀번호');

  const result = await client.createPost({ galleryId: 'programming', subject: '시험', content: '본문' });

  expect(result).toMatchObject({ success: false, responseStatus: 0 });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0][0]).toContain('_app_write_api.php');
});

test.each(['잠시후 다시 이용해주세요.', 'certification', '작성 제한'])(
  '글 작성 거절 시 서버 메시지를 반환하고 재전송하지 않는다 (%s)',
  async cause => {
    const fetch = jest.fn().mockResolvedValueOnce(packet({ result: false, cause }));
    const client = new AppApiClient({ fetch, credentials: credentials() }).useAnonymous('닉', '비밀번호');

    const result = await client.createPost({ galleryId: 'programming', subject: '시험', content: '본문' });

    expect(result).toMatchObject({ success: false, message: cause, responseStatus: 200 });
    expect(fetch).toHaveBeenCalledTimes(1);
  }
);

test.each([true, false])('validateOnly는 입력 검증만 한 번 수행한다 (성공 여부 %s)', async success => {
  const cause = success ? '42' : '잠시후 다시 이용해주세요.';
  const fetch = jest.fn().mockResolvedValueOnce(packet({ result: success, cause }));
  const client = new AppApiClient({ fetch, credentials: credentials() }).useAnonymous('닉', '비밀번호');

  const result = await client.createPost({
    galleryId: 'programming', subject: '시험', content: '본문', validateOnly: true,
  });

  expect(fetch).toHaveBeenCalledTimes(1);
  const body = fetch.mock.calls[0][1].body;
  expect(body.get('mode')).toBe('validate');
  expect(body.has('write_movie')).toBe(false);
  expect(result.success).toBe(success);
  expect(result.postId).toBeUndefined();
  expect(result.message).toBe(success ? undefined : cause);
});

test('글 삭제는 앱 삭제 경로와 기존 결과 형식을 사용한다', async () => {
  const fetch = jest.fn(async (url, init) => {
    expect(String(url)).toBe('https://app.dcinside.com/api/gall_del.php');
    const form = new URLSearchParams(init.body);
    expect(form.get('mode')).toBe('board_del2');
    expect(form.get('write_pw')).toBe('비밀번호');
    expect(form.get('app_id')).toBe('app-test');
    return packet({ result: true });
  });
  const client = new AppApiClient({ fetch, credentials: credentials() }).useAnonymous('닉', '비밀번호');
  expect(await client.deletePost({ galleryId: 'programming', postId: 12 })).toMatchObject({ success: true, responseStatus: 200 });
});

test.each([
  ['deletePost', 'gall_del.php'],
  ['deleteComment', 'comment_del.php'],
])('%s는 인증이 거절돼도 인증 갱신이나 재전송 없이 첫 응답을 반환한다', async (method, endpoint) => {
  const fetch = jest.fn().mockResolvedValueOnce(packet({ result: false, cause: 'certification' }));
  const client = new AppApiClient({ fetch, credentials: credentials() }).useAnonymous('닉', '비밀번호');

  const result = await client[method]({ galleryId: 'programming', postId: 12, commentId: 88 });

  expect(fetch).toHaveBeenCalledTimes(1);
  const [url, request] = fetch.mock.calls[0];
  expect(url).toBe('https://app.dcinside.com/api/' + endpoint);
  expect(request.method).toBe('POST');
  expect(result).toEqual({ success: false, responseStatus: 200, message: 'certification' });
  expect(client.exportCredentials().appId).toBe('app-test');
});

test('댓글 작성은 목록 조회 없이 한 번만 전송하고 반환된 번호로 삭제할 수 있다', async () => {
  const fetch = jest.fn()
    .mockResolvedValueOnce(packet({ result: 'true', cause: '88' }))
    .mockResolvedValueOnce(packet({ result: true }));
  const client = new AppApiClient({ fetch, credentials: credentials() }).useAnonymous('닉', '비밀번호');

  const create = await client.createComment({ galleryId: 'programming', postId: 12, content: '댓글' });

  expect(fetch).toHaveBeenCalledTimes(1);
  const [url, request] = fetch.mock.calls[0];
  expect(url).toBe('https://app.dcinside.com/api/comment_ok.php');
  expect(request.method).toBe('POST');
  expect(request.body.get('comment_pw')).toBe('비밀번호');
  expect(request.body.get('app_id')).toBe('app-test');
  expect(create).toMatchObject({ success: true, commentId: '88', responseStatus: 200 });

  const remove = await client.deleteComment({ galleryId: 'programming', postId: 12, commentId: create.commentId });
  expect(remove).toMatchObject({ success: true, responseStatus: 200 });
  expect(fetch.mock.calls[1][1].body.get('mode')).toBe('comment_del');
});

test('댓글 작성 성공 응답에 번호가 없으면 목록에서 번호를 추측하지 않는다', async () => {
  const fetch = jest.fn().mockResolvedValueOnce(packet({ result: true }));
  const client = new AppApiClient({ fetch, credentials: credentials() }).useAnonymous('닉', '비밀번호');

  const result = await client.createComment({ galleryId: 'programming', postId: 12, content: '댓글' });

  expect(result).toMatchObject({ success: true, responseStatus: 200 });
  expect(result.commentId).toBeUndefined();
  expect(fetch).toHaveBeenCalledTimes(1);
});

test('댓글 응답이 유실되면 재전송하지 않고 응답이 없었음을 반환한다', async () => {
  const fetch = jest.fn().mockRejectedValueOnce(new Error('connection closed'));
  const client = new AppApiClient({ fetch, credentials: credentials() }).useAnonymous('닉', '비밀번호');

  const result = await client.createComment({ galleryId: 'programming', postId: 12, content: '댓글' });

  expect(result).toMatchObject({ success: false, responseStatus: 0 });
  expect(result.message).toContain('응답');
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0][0]).toContain('/api/comment_ok.php');
});

test.each(['잠시후 다시 이용해주세요.', 'certification', '작성 제한'])(
  '댓글 작성 거절 시 서버 메시지를 반환하고 재전송하지 않는다 (%s)',
  async cause => {
    const fetch = jest.fn().mockResolvedValueOnce(packet({ result: false, cause }));
    const client = new AppApiClient({ fetch, credentials: credentials() }).useAnonymous('닉', '비밀번호');

    const result = await client.createComment({ galleryId: 'programming', postId: 12, content: '댓글' });

    expect(result).toMatchObject({ success: false, responseStatus: 200, message: cause });
    expect(fetch).toHaveBeenCalledTimes(1);
  }
);

test('등록 요청에서 HTTP 오류가 오면 상태 코드와 서버 메시지를 보존한다', async () => {
  const fetch = jest.fn().mockResolvedValueOnce(packet({ msg: '요청 제한' }, 429));
  const client = new AppApiClient({ fetch, credentials: credentials() }).useAnonymous('닉', '비밀번호');

  const result = await client.createComment({ galleryId: 'programming', postId: 12, content: '댓글' });

  expect(result).toStrictEqual({ success: false, responseStatus: 429, message: '요청 제한' });
  expect(fetch).toHaveBeenCalledTimes(1);
});
