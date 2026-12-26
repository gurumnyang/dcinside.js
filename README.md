# @gurumnyang/dcinside.js

<div align="center">
  <a href="https://www.npmjs.com/package/@gurumnyang/dcinside.js">
    <img src="https://img.shields.io/npm/v/@gurumnyang/dcinside.js?color=%2335C757" alt="NPM Version"/>
  </a>
  <a href="https://www.npmjs.com/package/@gurumnyang/dcinside.js">
    <img src="https://img.shields.io/npm/dt/@gurumnyang/dcinside.js" alt="Downloads"/>
  </a>
  <p>디시인사이드 갤러리 크롤링을 위한 Node.js 라이브러리입니다.</p>
</div>


## 설치 방법

```bash
# NPM
npm install @gurumnyang/dcinside.js

# Yarn
yarn add @gurumnyang/dcinside.js
```

## 기능

- 갤러리 게시판 조회, 게시글 내용 조회
- 게시글 댓글 조회
- 게시글 내의 이미지 URL 추출
- 통합검색 결과 수집
- 로그인 및 인증 쿠키 수집
- 게시글 게시, 삭제
- 댓글 게시, 삭제
- 실시간 베스트 추천(실베추)


## 사용 방법

### 빠른 시작

```javascript
const dc = require('@gurumnyang/dcinside.js');

(async () => {
  // 1) 페이지별 게시글 목록 (모바일 파서 기본)
  const list = await dc.getPostList({ page: 1, galleryId: 'chatgpt', boardType: 'all' });

  // 2) 단일 게시글 본문/댓글
  const post = await dc.getPost({ galleryId: 'chatgpt', postNo: list[0].id, extractImages: true });

  // 3) 통합검색
  const search = await dc.search('챗지피티');

  console.log(list.length, post?.title, search.posts.length);
})();
```

레거시(PC) 목록 파서는 다음과 같이 호출할 수 있습니다.

```javascript
const listPc = await dc.getPostListLegacy({ page: 1, galleryId: 'programming', boardType: 'all' });
```

#### 타입 상세

```javascript
// SearchGalleryItem 예시
{
  name: '챗지피티(ChatGPT)ⓜ',
  id: 'chatgpt',
  type: 'mgallery',       // 내부 호환용: 'board'|'mgallery'|'mini'|'person'
  galleryType: 'mgallery',// 구분용: 'main'|'mgallery'|'mini'|'person'
  link: 'https://gall.dcinside.com/mgallery/board/lists/?id=chatgpt',
  rank: 153,
  new_post: 12,
  total_post: 345
}

// SearchPost 예시
{
  title: '첫 번째 게시글',
  content: '요약 내용',
  galleryName: '챗지피티(ChatGPT)ⓜ',
  galleryId: 'chatgpt',
  galleryType: 'mgallery', // 'main'|'mgallery'|'mini'|'person'
  date: '2025.08.11 10:00:00',
  link: 'https://gall.dcinside.com/mgallery/board/view/?id=chatgpt&no=1111'
}
```


### 모바일 로그인 & 글쓰기 예시

모바일 로그인 세션을 확보하면 쿠키를 그대로 재사용해 글쓰기/삭제에 활용할 수 있습니다(PC 미지원)

캡차에 걸릴 경우 success:false를 반환합니다

```javascript
const dc = require('@gurumnyang/dcinside.js');

(async () => {
  const login = await dc.mobileLogin({ code: process.env.DC_ID, password: process.env.DC_PW });
  if (!login.success) {
    throw new Error(`로그인 실패: ${login.reason}`);
  }

  const write = await dc.createPost({
    galleryId: 'dragonlake',
    subject: '테스트 제목',
    content: '테스트 본문입니다.',
    images: [
      {
        data: require('fs').readFileSync('./example.jpg'),
        filename: 'example.jpg',
        contentType: 'image/jpeg',
      },
    ],
    jar: login.jar, // 로그인 시 얻은 쿠키를 그대로 사용
  });

  if (!write.success) {
    console.log(write.message || '글쓰기 실패');
    return;
  }

  console.log('등록된 게시글 번호:', write.postId, '이동 URL:', write.redirectUrl);

  const remove = await dc.deletePost({
    galleryId: 'dragonlake',
    postId: write.postId,
    jar: login.jar,
  });

  console.log('삭제 성공 여부:', remove.success, '메시지:', remove.message);
})();
```

