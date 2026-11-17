// 센터 고르기(위치 모니터링·대시보드 공통) — center-master `GET /centers?type=MFC`. 고른 센터는 주소 쿼리 `mfcId` 에 둔다.
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';

import { request } from '@pmart/web-core';
import type { components } from '../../api/generated/center-master';
import { useApi } from '../../app/ApiContext';
import { controlMessages as m } from './messages';

export type Center = components['schemas']['Center'];

export function useCenters() {
  const api = useApi();
  return useQuery({
    queryKey: ['centers', 'MFC'],
    staleTime: 5 * 60_000,
    queryFn: () => request('GET', api.center.GET('/centers', { params: { query: { type: 'MFC', size: 100 } } })),
  });
}

/** 주소의 `mfcId` 와 바꾸는 함수 */
export function useCenterParam(): [string, (mfcId: string) => void] {
  const [params, setParams] = useSearchParams();
  const mfcId = params.get('mfcId') ?? '';
  return [
    mfcId,
    (next) => {
      const p = new URLSearchParams(params);
      if (next) p.set('mfcId', next);
      else p.delete('mfcId');
      setParams(p);
    },
  ];
}

export function CenterSelect({ value, onChange }: { readonly value: string; readonly onChange: (mfcId: string) => void }) {
  const centers = useCenters();
  const items = centers.data?.items ?? [];
  return (
    <label className="flex flex-col gap-1 text-sm">
      {m.center}
      <select className="select select-sm w-56" value={value} onChange={(e) => onChange(e.target.value)} disabled={centers.isPending}>
        <option value="">{m.chooseCenter}</option>
        {items.map((c) => (
          <option key={c.centerId} value={c.centerId}>
            {c.name ?? c.centerId}
          </option>
        ))}
        {/* 주소에 있는 센터가 목록에 없으면(목록 실패 등) 코드로라도 보인다 */}
        {value && !items.some((c) => c.centerId === value) && <option value={value}>{value}</option>}
      </select>
      {centers.isError && (
        <span role="alert" className="text-xs text-error">
          {m.centersFailed}
        </span>
      )}
    </label>
  );
}
