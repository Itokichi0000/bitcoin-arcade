import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const serverUrl = `http://127.0.0.1:${process.env.PORT ?? 8787}`;

export default defineConfig(({ command }) => {
  // 本番ビルドの既定はサーバー経由の決済（mock のまま会場に出す事故を防ぐ）。mock でビルドするときは npm run build:mock
  if (command === 'build' && !process.env.VITE_PAY_MODE) process.env.VITE_PAY_MODE = 'server';
  // スマホ向けの公開版（npm run build:web）：管理画面を入れない・別のフォルダに出す。カメラ用モデルは scripts/build-web.mjs が消す
  const web = process.env.VITE_WEB === '1';
  return {
  plugins: [
    {
      // games/ は apps/shell の外なので、新しいゲームフォルダを作っても再起動せずにメニューへ出るよう監視に加える
      name: 'watch-games',
      configureServer(server) {
        server.watcher.add(fileURLToPath(new URL('../../games', import.meta.url)));
      },
    },
  ],
  // カメラの読み取り（packages/camera/src/pose.worker.ts）はモジュール形式の別スレッド
  worker: { format: 'es' },
  server: {
    port: 5173,
    fs: { allow: [repoRoot] }, // games/ と packages/ を読めるように
    proxy: {
      '/api': serverUrl,
      '/ws': { target: serverUrl.replace('http', 'ws'), ws: true },
    },
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 3000, // 会場PCのローカルから読むので大きくても問題ない
    outDir: web ? 'dist-web' : 'dist',
    rollupOptions: {
      input: web
        ? { main: fileURLToPath(new URL('index.html', import.meta.url)) }
        : {
            main: fileURLToPath(new URL('index.html', import.meta.url)),
            admin: fileURLToPath(new URL('admin.html', import.meta.url)),
          },
    },
  },
};
});