> 댓글을 제거하려면 `await dc.deleteComment({ galleryId: 'dragonlake', postId: 글번호, commentId: 댓글번호, jar: login.jar });` 형태로 호출하면 됩니다.
> 댓글을 작성하려면 `await dc.createComment({ galleryId: 'dragonlake', postId: 글번호, content: '댓글 내용', jar: login.jar });` 형태로 호출하면 됩니다. 게스트는 `nickname`, `password`, `captchaCode`를 함께 전달하세요.

### 안드로이드 앱 API 클라이언트

Node.js 18 이상에서는 별도 앱 API 클라이언트를 만들 수 있습니다. 첫 요청에서 기기 토큰과 `app_id`를 발급하고, `app_id`는 약 11시간 재사용합니다. 현재 이 경로의 쓰기 기능은 익명 텍스트 글과 댓글을 대상으로 합니다.

```javascript
const dc = require('@gurumnyang/dcinside.js');

(async () => {
  const app = dc.createAppClient();
  const list = await app.getPostList({ galleryId: 'programming', page: 1 });
  const post = await app.getPost({ galleryId: 'programming', postNo: list[0].id });
  // 댓글이 필요한 경우에만 별도로 조회합니다.
  if (post) {
    const comments = await app.getComments({ galleryId: 'programming', postId: post.postNo });
    console.log(comments.items);
  }

  app.useAnonymous(process.env.DC_NICKNAME, process.env.DC_POST_PASSWORD);
  const validation = await app.createPost({
    galleryId: 'programming',
    subject: '제목',
    content: '일반 텍스트 본문',
    validateOnly: true, // 게시하지 않고 입력만 검증
  });

  // 실제 작성 시 validateOnly를 생략합니다.
  // const write = await app.createPost({ galleryId: 'programming', subject: '제목', content: '본문' });
  // if (write.success && write.postId) {
  //   const comment = await app.createComment({ galleryId: 'programming', postId: write.postId, content: '댓글' });
  //   if (comment.success && comment.commentId) await app.deleteComment({ galleryId: 'programming', postId: write.postId, commentId: comment.commentId });
  //   await app.deletePost({ galleryId: 'programming', postId: write.postId });
  // }
})().catch(console.error);
```

저장소에서 바로 실행하는 데모는 다음과 같습니다. 기본 실행과 `--read`는 조회만 합니다. `--validate`는 글쓰기 입력을 검사하지만 공개 글을 만들지 않습니다.

```bash
npm run build
node examples/app-api-demo.js --read
node examples/app-api-demo.js --validate
DC_APP_GALLERY=programming DC_APP_POST_NO=2946074 node examples/app-api-demo.js --read
```

데모는 기기 인증값을 `~/.local/share/dcinside-js-validation/device-credentials.json`에 권한 0600으로 저장해 재사용합니다.

앱의 `app.getPost()`는 본문만 조회합니다. 반환값은 `AppPost | null`이며, 서버가 제공한 댓글 수는 `post.commentCount`에 담깁니다. 댓글 목록은 `app.getComments()`로 별도 조회합니다. 기본값은 한 페이지이며 전체 조회가 필요하면 `allPages: true`를 지정하세요. 기존 웹 API의 `dc.getPost()`는 그대로 `post.comments`를 반환합니다.

`app.deletePost()`와 `app.deleteComment()`는 삭제 요청을 한 번만 보냅니다. 인증 거절 응답도 자동으로 재전송하지 않고 호출자에게 반환합니다.

`exportCredentials()` 결과를 안전한 저장소에 보관해 다음 실행의 `createAppClient({ credentials })`에 넘기면 기기 토큰을 재사용할 수 있습니다. 토큰과 익명 비밀번호는 로그에 출력하지 마세요.

TypeScript에서 옵션 타입은 `import type { AppApiClientOptions, AppCreatePostOptions } from '@gurumnyang/dcinside.js/types'`로 가져옵니다.

새 앱 ID로 글을 쓸 때는 서버 반영 시간을 기다립니다. 로그인 계정과 이미지 첨부는 이 클라이언트에서 아직 지원하지 않으며, CAPTCHA가 요구되는 조건도 검증되지 않았습니다.

