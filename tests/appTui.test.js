const { PassThrough } = require('node:stream');
const { AppTui, clean, displayComment, parseArgs } = require('../src/cli/appTui');

/** 실제 키 입력 파서를 거치도록 가짜 터미널에서 TUI를 시작한다. */
async function startTui(app) {
  const input = Object.assign(new PassThrough(), { isTTY: true, isRaw: false, setRawMode: jest.fn() });
  const output = Object.assign(new PassThrough(), { isTTY: true, columns: 80, rows: 24 });
  const write = jest.spyOn(output, 'write').mockReturnValue(true);
  const tui = new AppTui({
    getAccount: () => ({ userId: 'member' }),
    getPostList: jest.fn().mockResolvedValue([]),
    ...app,
  }, { galleryId: 'programming', page: 1, input, output });
  tui.rememberCredentials = jest.fn();
  const finished = tui.start();
  const settle = () => new Promise(resolve => setTimeout(resolve, 20));
  await settle();
  return { tui, write, finished, settle, type: async text => { input.write(text); await settle(); } };
}

test('TUI는 원격 문장의 터미널 제어 문자와 방향 제어 문자를 제거한다', () => {
  expect(clean('안녕\x1b[31m\u202e위험')).toBe('안녕[31m위험');
  expect(parseArgs(['--gallery', 'programming', '--page', '2'])).toMatchObject({ galleryId: 'programming', page: 2 });
});

test('목록 요청이 실패하면 빈 갤러리로 표시하지 않는다', () => {
  const output = { columns: 80, rows: 24, write: jest.fn() };
  const tui = new AppTui({}, { galleryId: 'programming', page: 1, output });
  tui.message = '목록 오류: Cloudflare에서 앱 API 요청을 차단했습니다. (HTTP 403)';
  tui.render();
  const screen = output.write.mock.lastCall[0];
  expect(screen).toContain('목록을 표시할 수 없습니다.');
  expect(screen).not.toContain('게시글이 없습니다.');
  expect(screen).toContain('Cloudflare');
});

test('Cloudflare 차단 뒤 즉시 목록을 다시 읽지 않는다', async () => {
  const error = Object.assign(new Error('차단'), { cause: 'cloudflare_block' });
  const app = { getPostList: jest.fn().mockRejectedValue(error) };
  const tui = new AppTui(app, { galleryId: 'programming', page: 1, nickname: '닉', password: '비밀번호' });
  tui.render = jest.fn();
  tui.rememberCredentials = jest.fn();
  await tui.loadList();
  await tui.loadList();
  expect(app.getPostList).toHaveBeenCalledTimes(1);
  expect(tui.message).toContain('재요청');
});

test('목록 조회에 실패한 뒤에도 익명 정보가 있으면 글쓰기 입력을 받는다', async () => {
  const app = { getPostList: jest.fn().mockRejectedValue(new Error('일시 오류')) };
  const tui = new AppTui(app, { galleryId: 'programming', page: 1, nickname: '닉', password: '비밀번호' });
  tui.render = jest.fn();
  tui.rememberCredentials = jest.fn();

  await tui.loadList();
  tui.onKey('w', {});
  expect(tui.prompt.label).toBe('제목');
});

test('목록이 실패해도 직접 연 글에서 로그인 후 댓글 작성과 삭제 확인을 진행할 수 있다', async () => {
  const app = {
    getPostList: jest.fn().mockRejectedValue(new Error('일시 오류')),
    getPost: jest.fn().mockResolvedValue({ postNo: '42', content: '본문' }),
    getComments: jest.fn().mockResolvedValue({ totalCount: 0, items: [], hasNextPage: false }),
    getAccount: jest.fn().mockReturnValue(null),
    deletePost: jest.fn(),
  };
  const tui = new AppTui(app, { galleryId: 'programming', page: 1 });
  tui.render = jest.fn();
  tui.rememberCredentials = jest.fn();

  await tui.loadList();
  await tui.loadPost(42);
  tui.onKey('a', {});
  expect(tui.prompt).toBeNull();
  expect(tui.message).toContain('로그인');

  app.getAccount.mockReturnValue({ userId: 'member' });
  tui.onKey('a', {});
  expect(tui.prompt.label).toBe('댓글 한 줄');
  tui.onKey('', { name: 'escape' });
  tui.onKey('d', {});
  expect(tui.prompt.label).toContain('글 삭제 확인');
  expect(app.deletePost).not.toHaveBeenCalled();
});

