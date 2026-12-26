const { AppTui, clean, displayComment, parseArgs } = require('../src/cli/appTui');

test('TUI는 원격 문장의 터미널 제어 문자와 방향 제어 문자를 제거한다', () => {
  expect(clean('안녕\x1b[31m\u202e위험')).toBe('안녕[31m위험');
  expect(parseArgs(['--gallery', 'programming', '--page', '2'])).toMatchObject({ galleryId: 'programming', page: 2 });
});

test('TUI 댓글은 이스케이프된 HTML을 화면용 텍스트로 표시한다', () => {
  expect(displayComment('&lt;div&gt;첫 줄&lt;br&gt;둘째 줄&lt;/div&gt;')).toBe('첫 줄\n둘째 줄');
  const tui = new AppTui({}, { galleryId: 'programming', page: 1, output: { columns: 80 } });
  tui.post = { title: '제목', author: '닉', date: '', viewCount: '0', recommendCount: '0', dislikeCount: '0', content: '', comments: { totalCount: 1, items: [{ id: '1', author: { nickname: '닉' }, regDate: '', memo: '&lt;b&gt;댓글&lt;/b&gt;' }] } };
  const lines = tui.getPostLines(78).lines.join('\n');
  expect(lines).toContain('  댓글');
  expect(lines).not.toContain('&lt;');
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

  expect(app.getComments).toHaveBeenCalledWith({ galleryId: 'programming', postId: '42', allPages: true });
  expect(tui.getPostLines(78).lines.join('\n')).toContain('첫 댓글');
  expect(post).not.toHaveProperty('comments');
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
