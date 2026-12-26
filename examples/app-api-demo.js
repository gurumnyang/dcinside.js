// 실행: npm run build && node examples/app-api-demo.js --read
// 검증: node examples/app-api-demo.js --validate (공개 게시물은 만들지 않음)
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const dc = require('../dist/index.js');

const mode = process.argv[2] || '--read';
if (!['--read', '--validate'].includes(mode)) {
  console.error('사용법: node examples/app-api-demo.js [--read|--validate]');
  process.exit(2);
}

const galleryId = process.env.DC_APP_GALLERY || 'programming';
const defaultDirectory = path.join(os.homedir(), '.local/share/dcinside-js-validation');
const credentialsFile = process.env.DC_APP_CREDENTIALS_FILE
  || path.join(defaultDirectory, 'device-credentials.json');

function loadCredentials() {
  if (!fs.existsSync(credentialsFile)) return undefined;
  const credentials = JSON.parse(fs.readFileSync(credentialsFile, 'utf8'));
  if (typeof credentials.clientToken !== 'string' || !credentials.clientToken) {
    throw new Error('기기 인증 파일에 clientToken이 없습니다.');
  }
  return credentials;
}

function saveCredentials(app) {
  const credentials = app.exportCredentials();
  if (!credentials) return;
  const directory = path.dirname(credentialsFile);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (!process.env.DC_APP_CREDENTIALS_FILE) fs.chmodSync(defaultDirectory, 0o700);
  if (fs.existsSync(credentialsFile)) fs.chmodSync(credentialsFile, 0o600);
  fs.writeFileSync(credentialsFile, JSON.stringify(credentials, null, 2), { mode: 0o600 });
  fs.chmodSync(credentialsFile, 0o600);
}

async function main() {
  const app = dc.createAppClient({ credentials: loadCredentials() });
  try {
    if (mode === '--read') {
      const list = await app.getPostList({ galleryId, page: 1 });
      const postNo = process.env.DC_APP_POST_NO || list[0]?.id;
      const post = postNo ? await app.getPost({ galleryId, postNo }) : null;
      console.log(JSON.stringify({
        galleryId,
        listCount: list.length,
        postNo: post?.postNo || null,
        title: post?.title || null,
        commentCount: post?.commentCount ?? null,
      }, null, 2));
      return;
    }

    const nickname = process.env.DC_APP_NICKNAME || '앱API데모';
    const password = process.env.DC_APP_PASSWORD || randomBytes(16).toString('hex');
    app.useAnonymous(nickname, password);
    const marker = Date.now().toString(36);
    const result = await app.createPost({
      galleryId,
      subject: `앱 API 형식 검증 ${marker}`,
      content: `게시하지 않는 validate 요청입니다. ${marker}`,
      validateOnly: true,
    });
    console.log(JSON.stringify({ success: result.success, status: result.responseStatus, message: result.message || null }));
    if (!result.success) process.exitCode = 1;
  } finally {
    saveCredentials(app);
  }
}

main().catch(error => {
  console.error(`${error.name}: ${error.message}`);
  process.exitCode = 1;
});
