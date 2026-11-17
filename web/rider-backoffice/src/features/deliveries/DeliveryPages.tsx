// 배송·배차 현황 — 라이더 운영(RIDER_OPS)·운영 관리자.
// - 찾기: delivery-execution `GET /deliveries`(주문 ID·주문번호 8자리·라이더 ID 완전 일치, 상태·종류, 정렬, cursor). 개인정보 없음. 필터·쪽은 주소 쿼리에 둔다.
// - 상세: 수행 `GET /deliveries/{id}`(execution) + 배차 `GET /deliveries/{id}/dispatch`(dispatch — 시도·제안·배정) + 도착 예정 `GET /deliveries/{id}/eta`(tracking)
//   — 서로 다른 서비스의 값이라 따로 읽고 따로 보인다(하나가 실패해도 나머지는 보인다).
// - 조치(DeliveryActions): 전달 실패 확정·반려, 배차 취소(기본 백오피스에서 옮김 — ADR-0068), 운영자 상태 정정(execution 0.17.0).
//   메뉴·버튼 숨김은 편의 — 판정은 서버(403·409·422).
import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, Route, Routes, useParams, useSearchParams } from 'react-router';

import { request } from '@pmart/web-core';
import { formatSeoul, QueryState, toUiState } from '@pmart/web-ui';
import type { components } from '../../api/generated/delivery-execution';
import type { components as TrackingC } from '../../api/generated/delivery-tracking';
import { useApi } from '../../app/ApiContext';
import { hasRiderAppRole } from '../../app/nav';
import { useSession } from '../../app/SessionContext';
import { messages } from '../../shared/messages';
import { CancellationForm, correctionTargetOf, FailureDecisionForm, StatusCorrectionForm, StickyWhen } from './DeliveryActions';
import { deliveryMessages as m } from './messages';

const n = messages.names;
const none = messages.none;
const name = (map: Readonly<Record<string, string>>, v: string | null | undefined) => (v ? (map[v] ?? v) : none);
const when = (iso: string | null | undefined) => (iso ? formatSeoul(iso) : none);

type ExecutionState = components['schemas']['ExecutionState'];
type EtaLeg = TrackingC['schemas']['EtaLeg'];
const STATES = Object.keys(n.executionState) as ExecutionState[];
const TYPES = ['FORWARD', 'RETURN', 'RESHIPMENT'] as const;
type DeliveryType = (typeof TYPES)[number];
const PAGE_SIZE = 20;
/** 계약 pattern `^[0-9]{8}$` */
const ORDER_NUMBER = /^\d{8}$/;

export function DeliveriesMenu() {
  return (
    <Routes>
      <Route index element={<DeliverySearchPage />} />
      <Route path=":deliveryId" element={<DeliveryDetailPage />} />
    </Routes>
  );
}

type Filters = { orderId: string; orderNumber: string; riderId: string; state: string; type: string; oldest: boolean; cursor: string };

