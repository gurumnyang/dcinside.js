const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');
const cheerio = require('cheerio');

const FILTERS = ['all', 'recommend', 'notice'];
const PROMPT_LIMIT = 500;
const graphemes = new Intl.Segmenter('ko', { granularity: 'grapheme' });
const DEFAULT_CREDENTIALS_DIR = path.join(os.homedir(), '.local/share/dcinside-js-validation');
const DEFAULT_CREDENTIALS_FILE = path.join(DEFAULT_CREDENTIALS_DIR, 'device-credentials.json');

function clean(value) {
  return String(value ?? '')
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '')
    .replace(/[\u202a-\u202e\u2066-\u2069]/g, '');
}

function oneLine(value) { return clean(value).replace(/\s+/g, ' ').trim(); }

function displayComment(value) {
  const raw = clean(value);
  const html = !/<\/?[a-z][\s>]/i.test(raw) && /&lt;\/?(?:div|p|span|br|a|img|li|strong|b|i|em|u|ul|ol|blockquote|font)\b/i.test(raw)
    ? cheerio.load(`<main>${raw}</main>`)('main').text()
    : raw;
  return cheerio.load(`<main>${html.replace(/<br\s*\/?\s*>/gi, '\n').replace(/<\/(?:p|div|li)>/gi, '\n')}</main>`)('main').text().trim();
}

function charWidth(char) {
  if (/\p{Mark}/u.test(char)) return 0;
  const code = char.codePointAt(0);
  return code >= 0x1100 && (
    code <= 0x115f || code >= 0x2329 && code <= 0x232a ||
    code >= 0x2e80 && code <= 0xa4cf || code >= 0xac00 && code <= 0xd7a3 ||
    code >= 0xf900 && code <= 0xfaff || code >= 0xfe10 && code <= 0xfe6f ||
    code >= 0xff00 && code <= 0xff60 || code >= 0xffe0 && code <= 0xffe6 ||
    code >= 0x1f000 && code <= 0x1ffff
  ) ? 2 : 1;
}

function widthOf(value) { return [...String(value)].reduce((sum, char) => sum + charWidth(char), 0); }

function exceedsPromptLimit(value) {
  if (value.length <= PROMPT_LIMIT) return false;
  let count = 0;
  for (const _ of graphemes.segment(value)) {
    if (++count > PROMPT_LIMIT) return true;
  }
  return false;
}

/** 커서가 있는 입력 끝부터 화면에 맞춘다. 비밀번호는 글자마다 점 하나만 표시한다. */
function promptTail({ value, mask }, width) {
  const parts = graphemes.segment(value);
  let tail = '';
  let end = value.length;
  while (end > 0) {
    const { segment, index } = parts.containing(end - 1);
    const text = mask ? '•' : segment;
    width -= widthOf(text);
    if (width < 0 || (width === 0 && index > 0)) return `…${tail}`;
    tail = text + tail;
    end = index;
  }
  return tail;
}

function fit(value, width) {
  if (width <= 0) return '';
  const text = oneLine(value);
  if (widthOf(text) <= width) return text;
  let out = '';
  let used = 0;
  for (const char of text) {
    const next = charWidth(char);
    if (used + next > width - 1) break;
    out += char;
    used += next;
  }
  return `${out}…`;
}

function clipLine(value, width) {
  let out = '';
  let used = 0;
  for (const char of clean(value).replace(/\n/g, ' ')) {
    const next = charWidth(char);
    if (used + next > width) break;
    out += char;
    used += next;
  }
  return out;
}

function wrap(value, width) {
  const lines = [];
  const limit = Math.max(1, width);
  for (const paragraph of clean(value).replace(/\r/g, '').split('\n')) {
    if (!paragraph) { lines.push(''); continue; }
    let line = '';
    let used = 0;
    for (const char of paragraph) {
      const next = charWidth(char);
      if (used + next > limit && line) {
        lines.push(line);
        line = '';
        used = 0;
      }
      line += char;
      used += next;
    }
    lines.push(line);
  }
  return lines;
}

