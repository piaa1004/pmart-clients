// 라이더 대시보드 — 있는 API 만 모아 보인다. 카드마다 출처를 적고, 못 읽은 카드는 0 이 아니라 "불러오지 못함"(조회 실패 ≠ 0).
// - 라이더 수: rider `GET /riders/stats`(0.9.0 — 백엔드 PR, 배포 전이면 404 → "서버 배포 전")
// - 진행 중 배송: bff `GET /views/live-delivery`(끝나지 않은 배송, 50건 넘으면 "50+")
// - 처리 대기 도움요청: execution `GET /delivery-help-requests?state=OPEN`, 기한 넘긴 접수 건: case `GET /cases?overdue=true`
// - 센터를 고르면: tracking `GET /rider-locations`(운행 중·배송 중·위치 끊김 — 서버 stale 기준)
// - 승인 대기: 정책상 없음(가입 즉시 자동 승인 — 백엔드 rider 0.9.0 signupStatus 설명) → "해당 없음"
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { Link } from 'react-router';

import { ProblemFailure, request } from '@pmart/web-core';
import { formatSeoul } from '@pmart/web-ui';
import { useApi } from '../../app/ApiContext';
import { messages as common } from '../../shared/messages';
import { CenterSelect, useCenterParam } from '../control/centers';
import { isDelivering, toneOf, useRiderLocations } from '../control/ControlPage';
import { dashboardMessages as m } from '../control/messages';

const PAGE = 50;
const REFRESH_MS = 60_000;
const none = common.none;

type CardValue = { readonly value: ReactNode; readonly note?: string } | 'loading' | 'failed' | 'notDeployed';

function fromQuery<T>(q: UseQueryResult<T>, pick: (d: T) => { value: ReactNode; note?: string }): CardValue {
  if (q.isPending) return 'loading';
  if (q.isError) return q.error instanceof ProblemFailure && q.error.problem.status === 404 ? 'notDeployed' : 'failed';
  return pick(q.data);
}

function Card({ title, source, v, testId }: { readonly title: string; readonly source: string; readonly v: CardValue; readonly testId: string }) {
  return (
    <div className="stat rounded-box bg-base-100 shadow-sm" data-testid={testId}>
      <div className="stat-title">{title}</div>
      <div className="stat-value text-2xl">
        {v === 'loading' ? (
          <span className="loading loading-dots loading-sm" />
        ) : v === 'failed' ? (
          <span className="text-base text-error" data-state="error">
            {m.failed}
          </span>
        ) : v === 'notDeployed' ? (
          <span className="text-base opacity-70" data-state="not-deployed">
            {m.notDeployed}
          </span>
        ) : (
          v.value
        )}
      </div>
      <div className="stat-desc whitespace-normal">
        {typeof v === 'object' && v.note ? `${v.note} · ` : ''}
        {m.source(source)}
      </div>
    </div>
  );
}

const countWithMore = (n: number, more: boolean) => (more ? m.more(n) : n);