`app.createPost()`와 `app.createComment()`는 등록 요청을 한 번만 보냅니다. `validateOnly: true`를 지정하면 글을 게시하지 않고 입력 검증만 한 번 요청합니다. 작성 전후에 목록을 조회하거나 자동으로 재전송하지 않습니다.

- 서버가 성공 응답에서 번호를 생략하면 `success`는 `true`이고 `postId` 또는 `commentId`는 `undefined`입니다.
- 응답을 받지 못하면 `success`는 `false`이고 `responseStatus`는 `0`입니다. 이미 게시됐을 수 있으므로 호출하는 쪽에서 게시 여부를 확인하고 재시도를 결정하세요.

#### 보안 확인(Cloudflare Turnstile)

DCInside의 글쓰기·댓글 페이지에는 Turnstile 보안 확인이 걸려 있습니다. 토큰 없이 요청해 거절되면 글을 제출하지 않고 `success: false`와 함께 서버 메시지와 `challenge`를 반환합니다.

```javascript
const write = await dc.createPost({ galleryId: 'chatgpt', subject: '제목', content: '본문', jar: login.jar });
if (!write.success && write.challenge) {
  console.log(write.message);            // "보안 확인 진행 중입니다. ..."
  console.log(write.challenge.pageUrl);  // 브라우저에서 보안 확인을 해야 하는 페이지
}
```

사용자가 브라우저에서 직접 보안 확인을 마치고 받은 토큰은 `turnstileToken` 옵션으로 전달할 수 있습니다(`createPost`, `createComment`). 토큰은 수명이 짧은 일회용이며, 이 라이브러리는 토큰을 자동으로 발급하거나 보안 확인을 우회하지 않습니다.

### 실시간 베스트 추천(실베추)

실시간 베스트 추천을 수행합니다.

```javascript
const dc = require('@gurumnyang/dcinside.js');

(async () => {
  // (optional) 로그인 세션이 있다면 jar을 전달할 수 있습니다.
  // const login = await dc.mobileLogin({ code: process.env.DC_ID, password: process.env.DC_PW });
  // const jar = login.success ? login.jar : undefined;

  // (optional) 프록시 사용 예시 (Axios ProxyConfig 형식)
  const proxy = process.env.HTTP_PROXY
    ? (() => {
        const u = new URL(process.env.HTTP_PROXY);
        return {
          protocol: u.protocol.replace(':', ''),
          host: u.hostname,
          port: u.port ? Number(u.port) : undefined,
          auth: u.username ? { username: u.username, password: u.password } : undefined,
        };
      })()
    : undefined;

  const result = await dc.recommendBest({
    galleryId: 'chatgpt',
    postId: 68960,
    // jar,
    userAgent: process.env.DC_UA,
    proxy,
  });

  console.log('성공 여부:', result.success);
  console.log('메시지:', result.message);
  console.log('HTTP Status:', result.responseStatus);
})();
```

### 관리자 게시글 끌올

`mobileLogin()`으로 로그인한 해당 갤러리 관리자 세션을 사용해 특정 게시글을 끌어올립니다. 관리자 권한이 없는 계정에는 끌올 UI가 노출되지 않으며, `bumpPost()`도 요청을 보내기 전에 이를 확인하고 중단합니다.

```javascript
const dc = require('@gurumnyang/dcinside.js');

(async () => {
  const login = await dc.mobileLogin({
    code: process.env.DC_ID,
    password: process.env.DC_PW,
    returnUrl: 'https://gall.dcinside.com/mgallery/board/lists/?id=chatgpt',
  });
  if (!login.success) throw new Error(login.reason || '로그인 실패');

  const result = await dc.bumpPost({
    galleryId: 'chatgpt',
    postId: 12345,
    jar: login.jar,
  });

  console.log(result);
})();
```

기본 `galleryType`은 마이너 갤러리인 `minor`입니다. 미니 갤러리는 `mini`, 인물 갤러리는 `person`을 지정할 수 있습니다. 고정글이나 공지는 DCInside 정책상 끌올할 수 없습니다.

### 갤러리 말머리 조회 및 관리자 변경