function parseArgs(args) {
  const options = { galleryId: 'programming', page: 1, help: false };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--gallery' || arg === '-g') options.galleryId = args[++i];
    else if (arg === '--page' || arg === '-p') options.page = Number(args[++i]);
    else throw new Error(`알 수 없는 옵션: ${arg}`);
  }
  if (!/^[a-z0-9_$-]{1,64}$/i.test(options.galleryId || '')) throw new Error('갤러리 ID가 올바르지 않습니다.');
  if (!Number.isInteger(options.page) || options.page < 1) throw new Error('페이지는 1 이상의 정수여야 합니다.');
  return options;
}

function loadCredentials(file) {
  if (!fs.existsSync(file)) return undefined;
  const credentials = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (typeof credentials.clientToken !== 'string' || !credentials.clientToken) throw new Error('기기 인증 파일에 clientToken이 없습니다.');
  return credentials;
}

function saveCredentials(file, app) {
  const credentials = app.exportCredentials();
  if (!credentials) return;
  const directory = path.dirname(file);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (file === DEFAULT_CREDENTIALS_FILE) fs.chmodSync(DEFAULT_CREDENTIALS_DIR, 0o700);
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(credentials, null, 2), { mode: 0o600, flag: 'wx' });
    fs.renameSync(temporary, file);
    fs.chmodSync(file, 0o600);
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
}

class AppTui {
  constructor(app, options) {
    this.app = app;
    this.input = options.input || process.stdin;
    this.output = options.output || process.stdout;
    this.galleryId = options.galleryId;
    this.page = options.page;
    this.credentialsFile = options.credentialsFile;
    this.nickname = options.nickname;
    this.password = options.password;
    this.filter = 'all';
    this.view = 'list';
    this.posts = [];
    this.blockedUntil = 0;
    this.selected = 0;
    this.listStart = 0;
    this.postNo = null;
    this.post = null;
    this.lastCommentPage = null;
    this.scroll = 0;
    this.postCache = null;
    this.message = '';
    this.busy = false;
    this.requestId = 0;
    this.prompt = null;
    this.pasting = false;
    this.help = false;
    this.closed = false;
  }

  start() {
    if (!this.input.isTTY || !this.output.isTTY || typeof this.input.setRawMode !== 'function') {
      throw new Error('TUI는 터미널(TTY)에서 실행해야 합니다.');
    }
    return new Promise(resolve => {
      this.resolve = resolve;
      this.wasRaw = this.input.isRaw;
      this.onKeyBound = (str, key) => this.onKey(str, key || {});
      this.onResizeBound = () => { this.postCache = null; this.render(); };
      this.onSignalBound = () => this.close();
      readline.emitKeypressEvents(this.input);
      this.input.setRawMode(true);
      this.input.resume();
      this.input.on('keypress', this.onKeyBound);
      this.output.on('resize', this.onResizeBound);
      process.on('SIGINT', this.onSignalBound);
      process.on('SIGTERM', this.onSignalBound);
      // 2004: 붙여넣기를 직접 입력과 구분해 paste-start/paste-end로 받는다.
      this.output.write('\x1b[?1049h\x1b[?25l\x1b[?2004h');
      this.render();
      void this.loadList();
    });
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.requestId++;
    try { saveCredentials(this.credentialsFile, this.app); } catch (_) { /* 화면 복구를 우선한다. */ }
    this.input.removeListener('keypress', this.onKeyBound);
    this.output.removeListener('resize', this.onResizeBound);
    process.removeListener('SIGINT', this.onSignalBound);
    process.removeListener('SIGTERM', this.onSignalBound);
    this.input.setRawMode(Boolean(this.wasRaw));
    this.input.pause();
    this.output.write('\x1b[?2004l\x1b[?25h\x1b[?1049l');
    this.resolve();
  }

  rememberCredentials() {
    try { saveCredentials(this.credentialsFile, this.app); }
    catch (error) { this.message = `인증값 저장 실패: ${error.message}`; }
  }

