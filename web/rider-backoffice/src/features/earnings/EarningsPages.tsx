// 수행료·정산 — 라이더 운영(RIDER_OPS)·운영 관리자(조치), 상담원(CS_AGENT, 보기만 — 계약). 탭은 주소 쿼리 `tab`.
// - 조정 대기: execution `GET /rider-earnings/adjustment-queue` → 조정 `POST /rider-earnings/{earningId}/adjustments`(귀책·사유만 — 금액은 서버).
// - 추가 배달료 승인: execution 0.19.0 `GET /surcharge-requests` → `POST /surcharge-requests/{requestId}/decisions`(APPROVE·REJECT, 반려는 메모).
// - 라이더별 수행료: execution `GET /rider-earnings?riderId&from&to`(items·totals 를 받은 그대로).
// 금액·합계·지급 예정일은 서버 값만 표시한다(클라이언트 계산 없음). 정산계좌 등록 여부는 직원용 API 가 없다.
// 버튼 숨김은 편의 — 판정은 서버(403·409).
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';

import { request } from '@pmart/web-core';
import { CommandFeedback, failureCode, QueryState, toUiState, useCommand, type Command } from '@pmart/web-ui';
import { commandParams } from '../../api/command';
import type { components } from '../../api/generated/delivery-execution';
import { useApi } from '../../app/ApiContext';
import { hasRiderAppRole } from '../../app/nav';
import { useSession } from '../../app/SessionContext';
import { label, text, when, won } from '../../shared/ops';
import { Modal } from '../../shared/Modal';
import { earningsMessages as m } from './messages';

type Earning = components['schemas']['Earning'];
type EarningFault = components['schemas']['EarningFault'];
type SettlementState = components['schemas']['SettlementState'];
type SurchargeRequest = components['schemas']['SurchargeRequest'];
type SurchargeState = SurchargeRequest['state'];

const TABS = ['queue', 'surcharges', 'rider'] as const;
type Tab = (typeof TABS)[number];
const FAULTS: readonly EarningFault[] = ['RIDER', 'CUSTOMER', 'STORE', 'PMART'];
const SETTLEMENT_STATES = Object.keys(m.settlementState) as SettlementState[];
const SURCHARGE_STATES: readonly SurchargeState[] = ['REQUESTED', 'APPROVED', 'REJECTED'];
const PAGE_SIZE = 20;
const MAX_ADJUST_REASON = 300;
const MAX_DECISION_NOTE = 300;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function EarningsMenu({ menuKey }: { readonly menuKey: string }) {
  const [params, setParams] = useSearchParams();
  const raw = params.get('tab') ?? '';
  const tab: Tab = (TABS as readonly string[]).includes(raw) ? (raw as Tab) : 'queue';
  const { session } = useSession();
  const canOperate = hasRiderAppRole(session?.roles ?? []);
  return (
    <section className="space-y-4" data-menu={menuKey}>
      <h1 className="text-xl font-bold">{m.title}</h1>
      <div role="note" className="alert alert-info alert-soft flex-col items-start gap-1 text-sm">
        <span>{m.serverOnly}</span>
        <span>{m.noAccountApi}</span>
      </div>
      {!canOperate && <p className="text-sm text-warning">{m.viewOnly}</p>}
      <div role="tablist" className="tabs tabs-border">
        {TABS.map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} className={`tab ${tab === t ? 'tab-active' : ''}`} onClick={() => setParams({ tab: t })}>
            {m.tabs[t]}
          </button>
        ))}
      </div>
      <div role="tabpanel">
        {tab === 'queue' && <QueueTab canOperate={canOperate} />}
        {tab === 'surcharges' && <SurchargeTab canOperate={canOperate} />}
        {tab === 'rider' && <RiderTab />}
      </div>
    </section>
  );
}

// ───────────── 공통 ─────────────

/** 주소 쿼리의 한 탭 조건을 바꾼다(tab 은 남기고, 바꾸면 cursor 는 처음으로). */
function useTabParams(tab: Tab) {
  const [params, setParams] = useSearchParams();
  const set = (next: Readonly<Record<string, string>>) => {
    const merged: Record<string, string> = { tab };
    params.forEach((v, k) => {
      if (k !== 'tab' && k !== 'cursor') merged[k] = v;
    });
    for (const [k, v] of Object.entries(next)) {
      if (v) merged[k] = v;
      else delete merged[k];
    }
    setParams(merged);
  };
  return { params, set };
}

