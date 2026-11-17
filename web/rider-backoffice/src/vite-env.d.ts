/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** vite.config.ts 의 define 이 빌드 때 바꿔 넣는다: mock(MSW) | local(실제 API). */
  readonly VITE_PMART_ENV: 'mock' | 'local';
  /** 게이트웨이 API 기준 주소(다른 출처일 때만). 비우면 같은 출처 /api/v1 */
  readonly VITE_PMART_API_BASE?: string;
  /** 카카오 지도 JavaScript 키(위치 모니터링). `.env.local` 등 git 밖 — 없으면 지도 없이 표로만. */
  readonly VITE_KAKAO_JS_KEY?: string;
}