```javascript
const headTexts = await dc.getGalleryHeadTexts({ galleryId: 'chatgpt' });
// [{ id: '0', name: '잡담' }, { id: '120', name: '❓질문' }, ...]

const changed = await dc.changePostHeadText({
  galleryId: 'chatgpt',
  postId: 115586,
  headTextId: 10,
  jar: login.jar,
});
```

`getGalleryHeadTexts()`는 공개 목록에서 조회하므로 로그인 없이 사용할 수 있습니다. `changePostHeadText()`는 관리자 전용 단일 필드 변경 API를 사용하므로 해당 갤러리 관리자 세션이 필요하며, 자기 글과 타인 글 모두 같은 방식으로 처리합니다. 일반 작성자가 자기 글을 바꾸는 PC 게시물 수정은 제목·본문·첨부를 함께 재제출하는 별도 흐름이므로 이 함수에 포함하지 않습니다.

관리자 검색 필터에만 나타나는 특수 ID `999`(`매니저`)는 타인 글 말머리 변경 API가 지원하지 않으므로 조회 결과에서 제외됩니다.


## 터미널 브라우저(TUI)

### 기본 TUI

```bash
npm run tui
```

### 앱 API TUI

안드로이드 앱 API 기반 TUI

```bash
npm run tui:app -- --gallery programming
```

### User-Agent 관련 유틸리티 함수

```javascript
const { getRandomUserAgent } = require('@gurumnyang/dcinside.js');

console.log(getRandomUserAgent()); // 무작위 User-Agent 문자열 반환
```

## 응답 데이터 형식

### 게시글 객체

```javascript
{
  postNo: "1234567",
  title: "게시글 제목",
  author: "작성자 닉네임",
  date: "2025.01.01 12:34:56", 
  content: "게시글 내용...",
  viewCount: "123",
  recommendCount: "10",
  dislikeCount: "2",
  comments: {
    totalCount: 5,
    items: [
      {
        parent: "0", 
        id: "comment_id",
        author: {
          userId: "user_id",
          nickname: "댓글 작성자",
          ip: "1.2.3.*" // IP 표시가 된 경우에만
        },
        regDate: "01.01 12:34:56",
        memo: "댓글 내용"
      }
      // ...
    ]
  },
  // 이미지 URL 추출 옵션을 활성화한 경우에만 포함됨
  images: [
    "https://example.com/image1.jpg",
    "https://example.com/image2.jpg"
  ]
}
```

### 게시글 정보 객체 (PostInfo)

```javascript
{
  id: "1234567",               // 게시글 번호
  type: "picture",              // 게시글 유형 ('notice', 'picture', 'text', 'recommended', 'unknown')
  subject: "일반",              // 말머리
  title: "게시글 제목입니다",    // 게시글 제목
  link: "https://gall.dcinside.com/mgallery/board/view/?id=programming&no=1234567", // 게시글 링크
  author: {
    nickname: "작성자닉네임",    // 작성자 닉네임
    userId: "writer_id",        // 작성자 ID (있는 경우만)
    ip: "1.2.3.*"              // 작성자 IP (표시된 경우만)
  },
  date: "2025.04.21 12:34:56",  // 작성 날짜
  count: 123,                   // 조회수
  recommend: 10,                // 추천수
  replyCount: 5                 // 댓글 수
}
```

### 통합검색 결과 객체 (SearchResult)

```javascript
{
  query: '지피티',
  galleries: [
    {
      name: '챗지피티(ChatGPT)ⓜ',
      id: 'chatgpt',
      type: 'mgallery',
      link: 'https://gall.dcinside.com/mgallery/board/lists/?id=chatgpt',
      rank: 153,
      new_post: 615,
      total_post: 52041
    }
  ],
  posts: [
    {
      title: '지피티 수준이 어마어마하긴 함 3(feat.갤럼)',
      content: '비슷한 결과물 나오길 기대하면서 갤럼 그림 빌려서 같은 요청 해봤음 ????? 왜 나만??? - dc official App',
      galleryName: '챗지피티(ChatGPT) 갤러리',
      galleryId: 'chatgpt',
      date: '2025.08.12 21:57',
      link: 'https://gall.dcinside.com/mgallery/board/view/?id=chatgpt&no=52384'
    }
  ]
}
```