function Pager({ cursor, nextCursor, onFirst, onNext }: { readonly cursor: string; readonly nextCursor: string | null; readonly onFirst: () => void; readonly onNext: (c: string) => void }) {
  if (!cursor && !nextCursor) return null;
  return (
    <div className="flex gap-2">
      {cursor && (
        <button type="button" className="btn btn-sm" onClick={onFirst}>
          {m.first}
        </button>
      )}
      {nextCursor && (
        <button type="button" className="btn btn-sm" onClick={() => onNext(nextCursor)}>
          {m.next}
        </button>
      )}
    </div>
  );
}

function RejectedHint<V, T>({ command, hints }: { readonly command: Command<V, T>; readonly hints: Readonly<Record<string, string>> }) {
  if (command.phase.kind !== 'rejected') return null;
  const code = failureCode(command.phase.failure);
  const hint = code ? hints[code] : undefined;
  return hint ? (
    <p className="text-sm text-warning" data-testid="rejected-hint">
      {hint}
    </p>
  ) : null;
}

const DeliveryLink = ({ id }: { readonly id: string | null | undefined }) =>
  id ? (
    <Link className="link font-mono" to={`/deliveries/${encodeURIComponent(id)}`}>
      {id}
    </Link>
  ) : (
    <>{m.none}</>
  );

function RiderFilter({ value, onApply, children }: { readonly value: string; readonly onApply: (riderId: string) => void; readonly children?: ReactNode }) {
  const [draft, setDraft] = useState(value);
  return (
    <form
      className="flex flex-wrap items-end gap-3 rounded-box bg-base-100 p-3 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        onApply(draft.trim());
      }}
    >
      <label className="flex flex-col gap-1">
        {m.riderIdFilter}
        <input className="input input-sm w-44" value={draft} maxLength={64} onChange={(e) => setDraft(e.target.value)} />
      </label>
      <button type="submit" className="btn btn-sm btn-primary">
        {m.search}
      </button>
      {children}
    </form>
  );
}

// ───────────── 조정 대기 ─────────────

