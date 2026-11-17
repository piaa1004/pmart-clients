// 도움요청 — 라이더 운영(RIDER_OPS)·운영 관리자. delivery-execution 0.20.0.
// - 대기 목록 `GET /delivery-help-requests`(오래된 것부터, 거르기·쪽은 주소 쿼리에, 30초마다 다시 불러오기). 목록에는 라이더가 쓴 내용이 없다(단건에서만).
// - 상세 `GET /deliveries/{deliveryId}/help-requests/{requestId}` + 대화(HelpChat — 기본 백오피스에서 옮김, ADR-0068) + 증빙 사진(evidence-photos).
// - 처리함 `POST …/resolutions` — 접수 건(caseId)이 붙은 도움요청은 서버가 409 HELP_REQUEST_HAS_CASE 로 거절하므로 버튼 대신 접수 건 링크와 안내.
//   결과는 서버가 돌려준 도움요청(state·resolvedAt)으로만 보인다.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, Route, Routes, useParams, useSearchParams } from 'react-router';

import { request } from '@pmart/web-core';
import { QueryState, toUiState, useCommand } from '@pmart/web-ui';
import { commandParams } from '../../api/command';
import type { components } from '../../api/generated/delivery-execution';
import { useApi } from '../../app/ApiContext';
import { messages } from '../../shared/messages';
import { Facts, isSeoulDate, label, seoulDayEnd, seoulDayStart, text, when } from '../../shared/ops';
import { EvidencePhotos } from './EvidencePhotos';
import { HelpChat } from './HelpChat';
import { HelpFeedback } from './HelpFeedback';
import { helpMessages as m } from './messages';

type HelpState = 'OPEN' | 'IN_PROGRESS' | 'RESOLVED';
type HelpCategory = components['schemas']['HelpCategory'];
type HelpRequest = components['schemas']['HelpRequest'];

const STATES: readonly HelpState[] = ['OPEN', 'IN_PROGRESS', 'RESOLVED'];
const CATEGORIES = Object.keys(m.names.helpCategory) as HelpCategory[];
const PAGE_SIZE = 20;
export const QUEUE_REFRESH_MS = 30_000;
const NOTE_MAX = 300;

const enc = encodeURIComponent;
const helpPath = (deliveryId: string, requestId: string) => `/help-requests/${enc(deliveryId)}/${enc(requestId)}`;

export function HelpRequestsMenu({ menuKey }: { readonly menuKey: string }) {
  return (
    <Routes>
      <Route index element={<HelpQueuePage key={menuKey} />} />
      <Route path=":deliveryId/:requestId" element={<HelpDetailPage />} />
    </Routes>
  );
}

function StateBadge({ state }: { readonly state: string | null | undefined }) {
  const tone = state === 'OPEN' ? 'badge-warning' : state === 'IN_PROGRESS' ? 'badge-info' : 'badge-ghost';
  return <span className={`badge badge-sm ${tone}`}>{label(m.names.helpState, state)}</span>;
}

function CaseLink({ caseId }: { readonly caseId: string | null | undefined }) {
  if (!caseId) return <>{messages.none}</>;
  return (
    <Link className="link font-mono text-xs" to={`/cases/${enc(caseId)}`}>
      {m.caseLink(caseId)}
    </Link>
  );
}

/* ───────────── 대기 목록 ───────────── */