## 에러 처리와 재시도

라이브러리는 요청 실패 시 자동으로 재시도합니다. 기본 설정은 다음과 같습니다:
- 최대 재시도 횟수: 3회
- 재시도 간 지연 시간: 1000ms (지수 백오프 적용)
- 재시도 대상: 네트워크 오류, 타임아웃, 408, 429, 5xx (403/404 등 나머지 4xx는 즉시 실패 처리)
- `retryCount: 0`을 지정하면 재시도하지 않습니다.

개별 호출 단위로 재시도 횟수를 바꾸려면 다음처럼 `retryCount`를 지정하세요. 공개 API에서는 재시도 간 지연 시간을 별도로 변경할 수 없습니다.

```javascript
await dc.getPost({ galleryId: 'chatgpt', postNo: 12345, retryCount: 5 });
await dc.getPosts({ galleryId: 'chatgpt', postNumbers: [111, 222], retryCount: 5 });
```

## API 레퍼런스

### 핵심 함수

#### `getPostList(options)`

갤러리 페이지에서 게시글 목록을 수집합니다. 기본은 모바일 파서입니다.

**매개변수:**
- `options` (GetPostListOptions)
  - `page` (number): 페이지 번호
  - `galleryId` (string): 갤러리 ID
  - `boardType` (`'all' | 'recommend' | 'notice'`, optional): 게시판 유형 (기본값: `'all'`)
  - `delayMs` (number, optional): 요청 간 지연 시간(ms)

**반환값:**
- `Promise<PostInfo[]>`: 게시글 정보 객체의 배열

---

#### `getPostListLegacy(options)`

PC(레거시) 파서로 갤러리 페이지에서 게시글 목록을 수집합니다. 인터페이스는 `getPostList`와 동일합니다.

---

#### `getPost(options)`

게시글 번호로 게시글 내용을 가져옵니다. 기본은 모바일 파서입니다

댓글이 100개를 넘으면 나머지 페이지를 0.5초 간격으로 추가 요청해 등록순으로 합칩니다. `totalCount`에는 삭제된 댓글도 포함되어 `items.length`보다 클 수 있습니다. 요청 한도 초과(429) 등으로 일부 페이지를 받지 못하면 `comments.incomplete`가 `true`가 됩니다.

**매개변수:**
- `options` (GetPostOptions)
  - `galleryId` (string): 갤러리 ID
  - `postNo` (string | number): 게시글 번호
  - `extractImages` (boolean, optional): 이미지 URL 추출 여부 (기본값: `true`)
  - `includeImageSource` (boolean, optional): 본문에 이미지 URL 포함 여부 (기본값: `false`)
  - `retryCount` (number, optional): 이 호출에서 사용할 재시도 횟수 (전역 기본값을 덮어씀)

**반환값:**
- `Promise<Post | null>`: 게시글 객체 또는 실패 시 null

---

#### `getPostLegacy(options)`

PC(레거시) 파서로 게시글 내용을 가져옵니다. 인터페이스는 `getPost`와 동일합니다.

---

#### `getPosts(options)`

여러 게시글 번호로 게시글 내용을 가져옵니다.

**매개변수:**
- `options` (object)
  - `galleryId` (string): 갤러리 ID
  - `postNumbers` (Array<string | number>): 게시글 번호 배열
  - `delayMs` (number, optional): 요청 간 지연 시간(ms) (기본값: 100)
  - `extractImages` (boolean, optional): 이미지 URL 추출 여부 (기본값: `true`)
  - `includeImageSource` (boolean, optional): 본문에 이미지 URL 포함 여부 (기본값: `false`)
  - `onProgress` ((current: number, total: number) => void, optional): 진행 상황 콜백 함수 (current, total)
  - `retryCount` (number, optional): 각 게시글 요청에서 사용할 재시도 횟수 (전역 기본값을 덮어씀)

**반환값:**
- `Promise<Post[]>`: 수집된 게시글 객체 배열

---

#### `getAutocomplete(query)`

검색어를 입력하면 DCInside 자동완성 결과(JSON)를 반환한다.

**매개변수:**
- `query` (string): 검색어

**반환값:**
- `Promise<object>`: 자동완성 결과 객체

---

#### `search(query, options)`

