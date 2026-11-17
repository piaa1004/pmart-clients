// 제한 검토(라이더 운영) — rider-service `GET /riders/restriction-reviews`, `POST …/{reviewId}/decisions`(OPERATOR_ADMIN·RIDER_OPS, 0.4.0).
// 기본 백오피스(web/backoffice features/riders/RestrictionReviewPage)에서 옮겨 왔다(ADR-0068).
// 컴플레인이 같은 종류로 7일 안 서로 다른 배송 3건 이상이면 시스템이 연다. 자동 제재 없음 — 제한하려면 먼저 계정 제한을 건 뒤 RESTRICTED 로 닫는다.
// 바뀐 점: 컴플레인 상세 화면이 이 앱에 없어 컴플레인 ID 는 글자로, 배송은 배송 상세로 잇는다. 상태 탭은 URL 쿼리(state).
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, Route, Routes, useSearchParams } from 'react-router';

import { request } from '@pmart/web-core';
import { QueryState, toUiState, useCommand } from '@pmart/web-ui';
import { commandParams } from '../../api/command';
import type { components } from '../../api/generated/rider';
import { useApi } from '../../app/ApiContext';
import { CommandFeedback } from '../../shared/Feedback';
import { messages } from '../../shared/messages';
import { label, text, when } from '../../shared/ops';
import { reviewMessages as m } from './messages';

type Review = components['schemas']['RestrictionReview'];
type ReviewState = NonNullable<Review['state']>;
const STATES: readonly ReviewState[] = ['OPEN', 'RESTRICTED', 'DISMISSED'];
const isState = (v: string | null): v is ReviewState => v !== null && (STATES as readonly string[]).includes(v);

function Decide({ review }: { readonly review: Review }) {
  const api = useApi();
  const queryClient = useQueryClient();
  const reviewId = review.reviewId ?? '';
  const [note, setNote] = useState('');
  const decide = useCommand(async (body: { decision: 'RESTRICTED' | 'DISMISSED'; note?: string }, key) => {
    try {
      const closed = await request(
        'POST',
        api.riders.POST('/riders/restriction-reviews/{reviewId}/decisions', { ...commandParams(key, { path: { reviewId } }), body }),
      );
      // 닫힌 검토를 그 자리에 그대로 보인다(다시 읽으면 열린 목록에서 사라져 결과를 못 본다). 다른 목록은 다음에 열 때 새로 읽는다.
      queryClient.setQueriesData<{ items?: Review[] }>({ queryKey: ['riders', 'restriction-reviews'] }, (old) =>
        old ? { ...old, items: (old.items ?? []).map((v) => (v.reviewId === closed.reviewId ? closed : v)) } : old,
      );
      void queryClient.invalidateQueries({ queryKey: ['riders', 'restriction-reviews'], refetchType: 'none' });
      return closed;
    } catch (e) {
      void queryClient.invalidateQueries({ queryKey: ['riders', 'restriction-reviews'] });
      throw e;
    }
  });
  const locked = decide.busy || decide.phase.kind === 'done';
  const run = (decision: 'RESTRICTED' | 'DISMISSED') => void decide.run({ decision, ...(note.trim() ? { note: note.trim() } : {}) });
  return (
    <div className="space-y-1">
      <input className="input input-xs w-full" placeholder={m.noteHint} aria-label={m.note} maxLength={500} value={note} disabled={locked} onChange={(e) => setNote(e.target.value)} />
      <div className="flex flex-wrap gap-1">
        <button type="button" className="btn btn-xs btn-warning" disabled={locked} onClick={() => run('RESTRICTED')}>
          {m.restrict}
        </button>
        <button type="button" className="btn btn-xs" disabled={locked} onClick={() => run('DISMISSED')}>
          {m.dismiss}
        </button>
        {review.riderId && (
          <Link className="btn btn-xs btn-ghost" to={`/riders/${encodeURIComponent(review.riderId)}?tab=restriction`}>
            {m.goRestrict}
          </Link>
        )}
      </div>
      <CommandFeedback command={decide} unknown={{ body: m.unknown }}>
        {(r) => (
          <p role="status" className="text-xs text-success">
            {`${m.closed} ${label(m.state, r.state)}`}
          </p>
        )}
      </CommandFeedback>
    </div>
  );
}