test('TUI 댓글은 이스케이프된 HTML을 화면용 텍스트로 표시한다', () => {
  expect(displayComment('&lt;div&gt;첫 줄&lt;br&gt;둘째 줄&lt;/div&gt;')).toBe('첫 줄\n둘째 줄');
  const tui = new AppTui({}, { galleryId: 'programming', page: 1, output: { columns: 80 } });
  tui.post = { title: '제목', author: '닉', date: '', viewCount: '0', recommendCount: '0', dislikeCount: '0', content: '', comments: { totalCount: 1, items: [{ id: '1', author: { nickname: '닉' }, regDate: '', memo: '&lt;b&gt;댓글&lt;/b&gt;' }] } };
  const lines = tui.getPostLines(78).lines.join('\n');
  expect(lines).toContain('  댓글');
  expect(lines).not.toContain('&lt;');
});

test('TUI 로그인 비밀번호는 화면에 표시하지 않고 OTP를 별도로 요청한다', async () => {
  const output = { columns: 80, rows: 24, write: jest.fn() };
  const app = { login: jest.fn().mockResolvedValue({ success: false, otpRequired: true }) };
  const tui = new AppTui(app, { galleryId: 'programming', page: 1, output });
  tui.rememberCredentials = jest.fn();
  tui.beginPrompt('계정 비밀번호', () => {}, true);
  tui.handlePrompt('secret', {});
  expect(output.write.mock.lastCall[0]).not.toContain('secret');
  expect(output.write.mock.lastCall[0]).toContain('••••••');

  await tui.loginAccount('my-id', 'secret');
  expect(app.login).toHaveBeenCalledWith({ userId: 'my-id', password: 'secret' });
  expect(tui.prompt).toMatchObject({ label: 'OTP 코드', mask: true });
});

test('TUI는 검증 후 글을 한 번만 보내고 응답이 없으면 목록 확인을 안내한다', async () => {
  const createPost = jest.fn()
    .mockResolvedValueOnce({ success: true, responseStatus: 200 })
    .mockResolvedValueOnce({ success: false, responseStatus: 0 });
  const tui = new AppTui({ createPost }, { galleryId: 'programming', page: 1 });
  tui.render = jest.fn();
  tui.rememberCredentials = jest.fn();

  await tui.createPost('제목', '본문');

  expect(createPost).toHaveBeenCalledTimes(2);
  expect(createPost.mock.calls[0][0].validateOnly).toBe(true);
  expect(createPost.mock.calls[1][0].validateOnly).toBeUndefined();
  expect(tui.message).toContain('글 목록을 확인');
});

test('글쓰기 검증 중에 종료하면 글을 게시하지 않는다', async () => {
  let finishCheck;
  const createPost = jest.fn(() => new Promise(resolve => { finishCheck = resolve; }));
  const { tui, type, finished, settle } = await startTui({ createPost });

  await type('w');
  await type('제목\r');
  await type('본문\r');
  expect(createPost).toHaveBeenCalledTimes(1);
  await type('q');
  await finished;
  finishCheck({ success: true, responseStatus: 200 });
  await settle();

  expect(tui.closed).toBe(true);
  expect(createPost).toHaveBeenCalledTimes(1);
  expect(createPost.mock.calls[0][0].validateOnly).toBe(true);
});

test('여러 줄을 붙여넣어도 직접 Enter를 누르기 전에는 댓글을 보내지 않는다', async () => {
  const createComment = jest.fn().mockResolvedValue({ success: false, responseStatus: 200, message: '거절' });
  const { tui, type, finished, write } = await startTui({ createComment });
  expect(write.mock.calls.flat().join('')).toContain('\x1b[?2004h');
  Object.assign(tui, { view: 'post', postNo: '42', post: { title: '제목', content: '본문' } });

  await type('a');
  await type('\x1b[200~first line\r\nsecond quick 😀\nthird\r\x1b[201~');
  expect(createComment).not.toHaveBeenCalled();
  expect(tui.closed).toBe(false);
  expect(tui.prompt.value).toBe('first line second quick 😀 third ');

  await type('!\r');
  expect(createComment).toHaveBeenCalledTimes(1);
  expect(createComment.mock.calls[0][0].content).toBe('first line second quick 😀 third !');

  await type('q');
  await finished;
  expect(write.mock.lastCall[0]).toContain('\x1b[?2004l');
});