통합검색을 수행하고 결과를 반환한다.

**매개변수:**
- `query` (string): 검색어
- `options` (object, optional)
  - `sort` ('latest' | 'accuracy', optional): 정렬 기준

**반환값:**
- `Promise<SearchResult>`: 검색 결과 객체 `{ query?, galleries, posts }`

---

#### `mobileLogin(options)`

모바일 로그인 페이지를 통해 인증 쿠키를 획득합니다.

**매개변수:**
- `options` (MobileLoginOptions)
  - `code` (string): 디시인사이드 식별 코드(ID)
  - `password` (string): 비밀번호
  - `keepLoggedIn` (boolean, optional): 자동 로그인 여부 (기본값: `true`)
  - `userAgent` (string, optional): 커스텀 User-Agent
  - `jar` (CookieJar, optional): 외부에서 생성한 쿠키 저장소를 재사용할 때 전달

**반환값:**
- `Promise<MobileLoginResult>`: 성공 여부, 쿠키 목록, `CookieJar`, 리다이렉트 정보 등을 포함한 객체

---

#### `createPost(options)`

모바일 글쓰기 폼을 사용해 게시글을 등록합니다.

**매개변수:**
- `options` (MobileCreatePostOptions)
  - `galleryId` (string): 갤러리 ID (required)
  - `subject` (string): 말머리/제목 (required)
  - `content` (string): 본문 (required)
  - `headText` (string | number, optional): 말머리 코드
  - `nickname` (string, optional): 비로그인 글쓰기용 닉네임
  - `password` (string, optional): 비로그인 글쓰기용 비밀번호
  - `useGallNickname` (boolean, optional): 갤러리 닉네임 사용 여부
  - `jar` (CookieJar, optional): 로그인으로 확보한 쿠키를 전달할 때 사용
  - `userAgent` (string, optional): 커스텀 User-Agent
  - `extraFields` (object, optional): 추가 폼 필드 강제 입력
  - `images` (MobilePostImage[], optional): 모바일 이미지 업로드 엔드포인트에 순서대로 전송해 본문 끝에 삽입할 이미지
    - `data` (Buffer): 이미지 원본 바이트
    - `filename` (string): DCInside에 전달할 파일명
    - `contentType` (string): `image/jpeg`, `image/png` 같은 MIME 타입
  - `signmark` (boolean, optional): `true`일 때만 첨부 이미지에 디시 로고와 작성자 닉네임을 표기 (기본값: `false`)
  - `turnstileToken` (string, optional): 사용자가 브라우저에서 보안 확인을 마치고 받은 토큰

**반환값:**
- `Promise<MobileCreatePostResult>`: 성공 여부, 게시글 번호, 리다이렉트 URL, 업로드된 `imageUrls`, 서버 메시지 등을 담은 객체
- 사전검사에서 거절되면 제출하지 않고 `success: false`, `message`를 반환하며, 보안 확인이 걸린 페이지라면 `challenge`가 포함됩니다.

---

#### `deletePost(options)`

모바일 게시글 삭제 엔드포인트를 호출합니다.

**매개변수:**
- `options` (MobileDeletePostOptions)
  - `galleryId` (string): 갤러리 ID (required)
  - `postId` (string | number): 삭제할 게시글 번호 (required)
  - `jar` (CookieJar, optional): 로그인 쿠키가 담긴 저장소
  - `password` (string, optional): 비로그인 삭제 시 사용하는 비밀번호
  - `userAgent` (string, optional): 커스텀 User-Agent

**반환값:**
- `Promise<MobileDeletePostResult>`: 성공 여부와 서버 메시지를 담은 객체

---

#### `deleteComment(options)`

모바일 댓글 삭제 엔드포인트를 호출합니다.

**매개변수:**
- `options` (MobileDeleteCommentOptions)
  - `galleryId` (string): 갤러리 ID (required)
  - `postId` (string | number): 댓글이 달린 게시글 번호 (required)
  - `commentId` (string | number): 삭제할 댓글 번호 (required)
  - `jar` (CookieJar, optional): 로그인 쿠키가 담긴 저장소
  - `password` (string, optional): 비로그인 댓글 삭제 시 사용하는 비밀번호
  - `userAgent` (string, optional): 커스텀 User-Agent