function QueueTab({ canOperate }: { readonly canOperate: boolean }) {
  const api = useApi();
  const { params, set } = useTabParams('queue');
  const riderId = params.get('riderId') ?? '';
  const cursor = params.get('cursor') ?? '';
  const [adjusting, setAdjusting] = useState<Earning | null>(null);
  const query = useQuery({
    queryKey: ['earnings', 'queue', riderId, cursor],
    queryFn: () =>
      request('GET', api.execution.GET('/rider-earnings/adjustment-queue', { params: { query: { size: PAGE_SIZE, ...(riderId ? { riderId } : {}), ...(cursor ? { cursor } : {}) } } })),
  });
  return (
    <div className="space-y-3">
      <p className="text-sm opacity-70">{m.queueIntro}</p>
      <RiderFilter value={riderId} onApply={(v) => set({ riderId: v })} />
      <QueryState state={toUiState(query, (r) => (r.items ?? []).length === 0)} onRetry={() => void query.refetch()} emptyText={m.queueEmpty}>
        {(r) => (
          <div className="space-y-3">
            <div className="overflow-x-auto">
              <table className="table table-sm rounded-box bg-base-100">
                <thead>
                  <tr>
                    <th>{m.col.earning}</th>
                    <th>{m.col.rider}</th>
                    <th>{m.col.delivery}</th>
                    <th>{m.col.recordedAt}</th>
                    <th>{m.col.calculable}</th>
                    <th>{m.col.note}</th>
                    <th>{m.col.state}</th>
                    <th>{m.col.total}</th>
                    {canOperate && <th>{m.col.action}</th>}
                  </tr>
                </thead>
                <tbody>
                  {(r.items ?? []).map((e, i) => (
                    <tr key={e.earningId ?? `e-${i}`} data-testid="queue-row">
                      <td className="font-mono">{text(e.earningId)}</td>
                      <td className="font-mono">{text(e.riderId)}</td>
                      <td>
                        <DeliveryLink id={e.deliveryId} />
                      </td>
                      <td>{when(e.recordedAt)}</td>
                      <td>{e.calculable === false ? m.notCalculable : e.calculable ? m.calculable : m.none}</td>
                      <td className="max-w-xs whitespace-pre-wrap">{text(e.note)}</td>
                      <td>{label(m.settlementState, e.settlementState)}</td>
                      <td>{won(e.total)}</td>
                      {canOperate && (
                        <td>
                          <button type="button" className="btn btn-xs btn-primary" disabled={!e.earningId} onClick={() => setAdjusting(e)}>
                            {m.adjust}
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager cursor={cursor} nextCursor={r.page?.nextCursor ?? null} onFirst={() => set({})} onNext={(c) => set({ cursor: c })} />
          </div>
        )}
      </QueryState>
      {adjusting && <AdjustDialog earning={adjusting} onClose={() => setAdjusting(null)} />}
    </div>
  );
}

function AdjustDialog({ earning, onClose }: { readonly earning: Earning; readonly onClose: () => void }) {
  const api = useApi();
  const queryClient = useQueryClient();
  const earningId = earning.earningId ?? '';
  const [fault, setFault] = useState<EarningFault | ''>('');
  const [reason, setReason] = useState('');
  const adjust = useCommand(async (body: { fault: EarningFault; reason: string }, key) => {
    try {
      return await request('POST', api.execution.POST('/rider-earnings/{earningId}/adjustments', { ...commandParams(key, { path: { earningId } }), body }));
    } finally {
      void queryClient.invalidateQueries({ queryKey: ['earnings'] });
    }
  });
  const locked = adjust.busy || adjust.phase.kind === 'done';
  const trimmed = reason.trim();
  const ready = fault !== '' && trimmed.length >= 2;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ready || locked) return;
    void adjust.run({ fault, reason: trimmed });
  };
  return (
    <Modal
      title={m.adjustTitle(earningId)}
      onClose={onClose}
      actions={
        <>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            {adjust.phase.kind === 'done' ? m.close : m.cancel}
          </button>
          <button type="submit" form="adjust-form" className="btn btn-sm btn-primary" disabled={!ready || locked}>
            {m.adjustSend}
          </button>
        </>
      }
    >
      <p className="text-xs opacity-70">{m.adjustIntro}</p>
      <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-1 text-sm">
        <dt className="opacity-70">{m.col.rider}</dt>
        <dd className="font-mono">{text(earning.riderId)}</dd>
        <dt className="opacity-70">{m.col.delivery}</dt>
        <dd className="font-mono">{text(earning.deliveryId)}</dd>
        <dt className="opacity-70">{m.col.note}</dt>
        <dd>{text(earning.note)}</dd>
      </dl>
      <form id="adjust-form" className="space-y-2" aria-label={m.adjustTitle(earningId)} onSubmit={submit}>
        <fieldset className="flex flex-wrap gap-4 text-sm" disabled={locked}>
          <legend className="mb-1 text-sm">{m.fault}</legend>
          {FAULTS.map((f) => (
            <label key={f} className="flex items-center gap-1">
              <input type="radio" className="radio radio-sm" name="earning-fault" checked={fault === f} onChange={() => setFault(f)} />
              {m.faultName[f]}
            </label>
          ))}
        </fieldset>
        <label className="block text-sm">
          {m.adjustReason}
          <textarea className="textarea mt-1 w-full" rows={2} maxLength={MAX_ADJUST_REASON} value={reason} disabled={locked} onChange={(e) => setReason(e.target.value)} />
        </label>
        {reason !== '' && trimmed.length < 2 && <p className="text-xs text-warning">{m.reasonShort}</p>}
      </form>
      <CommandFeedback command={adjust} unknown={{ body: m.adjustUnknown }}>
        {(r) => (
          <div role="status" className="space-y-1 text-sm" data-testid="adjust-result">
            <p className="text-success">{m.adjustDone}</p>
            <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-1">
              <dt className="opacity-70">{m.adjustResult}</dt>
              <dd>{`${label(m.adjustDecision, r.decision)} · ${label(m.faultName, r.fault)}`}</dd>
              <dt className="opacity-70">{m.col.total}</dt>
              <dd>{won(r.earning.total)}</dd>
              <dt className="opacity-70">{m.col.state}</dt>
              <dd>{label(m.settlementState, r.earning.settlementState)}</dd>
              <dt className="opacity-70">{m.col.payoutDate}</dt>
              <dd>{text(r.earning.payoutDate)}</dd>
            </dl>
          </div>
        )}
      </CommandFeedback>
      <RejectedHint command={adjust} hints={{ FEE_UNKNOWN: m.feeUnknown, NOT_ADJUSTABLE: m.notAdjustable }} />
    </Modal>
  );
}

// ───────────── 추가 배달료 승인 ─────────────

function SurchargeTab({ canOperate }: { readonly canOperate: boolean }) {
  const api = useApi();
  const { params, set } = useTabParams('surcharges');
  const riderId = params.get('riderId') ?? '';
  const cursor = params.get('cursor') ?? '';
  // 기본 = 처리할 것(REQUESTED). 'ALL' = 거르지 않음.
  const rawState = params.get('state') ?? 'REQUESTED';
  const state = (SURCHARGE_STATES as readonly string[]).includes(rawState) ? (rawState as SurchargeState) : undefined;
  const [deciding, setDeciding] = useState<{ req: SurchargeRequest; decision: 'APPROVE' | 'REJECT' } | null>(null);
  const query = useQuery({
    queryKey: ['earnings', 'surcharges', riderId, state ?? 'ALL', cursor],
    queryFn: () =>
      request(
        'GET',
        api.execution.GET('/surcharge-requests', {
          params: { query: { size: PAGE_SIZE, ...(riderId ? { riderId } : {}), ...(state ? { state } : {}), ...(cursor ? { cursor } : {}) } },
        }),
      ),
  });
  return (
    <div className="space-y-3">
      <p className="text-sm opacity-70">{m.surchargeIntro}</p>
      <RiderFilter value={riderId} onApply={(v) => set({ riderId: v })}>
        <label className="flex flex-col gap-1">
          {m.surchargeCol.state}
          <select className="select select-sm w-36" value={state ?? 'ALL'} onChange={(e) => set({ state: e.target.value === 'REQUESTED' ? '' : e.target.value })}>
            {SURCHARGE_STATES.map((s) => (
              <option key={s} value={s}>
                {m.surchargeState[s]}
              </option>
            ))}
            <option value="ALL">{m.allSurchargeStates}</option>
          </select>
        </label>
      </RiderFilter>
      <QueryState state={toUiState(query, (r) => r.items.length === 0)} onRetry={() => void query.refetch()} emptyText={m.surchargeEmpty}>
        {(r) => (
          <div className="space-y-3">
            <div className="overflow-x-auto">
              <table className="table table-sm rounded-box bg-base-100">
                <thead>
                  <tr>
                    <th>{m.surchargeCol.request}</th>
                    <th>{m.surchargeCol.rider}</th>
                    <th>{m.surchargeCol.delivery}</th>
                    <th>{m.surchargeCol.reason}</th>
                    <th>{m.surchargeCol.floor}</th>
                    <th>{m.surchargeCol.amount}</th>
                    <th>{m.surchargeCol.evidence}</th>
                    <th>{m.surchargeCol.requestedAt}</th>
                    <th>{m.surchargeCol.state}</th>
                    <th>{m.surchargeCol.decided}</th>
                    {canOperate && <th>{m.surchargeCol.action}</th>}
                  </tr>
                </thead>
                <tbody>
                  {r.items.map((s) => (
                    <tr key={s.requestId} data-testid="surcharge-row">
                      <td className="font-mono">{s.requestId}</td>
                      <td className="font-mono">{s.riderId}</td>
                      <td>
                        <DeliveryLink id={s.deliveryId} />
                      </td>
                      <td>{label(m.surchargeReason, s.reason)}</td>
                      <td>{m.floor(s.floor)}</td>
                      <td>{won(s.amount)}</td>
                      <td>{m.evidenceCount((s.evidenceRefs ?? []).length)}</td>
                      <td>{when(s.requestedAt)}</td>
                      <td>{label(m.surchargeState, s.state)}</td>
                      <td className="max-w-xs">
                        {s.decidedAt ? `${when(s.decidedAt)} · ${text(s.decidedBy)}` : m.none}
                        {s.decisionNote && <span className="block whitespace-pre-wrap opacity-70">{s.decisionNote}</span>}
                      </td>
                      {canOperate && (
                        <td className="space-x-1 whitespace-nowrap">
                          {s.state === 'REQUESTED' && (
                            <>
                              <button type="button" className="btn btn-xs btn-primary" onClick={() => setDeciding({ req: s, decision: 'APPROVE' })}>
                                {m.approve}
                              </button>
                              <button type="button" className="btn btn-xs" onClick={() => setDeciding({ req: s, decision: 'REJECT' })}>
                                {m.reject}
                              </button>
                            </>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager cursor={cursor} nextCursor={r.page?.nextCursor ?? null} onFirst={() => set({})} onNext={(c) => set({ cursor: c })} />
          </div>
        )}
      </QueryState>
      {deciding && <SurchargeDecisionDialog req={deciding.req} decision={deciding.decision} onClose={() => setDeciding(null)} />}
    </div>
  );
}

function SurchargeDecisionDialog({ req, decision, onClose }: { readonly req: SurchargeRequest; readonly decision: 'APPROVE' | 'REJECT'; readonly onClose: () => void }) {
  const api = useApi();
  const queryClient = useQueryClient();
  const [note, setNote] = useState('');
  const word = decision === 'APPROVE' ? m.approve : m.reject;
  const decide = useCommand(async (body: { decision: 'APPROVE' | 'REJECT'; note?: string }, key) => {
    try {
      return await request(
        'POST',
        api.execution.POST('/surcharge-requests/{requestId}/decisions', { ...commandParams(key, { path: { requestId: req.requestId } }), body }),
      );
    } finally {
      void queryClient.invalidateQueries({ queryKey: ['earnings'] });
    }
  });
  const locked = decide.busy || decide.phase.kind === 'done';
  const trimmed = note.trim();
  const ready = decision === 'APPROVE' || trimmed !== '';
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ready || locked) return;
    void decide.run({ decision, ...(trimmed ? { note: trimmed } : {}) });
  };
  return (
    <Modal
      title={m.decideTitle(word, req.requestId)}
      onClose={onClose}
      actions={
        <>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            {decide.phase.kind === 'done' ? m.close : m.cancel}
          </button>
          <button type="submit" form="surcharge-form" className={`btn btn-sm ${decision === 'APPROVE' ? 'btn-primary' : 'btn-warning'}`} disabled={!ready || locked}>
            {m.decideSend(word)}
          </button>
        </>
      }
    >
      <p className="text-xs opacity-70">{m.decideIntro}</p>
      <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-1 text-sm" data-testid="surcharge-summary">
        <dt className="opacity-70">{m.surchargeCol.rider}</dt>
        <dd className="font-mono">{req.riderId}</dd>
        <dt className="opacity-70">{m.surchargeCol.delivery}</dt>
        <dd className="font-mono">{req.deliveryId}</dd>
        <dt className="opacity-70">{m.surchargeCol.floor}</dt>
        <dd>{m.floor(req.floor)}</dd>
        <dt className="opacity-70">{m.surchargeCol.amount}</dt>
        <dd>{won(req.amount)}</dd>
      </dl>
      <form id="surcharge-form" aria-label={m.decideTitle(word, req.requestId)} onSubmit={submit}>
        <label className="block text-sm">
          {m.decisionNote}
          <textarea className="textarea mt-1 w-full" rows={2} maxLength={MAX_DECISION_NOTE} value={note} disabled={locked} onChange={(e) => setNote(e.target.value)} />
        </label>
        {decision === 'REJECT' && trimmed === '' && <p className="text-xs text-warning">{m.decisionNoteRequired}</p>}
      </form>
      <CommandFeedback command={decide} unknown={{ body: m.decideUnknown }}>
        {(r) => (
          <p role="status" className="text-sm text-success" data-testid="surcharge-result">
            {m.decided(label(m.surchargeState, r.state))}
          </p>
        )}
      </CommandFeedback>
      <RejectedHint command={decide} hints={{ NOT_DECIDABLE: m.notDecidable, EARNING_NOT_OPEN: m.earningNotOpen }} />
    </Modal>
  );
}

// ───────────── 라이더별 수행료 ─────────────

function RiderTab() {
  const api = useApi();
  const { params, set } = useTabParams('rider');
  const riderId = params.get('riderId') ?? '';
  const rawFrom = params.get('from') ?? '';
  const rawTo = params.get('to') ?? '';
  const from = DATE.test(rawFrom) ? rawFrom : '';
  const to = DATE.test(rawTo) ? rawTo : '';
  const rawSettlement = params.get('settlementState') ?? '';
  const settlementState = (SETTLEMENT_STATES as readonly string[]).includes(rawSettlement) ? (rawSettlement as SettlementState) : undefined;
  const cursor = params.get('cursor') ?? '';
  const [draft, setDraft] = useState({ riderId, from, to });
  const query = useQuery({
    queryKey: ['earnings', 'rider', riderId, from, to, settlementState ?? '', cursor],
    enabled: riderId !== '',
    queryFn: () =>
      request(
        'GET',
        api.execution.GET('/rider-earnings', {
          params: {
            query: {
              riderId,
              size: PAGE_SIZE,
              ...(from ? { from } : {}),
              ...(to ? { to } : {}),
              ...(settlementState ? { settlementState } : {}),
              ...(cursor ? { cursor } : {}),
            },
          },
        }),
      ),
  });
  return (
    <div className="space-y-3">
      <p className="text-sm opacity-70">{m.riderIntro}</p>
      <form
        className="flex flex-wrap items-end gap-3 rounded-box bg-base-100 p-3 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          set({ riderId: draft.riderId.trim(), from: draft.from, to: draft.to });
        }}
      >
        <label className="flex flex-col gap-1">
          {m.riderId}
          <input className="input input-sm w-44" value={draft.riderId} maxLength={64} required onChange={(e) => setDraft({ ...draft, riderId: e.target.value })} />
        </label>
        <label className="flex flex-col gap-1">
          {m.from}
          <input type="date" className="input input-sm w-40" value={draft.from} onChange={(e) => setDraft({ ...draft, from: e.target.value })} />
        </label>
        <label className="flex flex-col gap-1">
          {m.to}
          <input type="date" className="input input-sm w-40" value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} />
        </label>
        <button type="submit" className="btn btn-sm btn-primary" disabled={draft.riderId.trim() === ''}>
          {m.search}
        </button>
        <label className="flex flex-col gap-1">
          {m.settlement}
          <select className="select select-sm w-40" value={settlementState ?? ''} onChange={(e) => set({ settlementState: e.target.value })}>
            <option value="">{m.allSettlementStates}</option>
            {SETTLEMENT_STATES.map((s) => (
              <option key={s} value={s}>
                {m.settlementState[s]}
              </option>
            ))}
          </select>
        </label>
      </form>
      {riderId === '' ? (
        <p className="text-sm opacity-70">{m.riderRequired}</p>
      ) : (
        <QueryState state={toUiState(query)} onRetry={() => void query.refetch()}>
          {(r) => (
            <div className="space-y-3">
              <div className="rounded-box bg-base-100 p-4 text-sm" data-testid="earning-totals">
                <h3 className="mb-1 font-semibold">{m.totals}</h3>
                <dl className="flex flex-wrap gap-x-6 gap-y-1">
                  {(['estimated', 'confirmed', 'paid'] as const).map((k) => (
                    <div key={k} className="flex gap-2">
                      <dt className="opacity-70">{m.totalName[k]}</dt>
                      <dd>{won(r.totals?.[k])}</dd>
                    </div>
                  ))}
                </dl>
              </div>
              {(r.items ?? []).length === 0 ? (
                <p data-state="empty" className="p-4 text-sm opacity-70">
                  {m.riderEmpty}
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="table table-sm rounded-box bg-base-100">
                    <thead>
                      <tr>
                        <th>{m.col.delivery}</th>
                        <th>{m.col.recordedAt}</th>
                        <th>{m.col.baseFee}</th>
                        <th>{m.col.surcharge}</th>
                        <th>{m.col.compensation}</th>
                        <th>{m.col.deduction}</th>
                        <th>{m.col.total}</th>
                        <th>{m.col.state}</th>
                        <th>{m.col.payoutDate}</th>
                        <th>{m.col.note}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(r.items ?? []).map((e, i) => (
                        <tr key={e.earningId ?? `e-${i}`} data-testid="earning-row">
                          <td>
                            <DeliveryLink id={e.deliveryId} />
                          </td>
                          <td>{when(e.recordedAt)}</td>
                          <td>{won(e.baseFee)}</td>
                          <td>{won(e.surcharge)}</td>
                          <td>{won(e.compensation)}</td>
                          <td>{won(e.deduction)}</td>
                          <td className="font-semibold">{won(e.total)}</td>
                          <td>
                            {label(m.settlementState, e.settlementState)}
                            {e.calculable === false && <span className="badge badge-warning badge-sm ml-1">{m.notCalculable}</span>}
                          </td>
                          <td>{text(e.payoutDate)}</td>
                          <td className="max-w-xs whitespace-pre-wrap">{text(e.note)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <Pager cursor={cursor} nextCursor={r.page?.nextCursor ?? null} onFirst={() => set({})} onNext={(c) => set({ cursor: c })} />
            </div>
          )}
        </QueryState>
      )}
    </div>
  );
}