test('입력창 밖에 붙여넣은 글자는 단축키로 실행하지 않고, 비밀번호의 줄바꿈은 뺀다', async () => {
  const { tui, type, finished } = await startTui({});
  await type('\x1b[200~w?q\r\x1b[201~');
  expect(tui).toMatchObject({ closed: false, help: false, prompt: null });

  tui.beginPrompt('계정 비밀번호', () => {}, true);
  await type('\x1b[200~secret\r\n\x1b[201~');
  expect(tui.prompt.value).toBe('secret');

  await type('\x03');
  await finished;
});

test('500자를 넘긴 댓글은 원문과 끝부분을 보여주고 길이를 줄이기 전에는 보내지 않는다', async () => {
  const createComment = jest.fn().mockResolvedValue({ success: false, responseStatus: 200, message: '거절' });
  const { tui, type, finished, write } = await startTui({ createComment });
  try {
    Object.assign(tui, { view: 'post', postNo: '42', post: { title: '제목' } });
    const text = '가'.repeat(498) + '끝😀';
    await type('a\x1b[200~' + text + '추가\x1b[201~');
    expect(tui.prompt.value).toBe(text + '추가');
    expect(write.mock.lastCall[0]).toContain('500자 초과');
    expect(write.mock.lastCall[0]).toContain('끝😀추가');
    await type('\r\r');
    expect(createComment).not.toHaveBeenCalled();
    expect(tui.prompt.value).toBe(text + '추가');
    await type('\x7f\x7f');
    expect(write.mock.lastCall[0]).not.toContain('500자 초과');
    await type('\r');
    expect(createComment).toHaveBeenCalledTimes(1);
    expect(createComment.mock.calls[0][0].content).toBe(text);
  } finally {
    tui.close();
    await finished;
  }
});

test('Backspace로 이모지와 조합 문자를 하나씩 지운 뒤 본문을 정상 제출한다', async () => {
  const createPost = jest.fn().mockResolvedValue({ success: false, responseStatus: 200, message: '거절' });
  const { tui, type, finished } = await startTui({ createPost });
  try {
    await type('w제목\r본문😀👩🏽‍💻e\u0301');
    await type('\x7f\x7f');
    expect(tui.prompt.value).toBe('본문😀');
    await type('\x7f\r');
    expect(createPost).toHaveBeenCalledTimes(1);
    expect(createPost.mock.calls[0][0]).toMatchObject({ content: '본문', validateOnly: true });
  } finally {
    tui.close();
    await finished;
  }
});

test('마스킹 입력이 길어도 비밀번호를 노출하거나 잘라 보내지 않는다', () => {
  const output = { columns: 40, rows: 12, write: jest.fn() };
  const tui = new AppTui({}, { galleryId: 'programming', page: 1, output });
  const submit = jest.fn();
  tui.beginPrompt('계정 비밀번호', submit, true);
  tui.handlePrompt('secret'.repeat(90), {});
  tui.handlePrompt('\r', { name: 'return' });
  expect(output.write.mock.lastCall[0]).toContain('500자 초과');
  expect(output.write.mock.calls.flat().join('')).not.toContain('secret');
  expect(submit).not.toHaveBeenCalled();
  tui.handlePrompt('', { name: 'escape' });
  expect(tui.prompt).toBeNull();
  expect(output.write.mock.lastCall[0]).not.toContain('500자 초과');
});

test('TUI는 댓글 응답이 없으면 자동으로 재전송하지 않고 목록 확인을 안내한다', async () => {
  const createComment = jest.fn().mockResolvedValue({ success: false, responseStatus: 0 });
  const tui = new AppTui({ createComment }, { galleryId: 'programming', page: 1 });
  tui.postNo = '42';
  tui.render = jest.fn();
  tui.rememberCredentials = jest.fn();

  await tui.createComment('댓글');

  expect(createComment).toHaveBeenCalledTimes(1);
  expect(tui.message).toContain('댓글 목록을 확인');
});

test('TUI는 본문을 열고 댓글을 별도로 조회해 함께 표시한다', async () => {
  const post = { postNo: '42', title: '제목', content: '내용' };
  const comments = { totalCount: 1, items: [{ id: '7', memo: '첫 댓글' }] };
  const app = {
    getPost: jest.fn().mockResolvedValue(post),
    getComments: jest.fn().mockResolvedValue(comments),
  };
  const tui = new AppTui(app, { galleryId: 'programming', page: 1 });
  tui.render = jest.fn();
  tui.rememberCredentials = jest.fn();

  await tui.loadPost(42);

  expect(app.getComments).toHaveBeenCalledWith({ galleryId: 'programming', postId: '42', page: 1 });
  expect(tui.getPostLines(78).lines.join('\n')).toContain('첫 댓글');
  expect(post).not.toHaveProperty('comments');
});