function DeliverySearchPage() {
  const api = useApi();
  const [params, setParams] = useSearchParams();
  const orderId = params.get('orderId') ?? '';
  const rawOrderNumber = params.get('orderNumber') ?? '';
  const orderNumber = ORDER_NUMBER.test(rawOrderNumber) ? rawOrderNumber : '';
  const riderId = params.get('riderId') ?? '';
  const rawState = params.get('state') ?? '';
  const state = (STATES as readonly string[]).includes(rawState) ? (rawState as ExecutionState) : undefined;
  const rawType = params.get('type') ?? '';
  const type = (TYPES as readonly string[]).includes(rawType) ? (rawType as DeliveryType) : undefined;
  const oldest = params.get('sort') === 'OLDEST';
  const cursor = params.get('cursor') ?? '';
  const [draft, setDraft] = useState({ orderId, orderNumber, riderId });
  const draftNumber = draft.orderNumber.trim();
  const numberInvalid = draftNumber !== '' && !ORDER_NUMBER.test(draftNumber);

  const set = (next: Partial<Filters>) => {
    const v: Filters = { orderId, orderNumber, riderId, state: state ?? '', type: type ?? '', oldest, cursor: '', ...next };
    setParams({
      ...(v.orderId ? { orderId: v.orderId } : {}),
      ...(v.orderNumber ? { orderNumber: v.orderNumber } : {}),
      ...(v.riderId ? { riderId: v.riderId } : {}),
      ...(v.state ? { state: v.state } : {}),
      ...(v.type ? { type: v.type } : {}),
      ...(v.oldest ? { sort: 'OLDEST' } : {}),
      ...(v.cursor ? { cursor: v.cursor } : {}),
    });
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (numberInvalid) return;
    set({ orderId: draft.orderId.trim(), orderNumber: draftNumber, riderId: draft.riderId.trim() });
  };

  const query = useQuery({
    queryKey: ['deliveries', orderId, orderNumber, riderId, state, type, oldest, cursor],
    queryFn: () =>
      request(
        'GET',
        api.execution.GET('/deliveries', {
          params: {
            query: {
              size: PAGE_SIZE,
              ...(orderId ? { orderId } : {}),
              ...(orderNumber ? { orderNumber } : {}),
              ...(riderId ? { riderId } : {}),
              ...(state ? { state } : {}),
              ...(type ? { type } : {}),
              ...(oldest ? { sort: 'OLDEST' as const } : {}),
              ...(cursor ? { cursor } : {}),
            },
          },
        }),
      ),
  });

  return (
    <section className="space-y-4">
      <h1 className="text-xl font-bold">{m.title}</h1>
      <p className="text-sm opacity-70">{m.intro}</p>
      <form className="flex flex-wrap items-end gap-3 rounded-box bg-base-100 p-3 text-sm" onSubmit={submit}>
        <label className="flex flex-col gap-1">
          {m.orderId}
          <input className="input input-sm w-44" value={draft.orderId} maxLength={64} onChange={(e) => setDraft({ ...draft, orderId: e.target.value })} />
        </label>
        <label className="flex flex-col gap-1">
          {m.orderNumber}
          <input
            className={`input input-sm w-32 ${numberInvalid ? 'input-error' : ''}`}
            value={draft.orderNumber}
            inputMode="numeric"
            maxLength={8}
            aria-invalid={numberInvalid}
            title={m.orderNumberHint}
            onChange={(e) => setDraft({ ...draft, orderNumber: e.target.value })}
          />
        </label>
        <label className="flex flex-col gap-1">
          {m.riderId}
          <input className="input input-sm w-44" value={draft.riderId} maxLength={64} onChange={(e) => setDraft({ ...draft, riderId: e.target.value })} />
        </label>
        <button type="submit" className="btn btn-sm btn-primary" disabled={numberInvalid}>
          {m.search}
        </button>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            setDraft({ orderId: '', orderNumber: '', riderId: '' });
            setParams({});
          }}
        >
          {m.reset}
        </button>
        <label className="flex flex-col gap-1">
          {m.state}
          <select className="select select-sm w-40" value={state ?? ''} onChange={(e) => set({ state: e.target.value })}>
            <option value="">{m.allStates}</option>
            {STATES.map((s) => (
              <option key={s} value={s}>
                {name(n.executionState, s)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          {m.type}
          <select className="select select-sm w-32" value={type ?? ''} onChange={(e) => set({ type: e.target.value })}>
            <option value="">{m.allTypes}</option>
            {TYPES.map((t) => (
              <option key={t} value={t}>
                {name(n.deliveryType, t)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          {m.sort}
          <select className="select select-sm w-36" value={oldest ? 'OLDEST' : 'NEWEST'} onChange={(e) => set({ oldest: e.target.value === 'OLDEST' })}>
            <option value="NEWEST">{m.newest}</option>
            <option value="OLDEST">{m.oldest}</option>
          </select>
        </label>
        <button type="button" className="btn btn-sm btn-outline" onClick={() => set({ state: 'FAILURE_REPORTED', oldest: true })}>
          {m.failureQueue}
        </button>
      </form>
      <p className={`text-xs ${numberInvalid ? 'text-error' : 'opacity-60'}`}>{numberInvalid ? m.orderNumberInvalid : m.orderNumberHint}</p>
      <QueryState state={toUiState(query, (r) => (r.items ?? []).length === 0)} onRetry={() => void query.refetch()} emptyText={m.empty}>
        {(r) => {
          const nextCursor = r.page?.nextCursor ?? null;
          return (
            <div className="space-y-3">
              <div className="overflow-x-auto">
                <table className="table table-sm rounded-box bg-base-100">
                  <thead>
                    <tr>
                      <th>{m.col.delivery}</th>
                      <th>{m.col.order}</th>
                      <th>{m.col.type}</th>
                      <th>{m.col.state}</th>
                      <th>{m.col.rider}</th>
                      <th>{m.col.mfc}</th>
                      <th>{m.col.createdAt}</th>
                      <th>{m.col.completedAt}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(r.items ?? []).map((d, i) => (
                      <tr key={d.deliveryId ?? `d-${i}`} data-testid="delivery-row">
                        <td className="font-mono">
                          <Link className="link" to={`/deliveries/${encodeURIComponent(d.deliveryId ?? '')}`}>
                            {d.deliveryId ?? none}
                          </Link>
                        </td>
                        <td className="font-mono">{d.orderId ?? none}</td>
                        <td>{name(n.deliveryType, d.type)}</td>
                        <td>
                          {name(n.executionState, d.state)}
                          {d.resumeRequestedAt && <span className="badge badge-warning badge-sm ml-1">{m.resumeRequested}</span>}
                        </td>
                        <td className="font-mono">{d.riderId ?? <span className="opacity-70">{m.noRider}</span>}</td>
                        <td className="font-mono">{d.mfcId ?? none}</td>
                        <td>{when(d.createdAt)}</td>
                        <td>{when(d.completedAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {(cursor || nextCursor) && (
                <div className="flex gap-2">
                  {cursor && (
                    <button type="button" className="btn btn-sm" onClick={() => set({})}>
                      {m.first}
                    </button>
                  )}
                  {nextCursor && (
                    <button type="button" className="btn btn-sm" onClick={() => set({ cursor: nextCursor })}>
                      {m.next}
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        }}
      </QueryState>
    </section>
  );
}

const Row = ({ k, children, mono = false }: { readonly k: string; readonly children: ReactNode; readonly mono?: boolean }) => (
  <>
    <dt className="opacity-70">{k}</dt>
    <dd className={mono ? 'font-mono break-words' : 'break-words'}>{children}</dd>
  </>
);
const DL = 'grid grid-cols-[8rem_1fr] gap-x-4 gap-y-1 rounded-box bg-base-100 p-4 text-sm';

function DeliveryDetailPage() {
  const { deliveryId = '' } = useParams();
  const { session } = useSession();
  const canOperate = hasRiderAppRole(session?.roles ?? []);
  return (
    <section className="max-w-6xl space-y-4">
      <Link className="link text-sm" to="/deliveries">
        {m.back}
      </Link>
      <h1 className="text-xl font-bold">{m.detailTitle(deliveryId)}</h1>
      {!canOperate && (
        <p role="note" className="alert alert-info text-sm">
          {m.noActionRole}
        </p>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <ExecutionPanel deliveryId={deliveryId} canOperate={canOperate} />
        <div className="space-y-4">
          <DispatchPanel deliveryId={deliveryId} canOperate={canOperate} />
          <EtaPanel deliveryId={deliveryId} />
        </div>
      </div>
    </section>
  );
}

function ExecutionPanel({ deliveryId, canOperate }: { readonly deliveryId: string; readonly canOperate: boolean }) {
  const api = useApi();
  const execution = useQuery({
    queryKey: ['delivery', deliveryId, 'execution'],
    queryFn: () => request('GET', api.execution.GET('/deliveries/{deliveryId}', { params: { path: { deliveryId } } })),
  });
  return (
    <div className="space-y-2">
      <h2 className="font-bold">{m.execution}</h2>
      <QueryState state={toUiState(execution)} onRetry={() => void execution.refetch()}>
        {(d) => {
          const target = correctionTargetOf(d);
          return (
            <div className="space-y-3">
              <dl className={DL} data-testid="execution-detail">
                <Row k={m.col.state}>{name(n.executionState, d.state)}</Row>
                <Row k={m.col.type}>{name(n.deliveryType, d.type)}</Row>
                <Row k={m.purpose}>{name(n.purpose, d.purpose)}</Row>
                <Row k={m.orderNumber} mono>
                  {d.orderNumber ?? d.orderSummary?.orderNumber ?? none}
                </Row>
                <Row k={m.orderId} mono>
                  {d.orderId ?? none}
                </Row>
                <Row k={m.col.mfc}>{d.mfcName ?? d.mfcId ?? none}</Row>
                <Row k={m.col.rider} mono>
                  {d.riderId ?? m.noRider}
                </Row>
                <Row k={m.assignedAt}>{when(d.assignedAt)}</Row>
                <Row k={m.col.completedAt}>{when(d.completedAt)}</Row>
              </dl>
              {d.failure && (
                <dl className={DL} data-testid="failure-detail">
                  <dt className="col-span-2 font-semibold">{m.failure}</dt>
                  <Row k={m.failureReason}>{name(n.failureReason, d.failure.reason)}</Row>
                  <Row k={m.failureDetail}>
                    <span className="whitespace-pre-wrap">{d.failure.detail ?? none}</span>
                  </Row>
                  <Row k={m.goodsLocation}>{d.failure.goodsLocation ?? none}</Row>
                  <Row k={m.contactAttempts}>{d.failure.contactAttempts ?? none}</Row>
                  <Row k={m.reportedAt}>{when(d.failure.reportedAt)}</Row>
                  <Row k={m.decision}>{d.failure.decision ? `${name(n.decision, d.failure.decision)} (${when(d.failure.decidedAt)})` : none}</Row>
                  <Row k={m.custody}>{name(n.custody, d.failure.custody)}</Row>
                  {d.failure.returnDeliveryId && (
                    <Row k={m.returnDelivery} mono>
                      <Link className="link" to={`/deliveries/${encodeURIComponent(d.failure.returnDeliveryId)}`}>
                        {d.failure.returnDeliveryId}
                      </Link>
                    </Row>
                  )}
                </dl>
              )}
              <StickyWhen show={d.state === 'FAILURE_REPORTED'}>
                <FailureDecisionForm delivery={d} />
              </StickyWhen>
              {canOperate && (
                <StickyWhen show={target !== undefined}>
                  {/* key: 반영 뒤 상태가 바뀌어도 같은 폼(결과 문구)을 남긴다 */}
                  <StatusCorrectionForm key="correction" delivery={d} target={target ?? 'ASSIGNED'} />
                </StickyWhen>
              )}
              {(d.orderSummary?.items ?? []).length > 0 && (
                <div className="rounded-box bg-base-100 p-4 text-sm">
                  <h3 className="mb-1 font-semibold">{m.items}</h3>
                  <ul className="list-disc pl-5" data-testid="order-items">
                    {(d.orderSummary?.items ?? []).map((it, i) => (
                      <li key={`${it.name ?? ''}-${i}`}>{`${[it.name, it.optionLabel].filter(Boolean).join(' ')} × ${it.qty ?? 0}`}</li>
                    ))}
                  </ul>
                </div>
              )}
              <div>
                <h3 className="font-semibold">{m.history}</h3>
                {(d.history ?? []).length === 0 ? (
                  <p className="text-sm opacity-70">{none}</p>
                ) : (
                  <ol className="space-y-1 text-sm" data-testid="execution-history">
                    {(d.history ?? []).map((h, i) => (
                      <li key={`${h.occurredAt ?? ''}-${i}`}>{`${when(h.occurredAt)} · ${name(n.executionState, h.state)} · ${name(n.actor, h.actor)}`}</li>
                    ))}
                  </ol>
                )}
              </div>
            </div>
          );
        }}
      </QueryState>
    </div>
  );
}

function DispatchPanel({ deliveryId, canOperate }: { readonly deliveryId: string; readonly canOperate: boolean }) {
  const api = useApi();
  const dispatch = useQuery({
    queryKey: ['delivery', deliveryId, 'dispatch'],
    queryFn: () => request('GET', api.dispatch.GET('/deliveries/{deliveryId}/dispatch', { params: { path: { deliveryId } } })),
  });
  return (
    <div className="space-y-2">
      <h2 className="font-bold">{m.dispatch}</h2>
      <QueryState state={toUiState(dispatch)} onRetry={() => void dispatch.refetch()}>
        {(p) => {
          const a = p.assignment;
          const w = p.arrivalWindow;
          return (
            <div className="space-y-3">
              <dl className={DL} data-testid="dispatch-detail">
                <Row k={m.dispatchState}>{name(n.dispatchState, p.state)}</Row>
                <Row k={m.col.rider} mono>
                  {a?.riderId ?? m.noRider}
                </Row>
                {a && (
                  <>
                    <Row k={m.assignmentState}>{name(m.assignmentStateName, a.state)}</Row>
                    <Row k={m.assignedAt}>{when(a.assignedAt)}</Row>
                    <Row k={m.pickedUpAt}>{when(a.pickedUpAt)}</Row>
                    {a.cancelledAt && <Row k={m.cancelledAt}>{when(a.cancelledAt)}</Row>}
                    {a.vehicleType && <Row k={m.vehicle}>{a.vehicleType}</Row>}
                  </>
                )}
                <Row k={m.arrivalWindow}>{w ? [w.date, [w.start, w.end].filter(Boolean).join('~')].filter(Boolean).join(' ') || none : none}</Row>
                {p.delayAlertedAt && <Row k={m.delayAlertedAt}>{when(p.delayAlertedAt)}</Row>}
              </dl>
              {canOperate && (
                <StickyWhen show={p.state === 'ASSIGNED'}>
                  <CancellationForm dispatch={p} />
                </StickyWhen>
              )}
              <div>
                <h3 className="font-semibold">{m.attempts}</h3>
                {(p.attempts ?? []).length === 0 ? (
                  <p className="text-sm opacity-70">{m.noAttempts}</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="table table-xs rounded-box bg-base-100" data-testid="dispatch-attempts">
                      <thead>
                        <tr>
                          <th>{m.attemptCol.started}</th>
                          <th>{m.attemptCol.trigger}</th>
                          <th>{m.attemptCol.state}</th>
                          <th>{m.attemptCol.radius}</th>
                          <th>{m.attemptCol.retry}</th>
                          <th>{m.attemptCol.failure}</th>
                          <th>{m.attemptCol.offers}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(p.attempts ?? []).map((t, i) => (
                          <tr key={t.attemptId ?? `a-${i}`} data-testid="dispatch-attempt">
                            <td>{when(t.startedAt)}</td>
                            <td>{name(m.attemptTrigger, t.trigger)}</td>
                            <td>{name(m.attemptState, t.state)}</td>
                            <td>{t.currentRadiusKm === undefined ? none : m.km(t.currentRadiusKm)}</td>
                            <td>{t.retryCount === undefined ? none : m.retries(t.retryCount)}</td>
                            <td>{name(m.attemptFailure, t.failureReason)}</td>
                            <td>
                              {(t.offers ?? []).length === 0 ? (
                                <span className="opacity-70">{m.noOffers}</span>
                              ) : (
                                <ul>
                                  {(t.offers ?? []).map((o, j) => (
                                    <li key={o.offerId ?? `o-${j}`} className="font-mono">{`${o.riderId ?? none} · ${name(m.offerState, o.state)} · ${when(o.sentAt)}`}</li>
                                  ))}
                                </ul>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          );
        }}
      </QueryState>
    </div>
  );
}

const minutes = (s: number | undefined) => (s === undefined ? null : Math.max(0, Math.round(s / 60)));

function Leg({ leg }: { readonly leg: EtaLeg | undefined }) {
  if (!leg) return <>{none}</>;
  if (leg.status !== 'AVAILABLE') return <>{name(m.etaStatus, leg.status)}</>;
  const late = leg.delayedBySeconds !== undefined && leg.delayedBySeconds > 0 ? minutes(leg.delayedBySeconds) : null;
  return (
    <>
      {m.etaLeg(when(leg.etaAt), minutes(leg.remainingSeconds), leg.remainingDistanceM ?? null)}
      {late !== null && <span className="badge badge-warning badge-sm ml-1">{m.delayed(late)}</span>}
    </>
  );
}

function EtaPanel({ deliveryId }: { readonly deliveryId: string }) {
  const api = useApi();
  const eta = useQuery({
    queryKey: ['delivery', deliveryId, 'eta'],
    queryFn: () => request('GET', api.tracking.GET('/deliveries/{deliveryId}/eta', { params: { path: { deliveryId } } })),
  });
  return (
    <div className="space-y-2">
      <h2 className="font-bold">{m.eta}</h2>
      <QueryState state={toUiState(eta)} onRetry={() => void eta.refetch()}>
        {(e) => (
          <dl className={DL} data-testid="eta-detail">
            <Row k={m.stage}>{name(m.stageName, e.stage)}</Row>
            {e.outcome && <Row k={m.outcome}>{name(m.outcomeName, e.outcome)}</Row>}
            <Row k={m.pickupEta}>
              <Leg leg={e.pickupEta} />
            </Row>
            <Row k={m.dropEta}>
              <Leg leg={e.dropEta} />
            </Row>
            {e.delayAlertTriggered && <Row k={m.delayAlertedAt}>{m.delayAlert}</Row>}
            <Row k={m.riderLocation}>{e.riderLocation?.recordedAt ? m.riderLocationAt(when(e.riderLocation.recordedAt), e.riderLocation.staleSeconds ?? null) : none}</Row>
            <Row k={m.asOf}>{e.asOf ? `${when(e.asOf.asOf)} · ${name(m.freshness, e.asOf.freshness ?? 'UNAVAILABLE')}` : none}</Row>
          </dl>
        )}
      </QueryState>
    </div>
  );
}