/** 검토 표. 라이더 상세(계정 제한 탭)에서도 쓴다(riderId). */
export function ReviewTable({ state, riderId }: { readonly state: ReviewState; readonly riderId?: string | undefined }) {
  const api = useApi();
  const query = useQuery({
    queryKey: ['riders', 'restriction-reviews', state, riderId ?? ''],
    queryFn: () => request('GET', api.riders.GET('/riders/restriction-reviews', { params: { query: { state, ...(riderId ? { riderId } : {}) } } })),
  });
  return (
    <QueryState state={toUiState(query, (r) => (r.items ?? []).length === 0)} onRetry={() => void query.refetch()} emptyText={m.empty}>
      {(r) => (
        <table className="table table-sm rounded-box bg-base-100">
          <thead>
            <tr>
              <th>{m.rider}</th>
              <th>{m.type}</th>
              <th>{m.openedAt}</th>
              <th>{m.complaints}</th>
              <th>{m.decision}</th>
            </tr>
          </thead>
          <tbody>
            {(r.items ?? []).map((v, i) => (
              // 열린 검토는 행마다 결정 명령 하나 — 상태가 바뀌어도 같은 행으로 남게 reviewId 를 키로 쓴다.
              <tr key={v.reviewId ?? `review-${i}`} data-testid="review-row">
                <td>{v.riderId ? <Link className="link" to={`/riders/${encodeURIComponent(v.riderId)}`}>{v.riderId}</Link> : messages.none}</td>
                <td>{label(m.typeName, v.complaintType)}</td>
                <td>{when(v.openedAt)}</td>
                <td>
                  <ul>
                    {(v.complaints ?? []).map((c, n) => (
                      <li key={c.complaintId ?? `c-${n}`} className="text-xs">
                        <span className="font-mono">{text(c.complaintId)}</span>
                        {' · '}
                        {c.deliveryId ? (
                          <Link className="link" to={`/deliveries/${encodeURIComponent(c.deliveryId)}`}>
                            {c.deliveryId}
                          </Link>
                        ) : (
                          messages.none
                        )}
                        <span className="opacity-60">{` · ${when(c.recordedAt)}`}</span>
                      </li>
                    ))}
                  </ul>
                </td>
                <td className="min-w-56">
                  {v.state === 'OPEN' ? <Decide review={v} /> : `${label(m.state, v.state)} · ${when(v.decidedAt)} · ${text(v.decidedBy)}${v.note ? ` · ${v.note}` : ''}`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </QueryState>
  );
}

function RestrictionReviewPage() {
  const [search, setSearch] = useSearchParams();
  const raw = search.get('state');
  const state: ReviewState = isState(raw) ? raw : 'OPEN';
  return (
    <section className="space-y-4">
      <h1 className="text-xl font-bold">{m.title}</h1>
      <p className="text-sm opacity-70">{m.intro}</p>
      <div role="tablist" className="tabs tabs-box w-fit">
        {STATES.map((s) => (
          <button key={s} type="button" role="tab" aria-selected={state === s} className={`tab ${state === s ? 'tab-active' : ''}`} onClick={() => setSearch({ state: s })}>
            {m.state[s]}
          </button>
        ))}
      </div>
      <ReviewTable state={state} />
    </section>
  );
}

export function RestrictionReviewsMenu({ menuKey }: { readonly menuKey: string }) {
  return (
    <div className="contents" data-menu={menuKey}>
      <Routes>
        <Route index element={<RestrictionReviewPage />} />
      </Routes>
    </div>
  );
}
