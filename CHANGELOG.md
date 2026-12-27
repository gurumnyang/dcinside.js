# Changelog

모든 눈에 띄는 변경 사항은 이 파일에 기록합니다.

## [Unreleased]

## [1.16.0] - 2026-12-28
- `createAppClient()`와 `AppApiClient`로 안드로이드 앱 API를 사용할 수 있습니다. 글 목록·본문·원본 HTML 조회, 댓글 페이지 조회, 로그인, 글과 댓글 작성·삭제를 지원합니다. 계정 로그인과 계정 명의 쓰기는 모의 응답으로 검증했습니다.
- 앱 API는 HTTP/2 연결을 재사용하며, 연결 협상이 멈추거나 서버가 연결 종료를 알리면 다음 요청에 새 연결을 사용합니다.
- 앱 타입은 `@gurumnyang/dcinside.js/types`에서 가져올 수 있습니다. Node.js 지원 범위는 `^20.19.0 || >=22.12.0`입니다.
- 소스 저장소에서 `npm run tui:app`으로 앱 터미널 브라우저를 실행할 수 있습니다.
- fix: `getPost()`/`getPosts()`가 최신 댓글 100개만 반환하던 문제 수정 (나머지 페이지를 이어서 수집, 일부 실패 시 `comments.incomplete: true`)
- fix: `deleteComment()`가 `{ "result": false }` 응답을 성공으로 반환하던 문제 수정
- fix: `createPost()`가 사전검사(`w_filter`) 거절을 무시하고 제출하던 문제 수정
- fix: 403/404 등 재시도해도 소용없는 4xx 응답은 즉시 실패 처리 (Cloudflare 확인 페이지 403은 계속 재시도)
- fix: `retryCount: 0`이 무시되고 POST 요청에 `retryCount`가 적용되지 않던 문제 수정
- feat: Turnstile 보안 확인 감지(`challenge`) 및 `turnstileToken` 옵션 추가 (`createPost`, `createComment`)

## [1.15.1] - 2026-07-27
- fix: 체크하지 않은 이미지 서명 필드가 자동 전송되던 문제 수정
- feat: `createPost()`에 기본값 `false`인 `signmark` 옵션 추가

## [1.13.0] - 2026-07-17
- feat: 모바일 게시글 작성 시 `images` 배열로 이미지 파일 첨부 지원
- validate: 이미지 Buffer, 파일명, `image/*` MIME 타입 검증
- security: multipart 파일명 개행 차단 및 `axios`, `form-data` 패치 버전 상향
- fix: 이미지를 별도 업로드한 뒤 반환된 CDN URL을 본문에 삽입하도록 실제 모바일 작성 흐름 반영
- fix: `location.href = ...` 형식의 등록 응답에서도 게시글 번호 추출

## [1.12.0] - 2026-03-22
- feat: `proxy` 옵션 추가
  - `getPostList`, `getPost`, `getPosts`, `search`, `getAutocomplete`
  - `mobileLogin`, `createPost`, `deletePost`, `createComment`, `deleteComment`
- fix: TypeScript 선언에서 raw scraper 시그니처와 `jar`/`proxy` 옵션 누락 보정
- fix: `node run`이 로컬 개발 환경에서도 CLI를 정상 해석하도록 실행 경로 보강

## [1.10.0] - 2025-10-28
- feat: 실시간 베스트 추천(실베추) 공개 API 추가
  - `dc.recommendBest({ galleryId, postId, jar?, userAgent?, proxy? })`
  - 프록시 설정(`AxiosProxyConfig | false`) 지원
  - CSRF 토큰 자동 추출 및 응답 정규화(`success`, `message`, `responseStatus`, `raw`)
- docs: README에 실베추 사용법 및 API 레퍼런스 추가

## [1.9.0]
- 릴리스 태그 정리 (내부)