  async loadList() {
    const requestId = ++this.requestId;
    this.view = 'list';
    if (Date.now() < this.blockedUntil) {
      this.posts = [];
      this.message = '목록 오류: Cloudflare 차단 후 재요청을 잠시 멈췄습니다.';
      this.render();
      return;
    }
    this.busy = true;
    this.message = '목록을 불러오는 중...';
    this.render();
    try {
      const posts = await this.app.getPostList({ galleryId: this.galleryId, page: this.page, boardType: this.filter });
      if (this.closed || requestId !== this.requestId) return;
      this.posts = posts;
      this.blockedUntil = 0;
      this.selected = Math.min(this.selected, Math.max(0, posts.length - 1));
      this.message = posts.length ? '' : '이 페이지에는 게시글이 없습니다.';
    } catch (error) {
      if (this.closed || requestId !== this.requestId) return;
      this.posts = [];
      this.noteReadFailure(error);
      this.message = `목록 오류: ${oneLine(error.message)}`;
    } finally {
      if (!this.closed && requestId === this.requestId) {
        this.busy = false;
        this.rememberCredentials();
        this.render();
      }
    }
  }

  async loadPost(postNo) {
    if (!postNo) return;
    const requestId = ++this.requestId;
    this.postNo = String(postNo);
    this.post = null;
    this.lastCommentPage = null;
    this.postCache = null;
    this.scroll = 0;
    this.view = 'post';
    if (Date.now() < this.blockedUntil) {
      this.message = '글 오류: Cloudflare 차단 후 재요청을 잠시 멈췄습니다.';
      this.render();
      return;
    }
    this.busy = true;
    this.message = '글을 불러오는 중...';
    this.render();
    try {
      const post = await this.app.getPost({ galleryId: this.galleryId, postNo: this.postNo, extractImages: true });
      if (this.closed || requestId !== this.requestId) return;
      if (!post) {
        this.message = '삭제되었거나 존재하지 않는 글입니다.';
        return;
      }

      // 본문을 먼저 표시하고, 댓글 목록은 TUI에서 별도로 요청한다.
      this.post = post;
      this.message = '댓글을 불러오는 중...';
      this.render();

      let comments;
      let commentError = '';
      try {
        comments = await this.app.getComments({
          galleryId: this.galleryId,
          postId: this.postNo,
          page: 1,
        });
      } catch (error) {
        if (!this.closed && requestId === this.requestId) this.noteReadFailure(error);
        commentError = `댓글 오류: ${oneLine(error.message)}`;
        comments = { totalCount: post.commentCount, items: [], incomplete: true };
      }
      if (this.closed || requestId !== this.requestId) return;
      this.lastCommentPage = comments;
      this.post = { ...post, comments };
      this.message = commentError;
    } catch (error) {
      if (this.closed || requestId !== this.requestId) return;
      this.noteReadFailure(error);
      this.message = `글 오류: ${oneLine(error.message)}`;
    } finally {
      if (!this.closed && requestId === this.requestId) {
        this.busy = false;
        this.rememberCredentials();
        this.render();
      }
    }
  }

  async loadMoreComments() {
    if (!this.lastCommentPage?.hasNextPage) return;
    if (Date.now() < this.blockedUntil) {
      this.message = '댓글 추가 오류: Cloudflare 차단 후 재요청을 잠시 멈췄습니다.';
      this.render();
      return;
    }
    const requestId = ++this.requestId;
    this.busy = true;
    this.message = '다음 댓글 페이지를 불러오는 중...';
    this.render();
    try {
      const next = await this.lastCommentPage.nextPage();
      if (this.closed || requestId !== this.requestId) return;

      // 다음 요청은 마지막 페이지에서 이어가고, 화면에는 지금까지 읽은 댓글을 합쳐서 표시한다.
      this.lastCommentPage = next;
      this.postCache = null;
      if (!next) {
        this.message = '마지막 댓글 페이지입니다.';
        return;
      }

      const previous = this.post.comments;
      const seen = new Set(previous.items.map(comment => comment.id));
      const added = next.items.filter(comment => !seen.has(comment.id));
      const comments = {
        totalCount: next.totalCount,
        items: [...previous.items, ...added],
        ...(next.incomplete ? { incomplete: true } : {}),
      };
      this.post = { ...this.post, comments };
      this.message = next.hasNextPage ? 'C 키로 다음 댓글 페이지를 볼 수 있습니다.' : '';
    } catch (error) {
      if (this.closed || requestId !== this.requestId) return;
      this.noteReadFailure(error);
      this.message = `댓글 추가 오류: ${oneLine(error.message)}`;
    } finally {
      if (!this.closed && requestId === this.requestId) {
        this.busy = false;
        this.rememberCredentials();
        this.render();
      }
    }
  }