test('C 입력은 마지막 댓글 페이지에서 이어가고, 중복 댓글은 한 번만 표시한다', async () => {
  const last = { totalCount: 4, items: [{ id: '3' }], hasNextPage: false, nextPage: jest.fn() };
  const middle = {
    totalCount: 3,
    items: [{ id: '1' }, { id: '2' }],
    hasNextPage: true,
    nextPage: jest.fn().mockResolvedValue(last),
  };
  const first = { totalCount: 1, items: [{ id: '1' }], hasNextPage: true, nextPage: jest.fn().mockResolvedValue(middle) };
  const app = {
    getPost: jest.fn().mockResolvedValue({ postNo: '42', title: '제목', content: '본문', commentCount: 3 }),
    getComments: jest.fn().mockResolvedValue(first),
  };
  const tui = new AppTui(app, { galleryId: 'programming', page: 1 });
  tui.render = jest.fn();
  tui.rememberCredentials = jest.fn();
  await tui.loadPost(42);
  expect(first.nextPage).not.toHaveBeenCalled();
  expect(tui.getPostLines(78).lines.join('\n')).toContain('C 다음 페이지');
  tui.onKey('C', {});
  await new Promise(resolve => setImmediate(resolve));
  expect(first.nextPage).toHaveBeenCalledTimes(1);
  expect(tui.post.comments.items.map(item => item.id)).toEqual(['1', '2']);
  await tui.loadMoreComments();
  expect(middle.nextPage).toHaveBeenCalledTimes(1);
  expect(tui.post.comments.items.map(item => item.id)).toEqual(['1', '2', '3']);
  expect(tui.getPostLines(78).lines.join('\n')).not.toContain('C 다음 페이지');
  await tui.loadMoreComments();
  expect(last.nextPage).not.toHaveBeenCalled();
  expect(app.getComments).toHaveBeenCalledTimes(1);
});

test('다음 댓글 페이지 조회가 실패하면 읽은 댓글과 다시 요청할 위치가 유지된다', async () => {
  const nextPage = jest.fn()
    .mockRejectedValueOnce(new Error('일시 오류'))
    .mockResolvedValueOnce({ totalCount: 2, items: [{ id: '2' }], hasNextPage: false });
  const app = {
    getPost: jest.fn().mockResolvedValue({ postNo: '42' }),
    getComments: jest.fn().mockResolvedValue({ totalCount: 2, items: [{ id: '1' }], hasNextPage: true, nextPage }),
  };
  const tui = new AppTui(app, { galleryId: 'programming', page: 1 });
  tui.render = jest.fn();
  tui.rememberCredentials = jest.fn();
  await tui.loadPost(42);
  await tui.loadMoreComments();
  expect(tui.message).toContain('일시 오류');
  expect(tui.post.comments.items).toEqual([{ id: '1' }]);
  await tui.loadMoreComments();
  expect(nextPage).toHaveBeenCalledTimes(2);
  expect(tui.post.comments.items).toEqual([{ id: '1' }, { id: '2' }]);
});

test('TUI에서 댓글 조회가 실패해도 본문과 서버가 준 댓글 수는 남는다', async () => {
  const app = {
    getPost: jest.fn().mockResolvedValue({ postNo: '42', content: '본문', commentCount: 3 }),
    getComments: jest.fn().mockRejectedValue(new Error('unavailable')),
  };
  const tui = new AppTui(app, { galleryId: 'programming', page: 1 });
  tui.render = jest.fn();
  tui.rememberCredentials = jest.fn();

  await tui.loadPost(42);

  expect(tui.post.content).toBe('본문');
  expect(tui.post.comments).toEqual({ totalCount: 3, incomplete: true, items: [] });
});

test('삭제된 글을 열면 TUI는 댓글을 요청하지 않는다', async () => {
  const app = { getPost: jest.fn().mockResolvedValue(null), getComments: jest.fn() };
  const tui = new AppTui(app, { galleryId: 'programming', page: 1 });
  tui.render = jest.fn();
  tui.rememberCredentials = jest.fn();

  await tui.loadPost(42);

  expect(app.getComments).not.toHaveBeenCalled();
  expect(tui.post).toBeNull();
});