function HelpQueuePage() {
  const api = useApi();
  const [params, setParams] = useSearchParams();
  const rawState = params.get('state') ?? 'OPEN';
  const state: HelpState = (STATES as readonly string[]).includes(rawState) ? (rawState as HelpState) : 'OPEN';
  const rawCategory = params.get('category') ?? '';
  const category = (CATEGORIES as readonly string[]).includes(rawCategory) ? (rawCategory as HelpCategory) : undefined;
  const riderId = params.get('riderId')?.trim() ?? '';
  const mfcId = params.get('mfcId')?.trim() ?? '';
  const fromRaw = params.get('from');
  const toRaw = params.get('to');
  const from = isSeoulDate(fromRaw) ? fromRaw : '';
  const to = isSeoulDate(toRaw) ? toRaw : '';
  const cursor = params.get('cursor') ?? '';

  type Filters = { state: HelpState; category: string; riderId: string; mfcId: string; from: string; to: string; cursor: string };
  const set = (next: Partial<Filters>) => {
    const v: Filters = { state, category: category ?? '', riderId, mfcId, from, to, cursor: '', ...next };
    setParams({
      ...(v.state !== 'OPEN' ? { state: v.state } : {}),
      ...(v.category ? { category: v.category } : {}),
      ...(v.riderId ? { riderId: v.riderId } : {}),
      ...(v.mfcId ? { mfcId: v.mfcId } : {}),
      ...(v.from ? { from: v.from } : {}),
      ...(v.to ? { to: v.to } : {}),
      ...(v.cursor ? { cursor: v.cursor } : {}),
    });
  };

  const query = useQuery({
    queryKey: ['help-requests', state, category, riderId, mfcId, from, to, cursor],
    refetchInterval: QUEUE_REFRESH_MS,
    queryFn: () =>
      request(
        'GET',
        api.execution.GET('/delivery-help-requests', {
          params: {
            query: {
              state,
              size: PAGE_SIZE,
              ...(category ? { category } : {}),
              ...(riderId ? { riderId } : {}),
              ...(mfcId ? { mfcId } : {}),
              ...(from ? { from: seoulDayStart(from) } : {}),
              ...(to ? { to: seoulDayEnd(to) } : {}),
              ...(cursor ? { cursor } : {}),
            },
          },
        }),
      ),
  });

  const onSearch = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const s = (k: string) => {
      const v = f.get(k);
      return typeof v === 'string' ? v.trim() : '';
    };
    set({ riderId: s('riderId'), mfcId: s('mfcId'), from: s('from'), to: s('to') });
  };

  return (
    <section className="space-y-4">
      <h1 className="text-xl font-bold">{m.title}</h1>
      <p className="text-sm opacity-70">{m.intro}</p>
      <div role="tablist" className="tabs tabs-box w-fit">
        {STATES.map((s) => (
          <button key={s} type="button" role="tab" aria-selected={s === state} className={`tab ${s === state ? 'tab-active' : ''}`} onClick={() => set({ state: s })}>
            {m.tabs[s]}
          </button>
        ))}
      </div>
      <form key={`${riderId}|${mfcId}|${from}|${to}`} className="flex flex-wrap items-end gap-3 rounded-box bg-base-100 p-3 text-sm" onSubmit={onSearch}>
        <label className="flex flex-col gap-1">
          {m.filters.category}
          <select className="select select-sm w-44" value={category ?? ''} onChange={(e) => set({ category: e.target.value })}>
            <option value="">{m.filters.allCategories}</option>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {label(m.names.helpCategory, c)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          {m.filters.riderId}
          <input name="riderId" className="input input-sm w-36" maxLength={64} defaultValue={riderId} />
        </label>
        <label className="flex flex-col gap-1">
          {m.filters.mfcId}
          <input name="mfcId" className="input input-sm w-36" maxLength={64} defaultValue={mfcId} />
        </label>
        <label className="flex flex-col gap-1">
          {m.filters.from}
          <input name="from" type="date" className="input input-sm" defaultValue={from} />
        </label>
        <label className="flex flex-col gap-1">
          {m.filters.to}
          <input name="to" type="date" className="input input-sm" defaultValue={to} />
        </label>
        <button type="submit" className="btn btn-sm">
          {m.filters.apply}
        </button>
      </form>
      <QueryState state={toUiState(query, (r) => (r.items ?? []).length === 0)} onRetry={() => void query.refetch()} emptyText={m.emptyByState[state]}>
        {(r) => {
          const nextCursor = r.page?.nextCursor ?? null;
          return (
            <div className="space-y-3">
              <div className="overflow-x-auto">
                <table className="table table-sm rounded-box bg-base-100">
                  <thead>
                    <tr>
                      <th>{m.col.category}</th>
                      <th>{m.col.stage}</th>
                      <th>{m.col.createdAt}</th>
                      <th>{m.col.state}</th>
                      <th>{m.col.rider}</th>
                      <th>{m.col.delivery}</th>
                      <th>{m.col.caseId}</th>
                      <th>{m.col.photos}</th>
                      <th>
                        <span className="sr-only">{m.col.open}</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {(r.items ?? []).map((h, i) => (
                      <tr key={h.incidentId ?? h.requestId ?? `help-${i}`} data-testid="help-row">
                        <td>{label(m.names.helpCategory, h.category)}</td>
                        <td>{label(messages.names.executionState, h.stage)}</td>
                        <td>{when(h.createdAt)}</td>
                        <td>
                          <StateBadge state={h.state} />
                        </td>
                        <td className="font-mono text-xs">{text(h.riderId)}</td>
                        <td>
                          {h.deliveryId ? (
                            <Link className="link font-mono text-xs" to={`/deliveries/${enc(h.deliveryId)}`}>
                              {h.deliveryId}
                            </Link>
                          ) : (
                            messages.none
                          )}
                        </td>
                        <td>
                          <CaseLink caseId={h.caseId} />
                        </td>
                        <td>{text(h.photoCount)}</td>
                        <td>
                          {h.deliveryId && h.requestId && (
                            <Link className="btn btn-ghost btn-xs" to={helpPath(h.deliveryId, h.requestId)} aria-label={m.openRow(h.requestId)}>
                              {m.col.open}
                            </Link>
                          )}
                        </td>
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

/* ───────────── 상세 ───────────── */

function ResolvePanel({ help, deliveryId, requestId }: { readonly help: HelpRequest; readonly deliveryId: string; readonly requestId: string }) {
  const api = useApi();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const resolve = useCommand(async (n: string, key) => {
    const r = await request(
      'POST',
      api.execution.POST('/deliveries/{deliveryId}/help-requests/{requestId}/resolutions', {
        ...commandParams(key, { path: { deliveryId, requestId } }),
        body: n ? { note: n } : {},
      }),
    );
    setOpen(false);
    void client.invalidateQueries({ queryKey: ['help-request', deliveryId, requestId] });
    void client.invalidateQueries({ queryKey: ['help-requests'] });
    void client.invalidateQueries({ queryKey: ['help-chat', deliveryId, requestId] });
    return r;
  });
  const done = resolve.phase.kind === 'done';
  return (
    <section className="space-y-2" aria-label={m.resolve.title}>
      <h2 className="font-bold">{m.resolve.title}</h2>
      {help.caseId ? (
        <p className="text-sm opacity-70" data-testid="resolve-has-case">
          {m.resolve.hasCase} <CaseLink caseId={help.caseId} />
        </p>
      ) : help.state === 'RESOLVED' && !done ? (
        <p className="text-sm opacity-70" data-testid="resolve-already">
          {m.resolve.resolved}
        </p>
      ) : (
        !done && (
          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={resolve.busy}
            onClick={() => {
              if (resolve.phase.kind === 'rejected') resolve.reset();
              setOpen(true);
            }}
          >
            {m.resolve.button}
          </button>
        )
      )}
      <HelpFeedback command={resolve}>
        {(r) => (
          <p className="text-sm text-success" data-testid="resolve-done">
            {m.resolve.done(when(r.resolvedAt))}
          </p>
        )}
      </HelpFeedback>
      {open && (
        <div className="modal modal-open" role="dialog" aria-modal="true" aria-label={m.resolve.confirmTitle}>
          <form
            className="modal-box space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              void resolve.run(note.trim());
            }}
          >
            <h3 className="font-bold">{m.resolve.confirmTitle}</h3>
            <p className="text-sm">{m.resolve.confirmBody}</p>
            <label className="flex flex-col gap-1 text-sm">
              {m.resolve.noteLabel}
              <textarea className="textarea textarea-sm w-full" maxLength={NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)} />
            </label>
            <p className="text-xs text-warning">{m.resolve.piiHint}</p>
            <div className="modal-action">
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setOpen(false)}>
                {m.resolve.cancel}
              </button>
              <button type="submit" className="btn btn-sm btn-primary" disabled={resolve.busy}>
                {m.resolve.confirm}
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}

function HelpDetailPage() {
  const api = useApi();
  const { deliveryId = '', requestId = '' } = useParams();
  const query = useQuery({
    queryKey: ['help-request', deliveryId, requestId],
    queryFn: () => request('GET', api.execution.GET('/deliveries/{deliveryId}/help-requests/{requestId}', { params: { path: { deliveryId, requestId } } })),
  });
  return (
    <section className="max-w-3xl space-y-4">
      <Link className="link text-sm" to="/help-requests">
        {m.back}
      </Link>
      <h1 className="text-xl font-bold">{m.detailTitle(requestId)}</h1>
      <QueryState state={toUiState(query)} onRetry={() => void query.refetch()}>
        {(h) => (
          <div className="space-y-6">
            <Facts
              testId="help-detail"
              rows={[
                [m.info.requestId, <span className="font-mono">{text(h.requestId ?? requestId)}</span>],
                [m.info.category, label(m.names.helpCategory, h.category)],
                [m.info.stage, label(messages.names.executionState, h.stage)],
                [m.info.state, <StateBadge state={h.state} />],
                [
                  m.info.delivery,
                  <Link className="link font-mono" to={`/deliveries/${enc(h.deliveryId ?? deliveryId)}`}>
                    {h.deliveryId ?? deliveryId}
                  </Link>,
                ],
                [m.info.caseId, <CaseLink caseId={h.caseId} />],
                [m.info.detail, <span className="whitespace-pre-wrap">{text(h.detail)}</span>],
                [m.info.createdAt, when(h.createdAt)],
                [m.info.lastRider, when(h.lastRiderMessageAt)],
                [m.info.lastSupport, when(h.lastSupportMessageAt)],
                [m.info.resolvedAt, when(h.resolvedAt)],
                [m.info.resolvedBy, text(h.resolvedBy)],
                [m.info.resolutionNote, text(h.resolutionNote)],
              ]}
            />
            <EvidencePhotos deliveryId={deliveryId} refs={h.evidenceRefs ?? []} />
            <ResolvePanel help={h} deliveryId={deliveryId} requestId={requestId} />
            <HelpChat deliveryId={deliveryId} requestId={requestId} />
          </div>
        )}
      </QueryState>
    </section>
  );
}