  noteReadFailure(error) {
    if (error?.cause === 'cloudflare_block' || error?.cause === 'cloudflare_challenge') {
      this.blockedUntil = Date.now() + 60_000;
    }
  }

  beginPrompt(label, submit, mask = false) {
    this.prompt = { label, submit, value: '', mask };
    this.render();
  }

  handlePrompt(str, key) {
    if (key.name === 'escape') { this.prompt = null; this.render(); return; }
    if (key.name === 'backspace') {
      const { value } = this.prompt;
      const last = graphemes.segment(value).containing(value.length - 1);
      if (last) this.prompt.value = value.slice(0, last.index);
    } else if (key.name === 'return' || key.name === 'enter') {
      const { value, submit, mask } = this.prompt;
      if (exceedsPromptLimit(value)) { this.render(); return; }
      this.prompt = null;
      submit(mask ? value : value.trim());
      this.render();
      return;
    } else if (!key.ctrl && !key.meta) this.insertText(str);
    this.render();
  }

  /** 붙여넣은 줄바꿈은 제출로 처리하지 않는다. 한 줄 입력은 공백으로 잇고 비밀번호에서는 뺀다. */
  handlePaste(str, key) {
    if (!this.prompt) return;
    const { value, mask } = this.prompt;
    if (key.name === 'return' || key.name === 'enter' || key.name === 'tab') {
      if (!mask && value && !value.endsWith(' ')) this.insertText(' ');
      return;
    }
    if (!key.ctrl && !key.meta) this.insertText(str);
  }

  insertText(str) {
    if (str && !/[\x00-\x1f\x7f]/.test(str)) this.prompt.value += str;
  }

  needWriter() {
    if (this.app.getAccount?.()) return true;
    if (!this.nickname || !this.password) {
      this.message = '쓰기에는 L 키로 로그인하거나 l 키로 익명 정보를 설정하세요.';
      this.render();
      return false;
    }
    return true;
  }

  async loginAccount(userId, password, otpCode) {
    this.busy = true;
    this.message = otpCode ? 'OTP 확인 중...' : '계정 로그인 중...';
    this.render();
    try {
      const result = await this.app.login({ userId, password, ...(otpCode ? { otpCode } : {}) });
      if (result.success) {
        this.nickname = undefined;
        this.password = undefined;
        this.message = `계정 로그인 완료: ${oneLine(result.userId || userId)}`;
      } else if (result.otpRequired && !otpCode) {
        this.message = 'OTP 코드가 필요합니다.';
        this.beginPrompt('OTP 코드', code => {
          if (code.trim()) void this.loginAccount(userId, password, code.trim());
          else this.message = 'OTP 입력을 취소했습니다.';
        }, true);
      } else if (result.captchaRequired) {
        this.message = '보안문자가 필요합니다. 현재 TUI에서는 보안문자 로그인을 지원하지 않습니다.';
      } else {
        this.message = `로그인 실패: ${oneLine(result.message)}`;
      }
    } catch (error) {
      this.message = `로그인 오류: ${oneLine(error.message)}`;
    } finally {
      this.busy = false;
      this.rememberCredentials();
      this.render();
    }
  }