export function DashboardMenu({ menuKey }: { readonly menuKey: string }) {
  const api = useApi();
  const [mfcId, setMfcId] = useCenterParam();
  const stats = useQuery({
    queryKey: ['rider-stats', mfcId],
    refetchInterval: REFRESH_MS,
    queryFn: () => request('GET', api.riders.GET('/riders/stats', { params: { query: mfcId ? { mfcId } : {} } })),
  });
  const live = useQuery({
    queryKey: ['live-delivery-count', mfcId],
    refetchInterval: REFRESH_MS,
    queryFn: () => request('GET', api.bff.GET('/views/live-delivery', { params: { query: { size: PAGE, ...(mfcId ? { mfcId } : {}) } } })),
  });
  const help = useQuery({
    queryKey: ['help-open', mfcId],
    refetchInterval: REFRESH_MS,
    queryFn: () => request('GET', api.execution.GET('/delivery-help-requests', { params: { query: { state: 'OPEN', size: PAGE, ...(mfcId ? { mfcId } : {}) } } })),
  });
  const overdue = useQuery({
    queryKey: ['cases-overdue'],
    refetchInterval: REFRESH_MS,
    queryFn: () => request('GET', api.cases.GET('/cases', { params: { query: { overdue: true, size: PAGE } } })),
  });
  const locations = useRiderLocations(mfcId);
  const refreshAll = () => {
    void stats.refetch();
    void live.refetch();
    void help.refetch();
    void overdue.refetch();
    if (mfcId) void locations.refetch();
  };

  const restricted = (k: 'DISPATCH_RESTRICTED' | 'SUSPENDED' | 'TERMINATED') => fromQuery(stats, (s) => ({ value: s.byRestriction[k] }));
  const loc = locations.data?.items ?? [];

  return (
    <section className="space-y-5" data-menu={menuKey}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">{m.title}</h1>
          <p className="text-sm opacity-70">{m.intro}</p>
        </div>
        <div className="flex items-end gap-2">
          <CenterSelect value={mfcId} onChange={setMfcId} />
          <button type="button" className="btn btn-sm" onClick={refreshAll}>
            {m.refresh}
          </button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Card testId="card-total" title={m.cards.total} source="rider /riders/stats" v={fromQuery(stats, (s) => ({ value: s.total, note: m.asOf(formatSeoul(s.asOf)) }))} />
        <Card testId="card-on-duty" title={m.cards.onDuty} source="rider /riders/stats" v={fromQuery(stats, (s) => ({ value: s.onDuty }))} />
        <Card testId="card-accepting" title={m.cards.acceptingNew} source="rider /riders/stats" v={fromQuery(stats, (s) => ({ value: s.onDutyAcceptingNew }))} />
        <Card testId="card-joined-today" title={m.cards.joinedToday} source="rider /riders/stats" v={fromQuery(stats, (s) => ({ value: s.joinedToday }))} />
        {(['DISPATCH_RESTRICTED', 'SUSPENDED', 'TERMINATED'] as const).map((k) => (
          <Card key={k} testId={`card-${k}`} title={`${m.cards.restricted} · ${m.cards.restriction[k]}`} source="rider /riders/stats" v={restricted(k)} />
        ))}
        <Card testId="card-pending-signup" title={m.cards.pendingSignup} source="rider signupStatus" v={{ value: none, note: m.cards.pendingSignupNote }} />
        <Card
          testId="card-active-deliveries"
          title={m.cards.activeDeliveries}
          source="bff /views/live-delivery"
          v={fromQuery(live, (d) => ({ value: countWithMore((d.items ?? []).length, !!d.truncated) }))}
        />
        <Card
          testId="card-open-help"
          title={m.cards.openHelp}
          source="execution /delivery-help-requests"
          v={fromQuery(help, (d) => ({ value: countWithMore((d.items ?? []).length, !!d.page?.nextCursor) }))}
        />
        <Card
          testId="card-overdue-cases"
          title={m.cards.overdueCases}
          source="case /cases?overdue=true"
          v={fromQuery(overdue, (d) => ({ value: countWithMore((d.items ?? []).length, !!d.page?.nextCursor) }))}
        />
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        {!mfcId ? (
          <p role="status" className="alert text-sm sm:col-span-3">
            {m.needCenter}
          </p>
        ) : (
          <>
            <Card testId="card-center-riders" title={m.cards.centerRiders} source="tracking /rider-locations" v={fromQuery(locations, (d) => ({ value: d.items.length }))} />
            <Card testId="card-center-delivering" title={m.cards.centerDelivering} source="tracking /rider-locations" v={fromQuery(locations, (d) => ({ value: d.items.filter(isDelivering).length }))} />
            <Card testId="card-center-stale" title={m.cards.centerStale} source="tracking /rider-locations" v={fromQuery(locations, (d) => ({ value: d.items.filter((r) => toneOf(r) !== 'ok').length }))} />
          </>
        )}
      </div>

      <div className="space-y-2">
        <h2 className="font-bold">{m.alerts.title}</h2>
        <div className="grid gap-3 lg:grid-cols-3">
          <AlertList
            title={m.alerts.stale}
            link={{ to: `/control${mfcId ? `?mfcId=${encodeURIComponent(mfcId)}&filter=stale` : ''}`, label: m.alerts.goControl }}
            items={mfcId && locations.data ? loc.filter((r) => toneOf(r) !== 'ok').slice(0, 5).map((r) => ({ key: r.riderId, text: `${r.nameMasked ?? r.riderId} · ${r.riderId}`, to: `/riders/${encodeURIComponent(r.riderId)}` })) : null}
            failed={locations.isError}
            empty={mfcId ? m.alerts.none : m.needCenter}
          />
          <AlertList
            title={m.alerts.help}
            link={{ to: '/help-requests', label: m.alerts.goHelp }}
            items={help.data ? (help.data.items ?? []).slice(0, 5).map((h) => ({ key: `${h.deliveryId}-${h.requestId}`, text: `${h.category ?? none} · ${h.createdAt ? formatSeoul(h.createdAt) : none}`, to: `/help-requests/${encodeURIComponent(h.deliveryId ?? '')}/${encodeURIComponent(h.requestId ?? '')}` })) : null}
            failed={help.isError}
            empty={m.alerts.none}
          />
          <AlertList
            title={m.alerts.overdue}
            link={{ to: '/cases?overdue=true', label: m.alerts.goCases }}
            items={overdue.data ? (overdue.data.items ?? []).slice(0, 5).map((c) => ({ key: c.caseId ?? '', text: `${c.priority ?? ''} ${c.summary ?? c.kind ?? none}`, to: `/cases/${encodeURIComponent(c.caseId ?? '')}` })) : null}
            failed={overdue.isError}
            empty={m.alerts.none}
          />
        </div>
      </div>
    </section>
  );
}

function AlertList({
  title,
  link,
  items,
  failed,
  empty,
}: {
  readonly title: string;
  readonly link: { readonly to: string; readonly label: string };
  readonly items: ReadonlyArray<{ readonly key: string; readonly text: string; readonly to: string }> | null;
  readonly failed: boolean;
  readonly empty: string;
}) {
  return (
    <div className="rounded-box bg-base-100 p-4 text-sm shadow-sm" data-testid="alert-list">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="font-semibold">{title}</h3>
        <Link className="link text-xs" to={link.to}>
          {link.label}
        </Link>
      </div>
      {failed ? (
        <p className="text-error">{m.failed}</p>
      ) : items === null ? (
        <p className="opacity-70">{empty === m.needCenter ? empty : <span className="loading loading-dots loading-xs" />}</p>
      ) : items.length === 0 ? (
        <p className="opacity-70">{empty}</p>
      ) : (
        <ul className="space-y-1">
          {items.map((i) => (
            <li key={i.key}>
              <Link className="link" to={i.to}>
                {i.text}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
