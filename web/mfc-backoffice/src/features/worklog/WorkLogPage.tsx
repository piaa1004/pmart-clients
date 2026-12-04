// 센터 작업 내역(2026-12-04 사용자 "mfc백오피스에 전체적인 작업내역을 볼 수 있는 게 부족해" · "문제 보고 … 백오피스 쪽에서도 볼 수 있어야").
// 새 API 없이 계약에 있는 것만 묶는다:
//  - 센터 전체 처리 내역 = 작업자 목록(capacity GET /mfcs/{mfcId}/workers) × 작업자별 그날 업무 내역(GET …/workers/{id}/activities?date=, 0.17.0)
//    — 서버가 피킹·포장·입고·품질검사·적치·이동·실사·품질 판정 원장에서 모은 것. 작업자마다 따로 읽어 한 표로 합친다(읽지 못한 작업자는 따로 알린다).
//  - 현장 예외 보고 = mfc-inbound GET /task-exceptions?mfcId=&from=&to=(0.15.0, PDA "문제 보고" — 이동·보충·적치)
// 서버 값만 보인다(합계는 서버 totals 를 더한 것 — 거절 건 수량은 서버가 이미 뺐다).
import { useQueries, useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { request } from '@pmart/web-core';
import { formatSeoul, QueryState, toUiState } from '@pmart/web-ui';
import type { components as cap } from '../../api/generated/mfc-capacity';
import type { components as inb } from '../../api/generated/mfc-inbound';
import { useApi } from '../../app/ApiContext';
import { messages } from '../../shared/messages';

type Worker = cap['schemas']['Worker'];
type TaskException = inb['schemas']['TaskException'];

const m = messages.workLog;
const act = messages.workers.activities;
const none = messages.none;

/** 서울 날짜(yyyy-MM-dd) */
export const seoulToday = (now: Date = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(now);
/** 서울 하루 [from, to) — UTC ISO */
export const seoulDayRange = (date: string) => {
  const from = new Date(`${date}T00:00:00+09:00`);
  return { from: from.toISOString(), to: new Date(from.getTime() + 24 * 3600 * 1000).toISOString() };
};

const workerName = (w: Worker) => w.name ?? w.displayName ?? w.workerId ?? none;
const label = (map: Readonly<Record<string, string>>, v: string | null | undefined) => (v ? (map[v] ?? v) : none);

export function WorkLogMenu({ mfcId }: { readonly mfcId: string }) {
  const [tab, setTab] = useState<'all' | 'exceptions'>('all');
  const [date, setDate] = useState(seoulToday());
  return (
    <div className="space-y-4">
      <p className="text-sm opacity-70">{m.intro}</p>
      <div className="flex flex-wrap items-end gap-3">
        <div role="tablist" className="tabs tabs-box">
          <button type="button" role="tab" className={`tab ${tab === 'all' ? 'tab-active' : ''}`} onClick={() => setTab('all')} data-testid="worklog-tab-all">
            {m.tabs.all}
          </button>
          <button type="button" role="tab" className={`tab ${tab === 'exceptions' ? 'tab-active' : ''}`} onClick={() => setTab('exceptions')} data-testid="worklog-tab-exceptions">
            {m.tabs.exceptions}
          </button>
        </div>
        <label className="flex flex-col gap-1 text-sm">
          {act.date}
          <input type="date" className="input input-sm" value={date} max={seoulToday()} onChange={(e) => e.target.value && setDate(e.target.value)} />
        </label>
        {date !== seoulToday() && (
          <button type="button" className="btn btn-sm" onClick={() => setDate(seoulToday())}>
            {act.today}
          </button>
        )}
      </div>
      {tab === 'all' ? <CenterActivities mfcId={mfcId} date={date} /> : <Exceptions mfcId={mfcId} date={date} />}
    </div>
  );
}

function CenterActivities({ mfcId, date }: { readonly mfcId: string; readonly date: string }) {
  const api = useApi();
  const [who, setWho] = useState('');
  const [type, setType] = useState('');
  const workers = useQuery({
    queryKey: ['workers', mfcId, ''],
    queryFn: async () => (await request('GET', api.capacity.GET('/mfcs/{mfcId}/workers', { params: { path: { mfcId }, query: {} } }))).items ?? [],
  });
  const list = useMemo(() => (workers.data ?? []).filter((w): w is Worker & { workerId: string } => !!w.workerId), [workers.data]);
  const per = useQueries({
    queries: list.map((w) => ({
      queryKey: ['worker-activities', mfcId, w.workerId, date],
      queryFn: () => request('GET', api.capacity.GET('/mfcs/{mfcId}/workers/{workerId}/activities', { params: { path: { mfcId, workerId: w.workerId }, query: { date } } })),
    })),
  });
  const loading = per.some((q) => q.isPending);
  const failed = list.filter((_, i) => per[i]?.isError).map(workerName);
  const view = useMemo(() => {
    const rows: { at: string; worker: string; workerId: string; it: NonNullable<(typeof per)[number]['data']>['items'][number] }[] = [];
    const byWorker: { worker: string; workerId: string; count: number; qty: number; rejected: number }[] = [];
    const byType = new Map<string, { count: number; qty: number }>();
    const unavailable = new Set<string>();
    list.forEach((w, i) => {
      const r = per[i]?.data;
      if (!r) return;
      r.unavailableSources.forEach((s) => unavailable.add(s));
      let count = 0;
      let qty = 0;
      for (const t of r.totals) {
        count += t.count;
        qty += t.qty;
        const cur = byType.get(t.activityType) ?? { count: 0, qty: 0 };
        byType.set(t.activityType, { count: cur.count + t.count, qty: cur.qty + t.qty });
      }
      const rejected = r.items.filter((it) => it.result === 'REJECTED').length;
      if (count > 0 || r.items.length > 0) byWorker.push({ worker: workerName(w), workerId: w.workerId, count, qty, rejected });
      for (const it of r.items) rows.push({ at: it.at, worker: workerName(w), workerId: w.workerId, it });
    });
    rows.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
    byWorker.sort((a, b) => b.count - a.count);
    return { rows, byWorker, byType: [...byType.entries()].sort((a, b) => b[1].count - a[1].count), unavailable: [...unavailable] };
  }, [list, per]);
  const shown = view.rows.filter((r) => (!who || r.workerId === who) && (!type || r.it.activityType === type));
  return (
    <QueryState state={toUiState(workers)} onRetry={() => void workers.refetch()}>
      {() => (
        <div className="space-y-4" data-testid="worklog-all">
          {loading && <p className="text-sm opacity-70">{m.loading(per.filter((q) => !q.isPending).length, list.length)}</p>}
          {failed.length > 0 && (
            <p role="alert" className="alert alert-warning text-sm">
              {m.workerFailed(failed.join(', '))}
            </p>
          )}
          {view.unavailable.length > 0 && (
            <p role="alert" className="alert alert-warning text-sm">
              {act.unavailable(view.unavailable.join(', '))}
            </p>
          )}
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-box bg-base-100 p-4">
              <h2 className="mb-2 font-semibold">{m.byWorker}</h2>
              {view.byWorker.length === 0 ? (
                <p className="text-sm opacity-70">{loading ? '…' : act.empty}</p>
              ) : (
                <table className="table table-xs">
                  <thead>
                    <tr>
                      <th>{m.col.worker}</th>
                      <th>{act.col.count}</th>
                      <th>{act.col.qty}</th>
                      <th>{m.col.rejected}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {view.byWorker.map((w) => (
                      <tr key={w.workerId} className="cursor-pointer hover" onClick={() => setWho(who === w.workerId ? '' : w.workerId)} data-testid="worklog-worker">
                        <td className={who === w.workerId ? 'font-semibold' : ''}>{w.worker}</td>
                        <td>{w.count}</td>
                        <td>{w.qty}</td>
                        <td className={w.rejected > 0 ? 'text-error' : ''}>{w.rejected}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            <div className="rounded-box bg-base-100 p-4">
              <h2 className="mb-2 font-semibold">{act.totals}</h2>
              {view.byType.length === 0 ? (
                <p className="text-sm opacity-70">{loading ? '…' : act.empty}</p>
              ) : (
                <table className="table table-xs">
                  <thead>
                    <tr>
                      <th>{act.col.type}</th>
                      <th>{act.col.count}</th>
                      <th>{act.col.qty}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {view.byType.map(([t, v]) => (
                      <tr key={t} className="cursor-pointer hover" onClick={() => setType(type === t ? '' : t)} data-testid="worklog-type">
                        <td className={type === t ? 'font-semibold' : ''}>{label(act.type, t)}</td>
                        <td>{v.count}</td>
                        <td>{v.qty}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <p className="mt-1 text-xs opacity-70">{act.rejectedNote}</p>
            </div>
          </div>
          <div className="rounded-box bg-base-100 p-4">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <h2 className="font-semibold">{m.timeline(shown.length)}</h2>
              <select className="select select-sm w-auto" value={who} onChange={(e) => setWho(e.target.value)} aria-label={m.col.worker}>
                <option value="">{m.allWorkers}</option>
                {list.map((w) => (
                  <option key={w.workerId} value={w.workerId}>
                    {workerName(w)}
                  </option>
                ))}
              </select>
              <select className="select select-sm w-auto" value={type} onChange={(e) => setType(e.target.value)} aria-label={act.col.type}>
                <option value="">{m.allTypes}</option>
                {view.byType.map(([t]) => (
                  <option key={t} value={t}>
                    {label(act.type, t)}
                  </option>
                ))}
              </select>
            </div>
            {shown.length === 0 ? (
              <p data-state="empty" className="text-sm opacity-70">
                {loading ? '…' : act.empty}
              </p>
            ) : (
              <div className="max-h-[60vh] overflow-auto">
                <table className="table table-xs table-pin-rows">
                  <thead>
                    <tr>
                      <th>{act.col.at}</th>
                      <th>{m.col.worker}</th>
                      <th>{act.col.type}</th>
                      <th>{act.col.ref}</th>
                      <th>{act.col.sku}</th>
                      <th>{act.col.qty}</th>
                      <th>{act.col.result}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((r, i) => (
                      <tr key={`${r.workerId}-${r.it.source}-${r.it.refId}-${i}`} data-testid="worklog-row" className={r.it.result === 'REJECTED' ? 'text-error' : ''}>
                        <td className="whitespace-nowrap">{formatSeoul(r.at)}</td>
                        <td>{r.worker}</td>
                        <td>{label(act.type, r.it.activityType)}</td>
                        <td className="font-mono">{r.it.taskId ?? r.it.refId}</td>
                        <td className="font-mono">{r.it.sku ?? none}</td>
                        <td>{r.it.qty ?? none}</td>
                        <td>{label(act.result, r.it.result)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </QueryState>
  );
}

function Exceptions({ mfcId, date }: { readonly mfcId: string; readonly date: string }) {
  const api = useApi();
  const range = seoulDayRange(date);
  const workers = useQuery({
    queryKey: ['workers', mfcId, ''],
    queryFn: async () => (await request('GET', api.capacity.GET('/mfcs/{mfcId}/workers', { params: { path: { mfcId }, query: {} } }))).items ?? [],
  });
  const names = new Map((workers.data ?? []).map((w) => [w.workerId, workerName(w)]));
  const query = useQuery({
    queryKey: ['task-exceptions', mfcId, date],
    queryFn: async () => {
      // 커서로 끝까지(쪽 200) — 하루치라 많지 않다
      const out: TaskException[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < 20; page++) {
        const r = await request('GET', api.inbound.GET('/task-exceptions', { params: { query: { mfcId, from: range.from, to: range.to, size: 200, ...(cursor ? { cursor } : {}) } } }));
        out.push(...(r.items ?? []));
        cursor = r.nextCursor ?? undefined;
        if (!cursor) break;
      }
      return out;
    },
  });
  return (
    <QueryState state={toUiState(query)} onRetry={() => void query.refetch()}>
      {(items) =>
        items.length === 0 ? (
          <p data-state="empty" className="text-sm opacity-70">
            {m.exceptionsEmpty}
          </p>
        ) : (
          <div className="overflow-x-auto rounded-box bg-base-100 p-4" data-testid="worklog-exceptions">
            <table className="table table-xs">
              <thead>
                <tr>
                  <th>{act.col.at}</th>
                  <th>{m.col.reporter}</th>
                  <th>{m.col.target}</th>
                  <th>{m.col.reason}</th>
                  <th>{act.col.sku}</th>
                  <th>{act.col.qty}</th>
                  <th>{m.col.location}</th>
                  <th>{m.col.apply}</th>
                  <th>{m.col.quarantine}</th>
                  <th>{m.col.note}</th>
                </tr>
              </thead>
              <tbody>
                {items.map((e) => (
                  <tr key={e.exceptionId} data-testid="worklog-exception" className={e.applyStatus === 'REJECTED' ? 'text-error' : ''}>
                    <td className="whitespace-nowrap">{formatSeoul(e.reportedAt)}</td>
                    <td>{names.get(e.reportedBy) ?? e.reportedBy}</td>
                    <td>
                      {label(m.targetType, e.targetType)} <span className="font-mono">{e.targetId}</span>
                    </td>
                    <td>{label(m.reason, e.reason)}</td>
                    <td className="font-mono">{e.sku ?? none}</td>
                    <td>{e.qty ?? none}</td>
                    <td className="font-mono">{e.locationCode ?? none}</td>
                    <td>
                      {label(m.apply, e.applyStatus)}
                      {e.rejectReason ? ` — ${e.rejectReason}` : ''}
                    </td>
                    <td className="font-mono">{e.quarantineTaskId ?? none}</td>
                    <td>{e.note ?? none}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      }
    </QueryState>
  );
}