  async createPost(subject, content) {
    this.busy = true;
    this.message = '글쓰기 검증 중...';
    this.render();
    try {
      const check = await this.app.createPost({ galleryId: this.galleryId, subject, content, validateOnly: true });
      // 검증하는 동안 종료했으면 게시하지 않는다.
      if (this.closed) return;
      if (!check.success) { this.message = `글쓰기 거절: ${oneLine(check.message)}`; return; }
      this.message = '글을 게시하는 중...';
      this.render();
      const result = await this.app.createPost({ galleryId: this.galleryId, subject, content });
      if (!result.success) {
        this.message = result.responseStatus === 0
          ? '응답이 없습니다. 다시 작성하기 전에 글 목록을 확인하세요.'
          : `게시 실패: ${oneLine(result.message)}`;
        return;
      }
      await this.loadList();
      this.message = result.postId ? `작성 완료 #${result.postId}` : '작성 완료. 글 번호는 목록에서 확인하세요.';
    } catch (error) {
      this.message = `글쓰기 오류: ${oneLine(error.message)}`;
    } finally {
      this.busy = false;
      this.rememberCredentials();
      this.render();
    }
  }

  async createComment(content) {
    this.busy = true;
    this.message = '댓글을 게시하는 중...';
    this.render();
    try {
      const result = await this.app.createComment({ galleryId: this.galleryId, postId: this.postNo, content });
      if (!result.success) {
        this.message = result.responseStatus === 0
          ? '응답이 없습니다. 다시 작성하기 전에 댓글 목록을 확인하세요.'
          : `댓글 실패: ${oneLine(result.message)}`;
        return;
      }
      await this.loadPost(this.postNo);
      this.message = result.commentId ? `댓글 작성 완료 #${result.commentId}` : '댓글 작성 완료';
    } catch (error) {
      this.message = `댓글 오류: ${oneLine(error.message)}`;
    } finally {
      this.busy = false;
      this.rememberCredentials();
      this.render();
    }
  }

  async deletePost() {
    this.busy = true;
    this.message = '글을 삭제하는 중...';
    this.render();
    try {
      const result = await this.app.deletePost({ galleryId: this.galleryId, postId: this.postNo });
      if (!result.success) { this.message = `삭제 실패: ${oneLine(result.message)}`; return; }
      await this.loadList();
      this.message = `글 #${this.postNo} 삭제 완료`;
    } catch (error) {
      this.message = `삭제 오류: ${oneLine(error.message)}`;
    } finally {
      this.busy = false;
      this.rememberCredentials();
      this.render();
    }
  }

  async deleteComment(commentId) {
    this.busy = true;
    this.message = '댓글을 삭제하는 중...';
    this.render();
    try {
      const result = await this.app.deleteComment({ galleryId: this.galleryId, postId: this.postNo, commentId });
      if (!result.success) { this.message = `댓글 삭제 실패: ${oneLine(result.message)}`; return; }
      await this.loadPost(this.postNo);
      this.message = `댓글 #${commentId} 삭제 완료`;
    } catch (error) {
      this.message = `댓글 삭제 오류: ${oneLine(error.message)}`;
    } finally {
      this.busy = false;
      this.rememberCredentials();
      this.render();
    }
  }

