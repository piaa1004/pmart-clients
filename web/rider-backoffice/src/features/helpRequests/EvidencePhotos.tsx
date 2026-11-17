// 도움요청 증빙 사진 — `GET /deliveries/{deliveryId}/evidence-photos/{photoRef}`(execution 0.20.0, 원본 이미지, Cache-Control no-store).
// 토큰이 필요해 <img src> 로 바로 못 쓴다 — 토큰을 붙여 받아 blob → object URL, 화면을 떠나면 해제한다(캐시에 두지 않는다).
// 못 보는 사진 404·저장소 장애 503 은 "불러오지 못함"(빈칸·성공으로 보이지 않게). 사진 내용·URL 은 로그에 남기지 않는다.
// 기본 백오피스 InquiryPhotos(문의 사진)와 같은 모양.
import { useEffect, useState } from 'react';

import { request } from '@pmart/web-core';
import { useApi } from '../../app/ApiContext';
import { helpMessages } from './messages';

const m = helpMessages.photos;

type Loaded = { readonly kind: 'loading' } | { readonly kind: 'ready'; readonly url: string } | { readonly kind: 'error' };

/** 사진 한 장을 받아 object URL 로. 언마운트·다시 받기 때 해제한다. */
function usePhotoUrl(deliveryId: string, photoRef: string): readonly [Loaded, () => void] {
  const api = useApi();
  const [attempt, setAttempt] = useState(0);
  /** 받은 결과 — 어느 시도의 것인지 같이 둔다(다시 받는 중에는 "불러오는 중") */
  const [result, setResult] = useState<{ readonly attempt: number; readonly loaded: Loaded } | null>(null);
  useEffect(() => {
    let url: string | undefined;
    let alive = true;
    request(
      'GET',
      api.execution.GET('/deliveries/{deliveryId}/evidence-photos/{photoRef}', { params: { path: { deliveryId, photoRef } }, parseAs: 'blob' }),
    ).then(
      (blob) => {
        if (!alive) return;
        url = URL.createObjectURL(blob);
        setResult({ attempt, loaded: { kind: 'ready', url } });
      },
      () => {
        if (alive) setResult({ attempt, loaded: { kind: 'error' } });
      },
    );
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [api, deliveryId, photoRef, attempt]);
  const state: Loaded = result?.attempt === attempt ? result.loaded : { kind: 'loading' };
  return [state, () => setAttempt((n) => n + 1)] as const;
}

function Photo({ deliveryId, photoRef, index }: { readonly deliveryId: string; readonly photoRef: string; readonly index: number }) {
  const [state, retry] = usePhotoUrl(deliveryId, photoRef);
  const [big, setBig] = useState(false);
  if (state.kind === 'loading') return <span className="loading loading-spinner loading-sm" />;
  if (state.kind === 'error')
    return (
      <span className="flex flex-col items-start gap-1 text-xs text-error" data-testid="evidence-photo-error">
        {m.unavailable}
        <button type="button" className="btn btn-ghost btn-xs" onClick={retry}>
          {m.retry}
        </button>
      </span>
    );
  if (big)
    return (
      <figure className="space-y-2 rounded-box bg-base-200 p-3" data-testid="evidence-photo-large">
        <img src={state.url} alt={m.alt(index + 1)} className="max-h-[70vh] max-w-full object-contain" />
        <figcaption className="flex items-center gap-2 text-xs opacity-70">
          {m.alt(index + 1)}
          <button type="button" className="btn btn-ghost btn-xs" onClick={() => setBig(false)}>
            {m.close}
          </button>
        </figcaption>
      </figure>
    );
  return (
    <button type="button" className="rounded-box border border-base-300" aria-label={m.open(index + 1)} onClick={() => setBig(true)}>
      <img src={state.url} alt={m.alt(index + 1)} className="h-24 w-24 rounded-box object-cover" />
    </button>
  );
}

export function EvidencePhotos({ deliveryId, refs }: { readonly deliveryId: string; readonly refs: readonly string[] }) {
  return (
    <section className="space-y-2" aria-label={m.title(refs.length)}>
      <h2 className="font-bold">{m.title(refs.length)}</h2>
      {refs.length === 0 ? (
        <p className="text-sm opacity-70">{m.none}</p>
      ) : (
        <ul className="flex flex-wrap gap-2">
          {refs.map((ref, i) => (
            <li key={ref} data-testid="evidence-photo">
              <Photo deliveryId={deliveryId} photoRef={ref} index={i} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
