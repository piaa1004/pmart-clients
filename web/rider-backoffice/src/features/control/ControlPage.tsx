// 위치 모니터링(관제) — delivery-tracking `GET /rider-locations?mfcId=`(0.8.0, RIDER_OPS·OPERATOR_ADMIN — 그 밖 403).
// 정해진 것(ADR-0068): 운행 중 라이더의 현재 위치만(이동 이력 없음), 10초마다 다시 불러오기(SSE 는 다음).
// 위치 상태는 서버 값으로만: location 없음 → 위치 없음, stale(3분 넘게 안 옴) → 끊김, 그 밖 정상(+ 서버 GPS 품질). 화면이 기준을 만들지 않는다.
import { useQuery } from '@tanstack/react-query';
import { useCallback, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';

import { request } from '@pmart/web-core';
import { formatSeoul, QueryState, toUiState } from '@pmart/web-ui';
import type { components } from '../../api/generated/delivery-tracking';
import { useApi } from '../../app/ApiContext';
import { messages as common } from '../../shared/messages';
import { CenterSelect, useCenterParam, useCenters } from './centers';
import { KakaoRiderMap, type MapRider } from './KakaoRiderMap';
import { controlMessages as m } from './messages';

export type ControlRider = components['schemas']['ControlRider'];
export const REFRESH_MS = 10_000;

const none = common.none;
const when = (iso: string | null | undefined) => (iso ? formatSeoul(iso) : none);
const name = (map: Readonly<Record<string, string>>, v: string | null | undefined) => (v ? (map[v] ?? v) : none);

export type LocationTone = 'none' | 'stale' | 'ok';
export const toneOf = (r: ControlRider): LocationTone => (!r.location ? 'none' : r.stale ? 'stale' : 'ok');
export const isDelivering = (r: ControlRider) => r.activeDeliveries.length > 0;

/** 센터의 운행 중 라이더(10초마다). mfcId 가 비면 부르지 않는다(서버 필수 값). */
export function useRiderLocations(mfcId: string) {
  const api = useApi();
  return useQuery({
    queryKey: ['rider-locations', mfcId],
    enabled: mfcId !== '',
    refetchInterval: REFRESH_MS,
    queryFn: () => request('GET', api.tracking.GET('/rider-locations', { params: { query: { mfcId } } })),
  });
}

function StatusBadge({ rider }: { readonly rider: ControlRider }) {
  const tone = toneOf(rider);
  if (tone === 'none') return <span className="badge badge-ghost badge-sm">{m.status.none}</span>;
  if (tone === 'stale') return <span className="badge badge-warning badge-sm">{m.status.stale(rider.staleSinceSeconds)}</span>;
  const q = rider.location?.quality;
  return (
    <span className="flex flex-wrap items-center gap-1">
      <span className="badge badge-success badge-sm">{m.status.ok}</span>
      {q && q !== 'GOOD' && <span className="badge badge-outline badge-sm">{name(m.quality, q)}</span>}
    </span>
  );
}

type Filter = 'all' | 'delivering' | 'stale';

export function ControlMenu({ menuKey }: { readonly menuKey: string }) {
  const [mfcId, setMfcId] = useCenterParam();
  const [params, setParams] = useSearchParams();
  const rawFilter = params.get('filter');
  const filter: Filter = rawFilter === 'delivering' || rawFilter === 'stale' ? rawFilter : 'all';
  const setFilter = (f: Filter) => {
    const p = new URLSearchParams(params);
    if (f === 'all') p.delete('filter');
    else p.set('filter', f);
    setParams(p);
  };
  const [selected, setSelected] = useState<string | null>(null);
  const centers = useCenters();
  const center = (centers.data?.items ?? []).find((c) => c.centerId === mfcId);
  const centerPoint = center?.coordinates?.lat != null && center.coordinates.lng != null ? { lat: center.coordinates.lat, lng: center.coordinates.lng } : null;
  const query = useRiderLocations(mfcId);
  const onSelect = useCallback((id: string) => setSelected(id), []);

  return (
    <section className="space-y-4" data-menu={menuKey}>
      <h1 className="text-xl font-bold">{m.title}</h1>
      <p className="text-sm opacity-70">{m.intro}</p>
      <div className="flex flex-wrap items-end gap-3 rounded-box bg-base-100 p-3">
        <CenterSelect value={mfcId} onChange={setMfcId} />
        <div role="tablist" className="tabs tabs-box w-fit">
          {(['all', 'delivering', 'stale'] as const).map((f) => (
            <button key={f} type="button" role="tab" aria-selected={f === filter} className={`tab ${f === filter ? 'tab-active' : ''}`} onClick={() => setFilter(f)}>
              {m.filter[f]}
            </button>
          ))}
        </div>
        <span className="text-xs opacity-70">{m.refreshNote}</span>
      </div>
      {!mfcId ? (
        <p role="status" className="alert text-sm">
          {m.needCenter}
        </p>
      ) : (
        <QueryState state={toUiState(query)} onRetry={() => void query.refetch()}>
          {(data) => <ControlBody data={data} filter={filter} centerPoint={centerPoint} selected={selected} onSelect={onSelect} />}
        </QueryState>
      )}
    </section>
  );
}

function ControlBody({
  data,
  filter,
  centerPoint,
  selected,
  onSelect,
}: {
  readonly data: { readonly asOf: string; readonly items: readonly ControlRider[] };
  readonly filter: Filter;
  readonly centerPoint: { readonly lat: number; readonly lng: number } | null;
  readonly selected: string | null;
  readonly onSelect: (id: string) => void;
}) {
  const rows = data.items.filter((r) => (filter === 'delivering' ? isDelivering(r) : filter === 'stale' ? toneOf(r) !== 'ok' : true));
  const mapRiders: MapRider[] = useMemo(
    () =>
      rows.flatMap((r) =>
        r.location?.lat != null && r.location.lng != null
          ? [{ riderId: r.riderId, lat: r.location.lat, lng: r.location.lng, tone: toneOf(r) === 'stale' ? 'stale' : isDelivering(r) ? 'delivering' : 'ok', label: r.nameMasked ?? r.riderId }]
          : [],
      ),
    [rows],
  );
  return (
    <div className="space-y-3">
      <p className="text-xs opacity-70">
        {`${m.asOf(when(data.asOf))} · ${m.count(data.items.length)} · ${m.cap} ${m.staleRule}`}
      </p>
      <KakaoRiderMap center={centerPoint} riders={mapRiders} onSelect={onSelect} />
      {data.items.length === 0 ? (
        <p data-state="empty" className="p-4 opacity-70">
          {m.empty}
        </p>
      ) : rows.length === 0 ? (
        <p data-state="empty" className="p-4 opacity-70">
          {m.emptyFiltered}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="table table-sm rounded-box bg-base-100">
            <thead>
              <tr>
                <th>{m.col.rider}</th>
                <th>{m.col.vehicle}</th>
                <th>{m.col.dispatch}</th>
                <th>{m.col.restriction}</th>
                <th>{m.col.status}</th>
                <th>{m.col.last}</th>
                <th>{m.col.deliveries}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.riderId} data-testid="control-row" className={r.riderId === selected ? 'bg-info/10' : toneOf(r) === 'stale' ? 'bg-warning/10' : ''}>
                  <td>
                    <Link className="link" to={`/riders/${encodeURIComponent(r.riderId)}`}>
                      {r.nameMasked ?? r.riderId}
                    </Link>
                    <span className="ml-1 font-mono text-xs opacity-60">{r.riderId}</span>
                  </td>
                  <td>{r.vehicleType ?? none}</td>
                  <td>{r.newDispatchEnabled ? m.dispatchOn : m.dispatchOff}</td>
                  <td>{r.restriction && r.restriction !== 'NORMAL' ? <span className="badge badge-error badge-sm">{r.restriction}</span> : none}</td>
                  <td>
                    <StatusBadge rider={r} />
                  </td>
                  <td>{when(r.location?.receivedAt ?? r.location?.recordedAt)}</td>
                  <td>
                    {r.activeDeliveries.length === 0 ? (
                      <span className="opacity-60">{m.noDeliveries}</span>
                    ) : (
                      <ul className="space-y-1">
                        {r.activeDeliveries.map((d) => (
                          <li key={d.deliveryId} className="text-xs">
                            <Link className="link font-mono" to={`/deliveries/${encodeURIComponent(d.deliveryId)}`}>
                              {d.deliveryId}
                            </Link>
                            {` · ${name(m.stage, d.stage)}`}
                            {(d.etaPickup || d.etaDrop) && ` · ${m.eta(d.etaPickup ? formatSeoul(d.etaPickup) : null, d.etaDrop ? formatSeoul(d.etaDrop) : null)}`}
                          </li>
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
  );
}