  onKey(str, key) {
    if (this.closed) return;
    if (key.ctrl && key.name === 'c') { this.close(); return; }
    if (key.name === 'paste-start') { this.pasting = true; return; }
    if (key.name === 'paste-end') { this.pasting = false; this.render(); return; }
    if (this.pasting) { this.handlePaste(str, key); return; }
    if (this.prompt) { this.handlePrompt(str, key); return; }
    if (str === 'q') { this.close(); return; }
    if (this.help) { this.help = false; this.render(); return; }
    if (str === '?') { this.help = true; this.render(); return; }
    if (this.busy) return;
    if (str === 'L') {
      this.beginPrompt('계정 ID', userId => {
        if (!userId) { this.message = '계정 ID를 입력하세요.'; return; }
        this.beginPrompt('계정 비밀번호', password => {
          if (!password) { this.message = '비밀번호를 입력하세요.'; return; }
          void this.loginAccount(userId, password);
        }, true);
      });
      return;
    }
    if (str === 'U') {
      this.app.clearAccount?.();
      this.app.clearAnonymous?.();
      this.nickname = undefined;
      this.password = undefined;
      this.message = '이 실행에서 계정·익명 쓰기 설정을 지웠습니다. 서버 세션 폐기는 아닙니다.';
      this.render();
      return;
    }
    if (str === 'l') {
      this.beginPrompt('익명 닉네임', nickname => {
        if (!nickname) { this.message = '닉네임을 입력하세요.'; return; }
        this.beginPrompt('익명 비밀번호', password => {
          try {
            this.app.useAnonymous(nickname, password);
            this.nickname = nickname;
            this.password = password;
            this.message = `익명 쓰기 설정: ${oneLine(nickname)}`;
          } catch (error) { this.message = `쓰기 설정 오류: ${oneLine(error.message)}`; }
        }, true);
      });
      return;
    }
    if (this.view === 'list') this.onListKey(str, key);
    else this.onPostKey(str, key);
  }

  onListKey(str, key) {
    if (str === 'j' || key.name === 'down') this.selected = Math.max(0, Math.min(this.posts.length - 1, this.selected + 1));
    else if (str === 'k' || key.name === 'up') this.selected = Math.max(0, this.selected - 1);
    else if (str === 'n' || key.name === 'right') { this.page++; this.selected = 0; void this.loadList(); return; }
    else if (str === 'p' || key.name === 'left') { this.page = Math.max(1, this.page - 1); this.selected = 0; void this.loadList(); return; }
    else if (key.name === 'return' || key.name === 'enter') { void this.loadPost(this.posts[this.selected]?.id); return; }
    else if (str === 'r') { void this.loadList(); return; }
    else if (str === 'f') { this.filter = FILTERS[(FILTERS.indexOf(this.filter) + 1) % FILTERS.length]; this.page = 1; this.selected = 0; void this.loadList(); return; }
    else if (str === 'g') {
      this.beginPrompt('갤러리 ID', value => {
        if (!/^[a-z0-9_$-]{1,64}$/i.test(value)) { this.message = '갤러리 ID가 올바르지 않습니다.'; return; }
        this.galleryId = value; this.page = 1; this.selected = 0; this.filter = 'all'; void this.loadList();
      });
      return;
    } else if (str === 'o') {
      this.beginPrompt('글 번호', value => {
        if (!/^\d+$/.test(value)) { this.message = '글 번호는 숫자로 입력하세요.'; return; }
        void this.loadPost(value);
      });
      return;
    } else if (str === 'w') {
      if (!this.needWriter()) return;
      this.beginPrompt('제목', subject => {
        if (!subject) { this.message = '제목을 입력하세요.'; return; }
        this.beginPrompt('본문 한 줄', content => {
          if (!content) { this.message = '본문을 입력하세요.'; return; }
          void this.createPost(subject, content);
        });
      });
      return;
    }
    this.render();
  }

  onPostKey(str, key) {
    const rows = Math.max(1, (this.output.rows || 24) - 5);
    if (str === 'b' || key.name === 'escape' || key.name === 'backspace') { this.view = 'list'; this.message = ''; this.render(); return; }
    if (str === 'j' || key.name === 'down') this.scroll++;
    else if (str === 'k' || key.name === 'up') this.scroll--;
    else if (str === ' ' || key.name === 'pagedown') this.scroll += rows;
    else if (str === 'u' || key.name === 'pageup') this.scroll -= rows;
    else if (str === 't') this.scroll = 0;
    else if (str === 'c') this.scroll = this.getPostLines((this.output.columns || 80) - 2).commentStart;
    else if (str === 'C') { void this.loadMoreComments(); return; }
    else if (str === 'r') { void this.loadPost(this.postNo); return; }
    else if (str === 'n' || str === 'p') {
      const index = this.posts.findIndex(post => post.id === this.postNo);
      const next = this.posts[index + (str === 'n' ? 1 : -1)];
      if (next) void this.loadPost(next.id);
      return;
    } else if (str === 'a') {
      if (!this.needWriter() || !this.post) return;
      this.beginPrompt('댓글 한 줄', content => {
        if (!content) { this.message = '댓글을 입력하세요.'; return; }
        void this.createComment(content);
      });
      return;
    } else if (str === 'd') {
      if (!this.needWriter() || !this.post) return;
      this.beginPrompt(`글 삭제 확인: ${this.postNo} 입력`, value => {
        if (value === this.postNo) void this.deletePost();
        else this.message = '삭제를 취소했습니다.';
      });
      return;
    } else if (str === 'x') {
      if (!this.needWriter() || !this.post) return;
      this.beginPrompt('삭제할 댓글 번호', value => {
        if (!/^\d+$/.test(value)) { this.message = '댓글 번호는 숫자로 입력하세요.'; return; }
        this.beginPrompt(`댓글 #${value} 삭제 확인: 번호 재입력`, confirm => {
          if (confirm === value) void this.deleteComment(value);
          else this.message = '삭제를 취소했습니다.';
        });
      });
      return;
    }
    this.render();
  }

