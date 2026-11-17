// 가입 승인(라이더 운영). 사용자 결정(백엔드 rider 0.9.0, 아직 합치기 전): "승인 화면은 만들고, 일단은 바로 승인되게, 정책은 나중에" —
// 지금은 가입하면 늘 APPROVED(signupDecidedBy = AUTO). 승인·거절 API 와 가입 상태 거르기 파라미터가 계약에 없다 →
// 버튼·거르기를 만들지 않고, 최근 가입 라이더를 `GET /riders?sort=JOINED_DESC` 로 보여 준다(쪽 = URL `page`).
// signupStatus 가 응답에 없으면(예전 서버) "—" — 승인으로 지어내지 않는다. 승인 주체(signupDecidedBy)는 상세 응답에만 있어 라이더 상세에서 본다.
import { useQuery } from '@tanstack/react-query';
import { Link, Route, Routes, useSearchParams } from 'react-router';

import { request } from '@pmart/web-core';
import { QueryState, toUiState } from '@pmart/web-ui';
import { useApi } from '../../app/ApiContext';
import { label, text, when } from '../../shared/ops';
import { riderMessages } from '../riders/messages';
import { Pager, RestrictionBadge, SignupBadge } from '../riders/RiderPages';
import { signupMessages as m } from './messages';

const PAGE_SIZE = 20;

function SignupListPage() {
  const api = useApi();
  const [params, setParams] = useSearchParams();
  const page = Math.max(0, Number(params.get('page') ?? 0) || 0);
  const query = useQuery({
    queryKey: ['riders', 'list', 'signups', page],
    queryFn: () => request('GET', api.riders.GET('/riders', { params: { query: { sort: 'JOINED_DESC', page, size: PAGE_SIZE } } })),
  });
  return (
    <section className="space-y-4">
      <h1 className="text-xl font-bold">{m.title}</h1>
      <p className="text-sm opacity-70">{m.intro}</p>
      <p role="note" className="alert alert-info alert-soft text-sm" data-testid="signup-policy-note">
        {m.policyNote}
      </p>
      <QueryState state={toUiState(query, (r) => (r.items ?? []).length === 0)} onRetry={() => void query.refetch()} emptyText={m.empty}>
        {(r) => (
          <>
            <div className="overflow-x-auto">
              <table className="table table-sm rounded-box bg-base-100">
                <thead>
                  <tr>
                    <th>{m.col.joinedAt}</th>
                    <th>{m.col.riderId}</th>
                    <th>{m.col.name}</th>
                    <th>{m.col.vehicle}</th>
                    <th>{m.col.mfc}</th>
                    <th>{m.col.restriction}</th>
                    <th>{m.col.signupStatus}</th>
                  </tr>
                </thead>
                <tbody>
                  {(r.items ?? []).map((x, i) => (
                    <tr key={x.riderId ?? `s-${i}`} data-testid="signup-row">
                      <td>{when(x.joinedAt)}</td>
                      <td>
                        {x.riderId ? (
                          <Link className="link font-mono" to={`/riders/${encodeURIComponent(x.riderId)}`}>
                            {x.riderId}
                          </Link>
                        ) : (
                          text(x.riderId)
                        )}
                      </td>
                      <td>{text(x.nameMasked)}</td>
                      <td>{label(riderMessages.vehicleName, x.vehicleType)}</td>
                      <td>{text(x.operatingMfcId)}</td>
                      <td>
                        <RestrictionBadge value={x.restriction} />
                      </td>
                      <td>
                        <SignupBadge value={x.signupStatus} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager page={page} hasNext={r.hasNext === true} onGo={(p) => setParams(p > 0 ? { page: String(p) } : {})} />
          </>
        )}
      </QueryState>
    </section>
  );
}

export function SignupsMenu({ menuKey }: { readonly menuKey: string }) {
  return (
    <div className="contents" data-menu={menuKey}>
      <Routes>
        <Route index element={<SignupListPage />} />
      </Routes>
    </div>
  );
}