**반환값:**
- `Promise<MobileDeleteCommentResult>`: 성공 여부와 서버 메시지를 담은 객체

---

#### `recommendBest(options)`

모바일 페이지에서 해당 게시글을 조회해 CSRF 토큰을 얻은 뒤 실시간 베스트 추천(실베추) 엔드포인트로 요청을 전송합니다.

**매개변수:**
- `options` (BestRecommendOptions)
  - `galleryId` (string): 갤러리 ID (required)
  - `postId` (string | number): 추천할 게시글 번호 (required)
  - `jar` (CookieJar, optional): 로그인(세션) 쿠키 저장소
  - `userAgent` (string, optional): 커스텀 User-Agent
  - `proxy` (ProxyConfig, optional): Axios 프록시 설정 객체 또는 `false`

**반환값:**
- `Promise<BestRecommendResult>`
  - `success` (boolean): 성공 여부
  - `message` (string, optional): 서버가 전달한 메시지(예: 이미 추천함 등)
  - `responseStatus` (number): HTTP 상태 코드
  - `raw` (any, optional): 서버 원본 응답 객체

---

#### `bumpPost(options)`

관리자 PC 화면과 같은 계약으로 특정 게시글을 끌어올립니다. `mobileLogin()`에서 받은 해당 갤러리 관리자 `jar`가 필수입니다.

**매개변수:**
- `options` (ManagerBumpOptions)
  - `galleryId` (string): 갤러리 ID (required)
  - `postId` (string | number): 끌어올릴 게시글 번호 (required)
  - `jar` (CookieJar): 관리자 로그인 세션 (required)
  - `galleryType` (`minor` | `mini` | `person`, optional): 기본값 `minor`
  - `userAgent` (string, optional): 커스텀 User-Agent
  - `proxy` (ProxyConfig, optional): Axios 프록시 설정 객체 또는 `false`

**반환값:**
- `Promise<ManagerBumpResult>`: 성공 여부, 서버 메시지, HTTP 상태와 원본 응답

---

#### `getGalleryHeadTexts(options)`

갤러리에서 사용할 수 있는 말머리를 `{ id, name }` 배열로 반환합니다. `jar`는 optional입니다.

#### `changePostHeadText(options)`

관리자 세션으로 특정 게시글의 말머리만 변경합니다. `galleryId`, `postId`, `headTextId`, 관리자 `jar`가 필요합니다. 관리자 권한과 말머리 ID 유효성을 확인한 후 요청합니다.

---

### 유틸리티 함수

#### `delay(ms)`

지정된 시간(밀리초) 동안 실행을 지연시킵니다.

**매개변수:**
- `ms` (number): 지연할 시간(밀리초)

**반환값:**
- `Promise<void>`

---

#### `getRandomUserAgent()`

무작위 User-Agent 문자열을 반환합니다.

**매개변수:**
- 없음

**반환값:**
- `string`: 무작위 User-Agent 문자열




### TypeScript 타입

- `AutocompleteResponse`, `AutocompleteGalleryItem`, `AutocompleteWikiItem`
- `getAutocomplete(query: string): Promise<AutocompleteResponse>`
- `raw.getAutocomplete(query: string): Promise<AutocompleteResponse>`

## TODO

- [x] 게시판 페이지 크롤링
- [x] 게시글 본문 가져오기
- [x] 댓글 가져오기
- [x] 모든 댓글 페이지 수집
- [x] 재시도 메커니즘 추가
- [x] 게시글 이미지 URL 추출
- [x] 검색 기능 지원
- [ ] 이미지 다운로드 기능
- [x] 모바일 로그인/쿠키 수집
- [x] 모바일 게시글 작성/삭제
- [x] 모바일 댓글 삭제
- [ ] 게시글 수정
- [x] 댓글 작성
- [ ] 추천/비추천
- [x] 실시간 베스트 추천(실베추)

## 주의사항

- 디시인사이드의 이용약관을 준수해주세요.
- 과도한 요청은 IP 차단을 유발할 수 있으니 적절한 딜레이(delayMs)를 설정하세요.
- 수집한 데이터는 개인 연구, 분석 등의 비상업적 용도로만 사용해주세요.

## 라이선스

MIT