  getPostLines(width) {
    if (this.postCache && this.postCache.width === width && this.postCache.post === this.post) return this.postCache;
    const lines = [];
    let commentStart = 0;
    if (this.post) {
      const post = this.post;
      lines.push(...wrap(post.title, width));
      lines.push(...wrap(`${post.author} | ${post.date} | 조회 ${post.viewCount} | 추천 ${post.recommendCount} | 비추천 ${post.dislikeCount}`, width));
      lines.push('─'.repeat(Math.max(1, Math.floor(width / 2))));
      lines.push(...wrap(post.content || '(본문 없음)', width));
      if (post.images?.length) {
        lines.push('', `이미지 ${post.images.length}개`);
        for (const image of post.images) lines.push(...wrap(image, width));
      }
      lines.push('');
      commentStart = lines.length;
      const commentCount = post.comments?.totalCount ?? post.commentCount;
      const heading = commentCount == null ? '댓글' : `댓글 ${commentCount}개`;
      let suffix = '';
      if (post.comments?.incomplete) suffix = ' (일부 누락)';
      else if (this.lastCommentPage?.hasNextPage) suffix = ' (C 다음 페이지)';
      lines.push(heading + suffix);
      for (const comment of post.comments?.items || []) {
        const author = comment.author?.nickname || '익명';
        lines.push(...wrap(`#${comment.id} ${author} ${comment.regDate}`, width));
        lines.push(...wrap(`  ${displayComment(comment.memo)}`, width), '');
      }
    }
    this.postCache = { width, post: this.post, lines, commentStart };
    return this.postCache;
  }

  render() {
    if (this.closed) return;
    const width = Math.max(30, this.output.columns || 80);
    const height = Math.max(8, this.output.rows || 24);
    const lines = [];
    if (this.help) {
      lines.push('디시 앱 TUI 도움말', '');
      lines.push('목록: ↑/↓ 또는 j/k 선택, Enter 열기, n/p 페이지, g 갤러리, o 글 번호');
      lines.push('목록: f 전체/개념/공지, r 새로고침, w 한 줄 글쓰기');
      lines.push('본문: ↑/↓ 또는 j/k 스크롤, Space/u 페이지, c 댓글, C 다음 댓글, t 맨 위');
      lines.push('본문: n/p 다음/이전 글, a 댓글, d 글 삭제, x 댓글 삭제, b 목록');
      lines.push('공통: L 계정 로그인, l 익명 쓰기, U 로컬 설정 지우기');
      lines.push('공통: ? 도움말, q 종료, Ctrl+C 종료');
      lines.push('', '아무 키나 누르면 돌아갑니다.');
    } else if (this.view === 'list') {
      const visible = Math.max(1, height - 5);
      if (this.selected < this.listStart) this.listStart = this.selected;
      if (this.selected >= this.listStart + visible) this.listStart = this.selected - visible + 1;
      this.listStart = Math.max(0, this.listStart);
      lines.push(`디시 앱  ${this.galleryId}  ${this.page}페이지  ${this.filter}  ${this.app.getAccount?.()?.userId || ''}  ${this.busy ? '● 로딩' : ''}`);
      lines.push('─'.repeat(Math.max(1, Math.floor((width - 1) / 2))));
      if (!this.posts.length) lines.push(this.busy ? '목록을 불러오는 중...' : this.message.startsWith('목록 오류:') ? '목록을 표시할 수 없습니다.' : '게시글이 없습니다.');
      for (let i = this.listStart; i < Math.min(this.posts.length, this.listStart + visible); i++) {
        const post = this.posts[i];
        const prefix = `${i === this.selected ? '›' : ' '} ${String(post.id).padStart(7)} `;
        const suffix = `  ${post.replyCount || 0}댓`;
        const title = fit(post.title, Math.max(1, width - widthOf(prefix) - widthOf(suffix) - 2));
        const row = `${prefix}${title}${suffix}`;
        lines.push(row);
      }
      lines.push(this.message || `${this.posts.length}개 글  ${this.selected + 1}/${this.posts.length || 0}`);
      lines.push('Enter 열기 · j/k 이동 · n/p 페이지 · g 갤러리 · w 글쓰기 · L 로그인 · ? · q');
    } else {
      lines.push(`디시 앱  ${this.galleryId}  #${this.postNo || ''}  ${this.app.getAccount?.()?.userId || ''}  ${this.busy ? '● 로딩' : ''}`);
      lines.push('─'.repeat(Math.max(1, Math.floor((width - 1) / 2))));
      const visible = Math.max(1, height - 5);
      const body = this.getPostLines(width - 2).lines;
      this.scroll = Math.max(0, Math.min(this.scroll, Math.max(0, body.length - visible)));
      lines.push(...body.slice(this.scroll, this.scroll + visible));
      if (!body.length) lines.push(this.busy ? '글을 불러오는 중...' : '글을 표시할 수 없습니다.');
      lines.push(this.message || `${this.scroll + 1}-${Math.min(body.length, this.scroll + visible)}/${body.length}줄`);
      lines.push('j/k 스크롤 · c 댓글 · a 댓글쓰기 · d 글삭제 · x 댓글삭제 · L 로그인 · b · q');
    }
    if (this.prompt) {
      if (exceedsPromptLimit(this.prompt.value)) {
        lines[lines.length - 2] = `${PROMPT_LIMIT}자 초과 · 줄이거나 Esc로 취소`;
      }
      const available = Math.max(1, width - widthOf(this.prompt.label) - 6);
      lines[lines.length - 1] = `> ${this.prompt.label}: ${promptTail(this.prompt, available)}█`;
    }
    const screen = lines.slice(0, height).map(line => clipLine(line, width - 1)).join('\n');
    this.output.write(`\x1b[H\x1b[2J${screen}\x1b[J`);
  }
}

async function main(args = process.argv.slice(2)) {
  const options = parseArgs(args);
  if (options.help) {
    console.log('사용법: npm run tui:app -- [--gallery programming] [--page 1]');
    console.log('쓰기: L 키로 계정 로그인, l 키로 익명 정보를 입력하세요. 익명 설정은 DC_APP_NICKNAME과 DC_APP_PASSWORD도 사용할 수 있습니다.');
    return;
  }
  const dc = require('../..');
  const credentialsFile = process.env.DC_APP_CREDENTIALS_FILE || DEFAULT_CREDENTIALS_FILE;
  const app = dc.createAppClient({ credentials: loadCredentials(credentialsFile) });
  const nickname = process.env.DC_APP_NICKNAME;
  const password = process.env.DC_APP_PASSWORD;
  if (nickname && password) app.useAnonymous(nickname, password);
  const tui = new AppTui(app, { ...options, credentialsFile, nickname, password });
  await tui.start();
}

if (require.main === module) {
  main().catch(error => {
    console.error(`${error.name}: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { main, AppTui, clean, oneLine, displayComment, fit, clipLine, wrap, parseArgs };
