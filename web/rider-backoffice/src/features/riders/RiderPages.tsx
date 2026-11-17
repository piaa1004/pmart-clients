// 라이더 목록·상세(라이더 운영 — RIDER_OPS·OPERATOR_ADMIN). 기본 백오피스(web/backoffice features/riders/RiderPages)에서 옮겨 와 고쳤다(ADR-0068).
// - 목록 `GET /riders`(rider 0.4.0, BOD-3): 라이더 ID·전화 완전 일치(이름 검색 없음) + 제한·운행·운행 센터·수단 거르기, 정렬, 쪽(page 0부터·hasNext). 조건은 URL 쿼리.
//   기본 백오피스와 달리 조건 없이도 최근 가입 순으로 바로 보인다(라이더 목록 메뉴).
// - 상세(탭은 URL `tab`): 기본 정보 `GET /riders/{id}`(이름·전화 가린 값, 원문은 사유 + `POST …/pii-reveals` — ADR-0062),
//   계정 제한 `GET/POST /riders/{id}/restrictions`(X-Expected-Version = 라이더 version, BOD-6 — 보내기 전 확인 창),
//   배송 이력 execution `GET /deliveries?riderId=`, 수행료 execution `GET /rider-earnings`(서버 금액·합계 그대로), 운행시간 execution `GET /rider-operating-time`(최대 31일).
// - 가입 승인 상태(signupStatus·signupDecidedBy)는 rider 0.9.0(백엔드 아직 합치기 전) — 없으면 "—"(승인으로 지어내지 않는다).
// - 정산계좌 등록 여부·약관 동의 이력은 직원용 API 에 없다 — 보여 주지 않는다.
// 이름·전화는 개인정보 — 목록은 가린 값, 상세는 기본 가림, 원문은 이 화면 메모리에만(저장·로그 없음). 제한 사유에는 개인정보를 적지 않는다(계약 설명).
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, Route, Routes, useParams, useSearchParams } from 'react-router';

import { request } from '@pmart/web-core';
import { QueryState, toUiState, useCommand } from '@pmart/web-ui';
import { commandParams } from '../../api/command';
import type { components } from '../../api/generated/rider';
import { useApi } from '../../app/ApiContext';
import { CommandFeedback } from '../../shared/Feedback';
import { messages } from '../../shared/messages';
import { deliveryMessages } from '../deliveries/messages';
import { addSeoulDays, Facts, isSeoulDate, label, seoulToday, spanDays, text, when, won } from '../../shared/ops';
import { riderMessages as m } from './messages';
import { ReviewTable } from './RestrictionReviewPage';

type Restriction = components['schemas']['AccountRestriction'];
type VehicleType = components['schemas']['VehicleType'];
type OperatingStatus = components['schemas']['OperatingStatus'];
type Sort = keyof typeof m.sortName;
type PiiField = components['schemas']['RiderPiiField'];
type StaffRiderDetail = components['schemas']['StaffRiderDetail'];
type RestrictionRecord = components['schemas']['RiderRestrictionRecord'];
type RestrictionChange = components['schemas']['RiderRestrictionChange'];

const none = messages.none;
const RESTRICTIONS = Object.keys(m.restrictionName) as Restriction[];
const VEHICLES = Object.keys(m.vehicleName) as VehicleType[];
const OPERATING = Object.keys(m.operatingName) as OperatingStatus[];
const SORTS = Object.keys(m.sortName) as Sort[];
const MAX_REASON = 500;
const PAGE_SIZE = 20;
const MAX_TIME_DAYS = 31;
const digits = (v: string) => v.replace(/\D/g, '');
const pick = <T extends string>(all: readonly T[], v: string | null): T | undefined => all.find((x) => x === v);

export function RidersMenu({ menuKey }: { readonly menuKey: string }) {
  return (
    <div className="contents" data-menu={menuKey}>
      <Routes>
        <Route index element={<RiderListPage />} />
        <Route path=":riderId" element={<RiderDetailPage />} />
      </Routes>
    </div>
  );
}

// ───────────── 상태 배지(가입 승인 화면도 쓴다) ─────────────

const RESTRICTION_TONE: Readonly<Record<string, string>> = {
  NORMAL: 'badge-ghost',
  DISPATCH_RESTRICTED: 'badge-warning',
  SUSPENDED: 'badge-error',
  TERMINATED: 'badge-neutral',
};
const SIGNUP_TONE: Readonly<Record<string, string>> = { APPROVED: 'badge-success', PENDING: 'badge-warning', REJECTED: 'badge-error' };

function Badge({ names, tones, value, testId }: { readonly names: Readonly<Record<string, string>>; readonly tones: Readonly<Record<string, string>>; readonly value: string | null | undefined; readonly testId?: string }) {
  if (!value) return <span data-testid={testId}>{none}</span>;
  return (
    <span className={`badge badge-sm whitespace-nowrap ${tones[value] ?? 'badge-ghost'}`} data-testid={testId} data-value={value}>
      {label(names, value)}
    </span>
  );
}

export const RestrictionBadge = ({ value }: { readonly value: string | null | undefined }) => <Badge names={m.restrictionName} tones={RESTRICTION_TONE} value={value} testId="restriction-badge" />;
export const OperatingBadge = ({ value }: { readonly value: string | null | undefined }) => (
  <Badge names={m.operatingName} tones={{ ON_DUTY: 'badge-info', OFF_DUTY: 'badge-ghost' }} value={value} testId="operating-badge" />
);
/** 가입 승인 상태(rider 0.9.0). 응답에 없으면(예전 서버) "—" — 승인으로 지어내지 않는다. */
export const SignupBadge = ({ value }: { readonly value: string | null | undefined }) => <Badge names={m.signupStatusName} tones={SIGNUP_TONE} value={value} testId="signup-badge" />;

// ───────────── 목록 ─────────────

interface Filter {
  readonly riderId: string;
  readonly phone: string;
  readonly restriction: string;
  readonly operatingStatus: string;
  readonly operatingMfcId: string;
  readonly vehicleType: string;
  readonly sort: Sort;
}

const EMPTY_FILTER: Filter = { riderId: '', phone: '', restriction: '', operatingStatus: '', operatingMfcId: '', vehicleType: '', sort: 'JOINED_DESC' };

function RiderListPage() {
  const api = useApi();
  const [params, setParams] = useSearchParams();
  const applied: Filter = {
    riderId: params.get('riderId') ?? '',
    phone: params.get('phone') ?? '',
    restriction: pick(RESTRICTIONS, params.get('restriction')) ?? '',
    operatingStatus: pick(OPERATING, params.get('operatingStatus')) ?? '',
    operatingMfcId: params.get('operatingMfcId') ?? '',
    vehicleType: pick(VEHICLES, params.get('vehicleType')) ?? '',
    sort: pick(SORTS, params.get('sort')) ?? 'JOINED_DESC',
  };
  const page = Math.max(0, Number(params.get('page') ?? 0) || 0);
  const [draft, setDraft] = useState<Filter>(applied);
  const phoneBad = (v: string) => v !== '' && (digits(v).length < 10 || digits(v).length > 11);
  const query = useQuery({
    queryKey: ['riders', 'list', applied, page],
    queryFn: () =>
      request(
        'GET',
        api.riders.GET('/riders', {
          params: {
            query: {
              size: PAGE_SIZE,
              page,
              sort: applied.sort,
              ...(applied.riderId ? { riderId: applied.riderId } : {}),
              ...(applied.phone && !phoneBad(applied.phone) ? { phone: digits(applied.phone) } : {}),
              ...(applied.restriction ? { restriction: applied.restriction as Restriction } : {}),
              ...(applied.operatingStatus ? { operatingStatus: applied.operatingStatus as OperatingStatus } : {}),
              ...(applied.operatingMfcId ? { operatingMfcId: applied.operatingMfcId } : {}),
              ...(applied.vehicleType ? { vehicleType: applied.vehicleType as VehicleType } : {}),
            },
          },
        }),
      ),
  });
  const go = (f: Filter, p: number) =>
    setParams({
      ...(f.riderId.trim() ? { riderId: f.riderId.trim() } : {}),
      ...(f.phone.trim() ? { phone: f.phone.trim() } : {}),
      ...(f.restriction ? { restriction: f.restriction } : {}),
      ...(f.operatingStatus ? { operatingStatus: f.operatingStatus } : {}),
      ...(f.operatingMfcId.trim() ? { operatingMfcId: f.operatingMfcId.trim() } : {}),
      ...(f.vehicleType ? { vehicleType: f.vehicleType } : {}),
      ...(f.sort !== 'JOINED_DESC' ? { sort: f.sort } : {}),
      ...(p > 0 ? { page: String(p) } : {}),
    });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!phoneBad(draft.phone)) go(draft, 0);
  };
  const select = (key: keyof Filter, labelText: string, options: readonly string[], names: Readonly<Record<string, string>>, withAny = true) => (
    <label className="text-sm">
      {labelText}
      <select className="select select-sm mt-1 block" value={draft[key]} onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))}>
        {withAny && <option value="">{m.any}</option>}
        {options.map((o) => (
          <option key={o} value={o}>
            {names[o] ?? o}
          </option>
        ))}
      </select>
    </label>
  );
  const input = (key: 'riderId' | 'phone' | 'operatingMfcId', labelText: string, numeric = false) => (
    <label className="text-sm">
      {labelText}
      <input
        className="input input-sm mt-1 block"
        autoComplete="off"
        {...(numeric ? { inputMode: 'numeric' as const } : {})}
        value={draft[key]}
        onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))}
      />
    </label>
  );
  return (
    <section className="space-y-4">
      <h1 className="text-xl font-bold">{m.title}</h1>
      <p className="text-sm opacity-70">{m.intro}</p>
      <form className="flex flex-wrap items-end gap-2 rounded-box bg-base-100 p-4" onSubmit={submit} aria-label={m.search}>
        {input('riderId', m.riderId)}
        {input('phone', m.phone, true)}
        {select('restriction', m.restriction, RESTRICTIONS, m.restrictionName)}
        {select('operatingStatus', m.operatingStatus, OPERATING, m.operatingName)}
        {input('operatingMfcId', m.operatingMfcId)}
        {select('vehicleType', m.vehicle, VEHICLES, m.vehicleName)}
        {select('sort', m.sort, SORTS, m.sortName, false)}
        <button type="submit" className="btn btn-sm" disabled={phoneBad(draft.phone)}>
          {m.search}
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => {
            setDraft(EMPTY_FILTER);
            setParams({});
          }}
        >
          {m.reset}
        </button>
        {phoneBad(draft.phone) && <p className="w-full text-xs text-error">{m.phoneInvalid}</p>}
      </form>
      <QueryState state={toUiState(query, (r) => (r.items ?? []).length === 0)} onRetry={() => void query.refetch()} emptyText={m.empty}>
        {(r) => (
          <>
            <div className="overflow-x-auto">
              <table className="table table-sm rounded-box bg-base-100">
                <thead>
                  <tr>
                    <th>{m.riderId}</th>
                    <th>{m.name}</th>
                    <th>{m.pii.fieldName.PHONE}</th>
                    <th>{m.vehicle}</th>
                    <th>{m.operating}</th>
                    <th>{m.mfc}</th>
                    <th>{m.restriction}</th>
                    <th>{m.signupStatus}</th>
                    <th>{m.joinedAt}</th>
                  </tr>
                </thead>
                <tbody>
                  {(r.items ?? []).map((x, i) => (
                    <tr key={x.riderId ?? `rider-${i}`} data-testid="rider-row">
                      <td>
                        <Link className="link font-mono" to={`/riders/${encodeURIComponent(x.riderId ?? '')}`}>
                          {text(x.riderId)}
                        </Link>
                      </td>
                      <td>{text(x.nameMasked)}</td>
                      <td>{text(x.phoneMasked)}</td>
                      <td>{label(m.vehicleName, x.vehicleType)}</td>
                      <td>
                        <OperatingBadge value={x.operatingStatus} />
                      </td>
                      <td>{text(x.operatingMfcId)}</td>
                      <td>
                        <RestrictionBadge value={x.restriction} />
                        {x.restrictionUntil && <span className="ml-1 text-xs opacity-70">{`~ ${when(x.restrictionUntil)}`}</span>}
                      </td>
                      <td>
                        <SignupBadge value={x.signupStatus} />
                      </td>
                      <td>{when(x.joinedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager page={page} hasNext={r.hasNext === true} onGo={(p) => go(applied, p)} />
          </>
        )}
      </QueryState>
    </section>
  );
}

/** 쪽(page 0부터) — 이전/다음. 다음은 서버 hasNext 만 믿는다. */
export function Pager({ page, hasNext, onGo }: { readonly page: number; readonly hasNext: boolean; readonly onGo: (page: number) => void }) {
  return (
    <div className="join">
      <button type="button" className="btn join-item btn-sm" disabled={page === 0} onClick={() => onGo(page - 1)}>
        {m.prev}
      </button>
      <span className="btn join-item btn-sm btn-disabled" data-testid="page-number">
        {page + 1}
      </span>
      <button type="button" className="btn join-item btn-sm" disabled={!hasNext} onClick={() => onGo(page + 1)}>
        {m.next}
      </button>
    </div>
  );
}

// ───────────── 상세 ─────────────

const TABS = Object.keys(m.tabs) as Array<keyof typeof m.tabs>;
type Tab = (typeof TABS)[number];

function RiderDetailPage() {
  const { riderId = '' } = useParams();
  const api = useApi();
  const [params, setParams] = useSearchParams();
  const tab: Tab = pick(TABS, params.get('tab')) ?? 'basic';
  const detail = useQuery({
    queryKey: ['riders', 'detail', riderId],
    queryFn: () => request('GET', api.riders.GET('/riders/{riderId}', { params: { path: { riderId } } })),
  });
  return (
    <section className="max-w-6xl space-y-4">
      <Link className="link text-sm" to="/riders">
        {m.back}
      </Link>
      <h1 className="text-xl font-bold">{m.detailTitle(riderId)}</h1>
      <div role="tablist" className="tabs tabs-box w-fit">
        {TABS.map((t) => (
          // 탭을 바꾸면 그 탭의 조건(기간·쪽)만 남기지 않고 새로 시작한다
          <button key={t} type="button" role="tab" aria-selected={t === tab} className={`tab ${t === tab ? 'tab-active' : ''}`} onClick={() => setParams(t === 'basic' ? {} : { tab: t })}>
            {m.tabs[t]}
          </button>
        ))}
      </div>
      {tab === 'basic' && (
        <QueryState state={toUiState(detail)} onRetry={() => void detail.refetch()}>
          {(r) => <RiderBasic key={r.riderId} rider={r} />}
        </QueryState>
      )}
      {/* 계정 제한의 X-Expected-Version = 지금 라이더 version(이력 응답의 version, 없으면 상세의 version — BOD-6) */}
      {tab === 'restriction' && <Restrictions riderId={riderId} detailVersion={detail.data?.version} />}
      {tab === 'deliveries' && <DeliveriesOfRider riderId={riderId} />}
      {tab === 'earnings' && <EarningsOfRider riderId={riderId} />}
      {tab === 'time' && <OperatingTimeOfRider riderId={riderId} />}
    </section>
  );
}

const PII_FIELDS: readonly PiiField[] = ['NAME', 'PHONE'];

/**
 * 기본 정보(`GET /riders/{id}`): 이름·전화는 서버가 가린 값. 원문은 사유 + `POST …/pii-reveals`(열람 기록이 남은 뒤 고른 항목만).
 * 받은 원문은 이 컴포넌트 메모리에만(저장·로그 없음) — "다시 가리기"·화면 이동이면 사라진다. 503·결과 불명은 같은 키 재전송.
 */
function RiderBasic({ rider }: { readonly rider: StaffRiderDetail }) {
  const api = useApi();
  const [fields, setFields] = useState<readonly PiiField[]>(PII_FIELDS);
  const [reason, setReason] = useState('');
  const reveal = useCommand(async (v: { reason: string; fields: readonly PiiField[] }, key) =>
    request('POST', api.riders.POST('/riders/{riderId}/pii-reveals', { ...commandParams(key, { path: { riderId: rider.riderId ?? '' } }), body: { reason: v.reason, fields: [...v.fields] } })),
  );
  const opened = reveal.phase.kind === 'done' ? reveal.phase.result : null;
  const isOpen = (f: PiiField) => opened?.fields?.includes(f) ?? false;
  const reasonOk = reason.trim().length >= 2 && reason.trim().length <= 200;
  const op = rider.operating;
  return (
    <>
      <p className="text-xs opacity-60">{m.pii.note}</p>
      <Facts
        testId="rider-basic"
        rows={[
          [m.name, <span key="n" data-testid="rider-name" data-masked={!isOpen('NAME')}>{isOpen('NAME') ? text(opened?.name) : text(rider.nameMasked)}</span>],
          [m.pii.fieldName.PHONE, <span key="p" data-testid="rider-phone" data-masked={!isOpen('PHONE')}>{isOpen('PHONE') ? text(opened?.phone) : text(rider.phoneMasked)}</span>],
          [m.vehicle, label(m.vehicleName, rider.vehicleType)],
          [m.operating, <span key="o"><OperatingBadge value={op?.status} />{op?.mfcId ? ` ${op.mfcId}` : ''}</span>],
          [m.newDispatch, op?.newDispatchEnabled === undefined ? none : op.newDispatchEnabled ? 'O' : 'X'],
          [m.activeDeliveries, text(op?.activeDeliveryCount)],
          [m.areas, (rider.deliveryAreas ?? []).map((a) => `${a.mfcId ?? ''}${a.zoneId ? `/${a.zoneId}` : ''}`).join(', ') || none],
          [m.dispatchMode, label(m.dispatchModeName, rider.settings?.dispatchMode)],
          [m.restriction, <span key="r"><RestrictionBadge value={rider.restriction?.state} />{rider.restriction?.until ? ` ~ ${when(rider.restriction.until)}` : ''}</span>],
          [m.restrictionReason, text(rider.restriction?.reason)],
          [m.signupStatus, <SignupBadge key="s" value={rider.signupStatus} />],
          [m.signupDecidedBy, label(m.decidedByName, rider.signupDecidedBy)],
          [m.lastHeartbeat, when(rider.lastHeartbeatAt)],
          [m.joinedAt, when(rider.joinedAt)],
        ]}
      />
      <p role="note" className="text-xs opacity-70">
        {m.notInApi}
      </p>
      {opened ? (
        <div role="status" className="flex flex-wrap items-center gap-2 text-xs">
          <span>{m.pii.opened(text(opened.piiAccessLogId), when(opened.recordedAt))}</span>
          <button type="button" className="btn btn-xs" onClick={() => reveal.reset()}>
            {m.pii.hide}
          </button>
        </div>
      ) : (
        <form
          className="space-y-2 rounded-box bg-base-100 p-3 text-sm"
          aria-label={m.pii.title}
          onSubmit={(e) => {
            e.preventDefault();
            if (!reasonOk || fields.length === 0) return;
            if (reveal.phase.kind === 'rejected') reveal.reset();
            void reveal.run({ reason: reason.trim(), fields });
          }}
        >
          <h2 className="font-semibold">{m.pii.title}</h2>
          <fieldset className="flex flex-wrap gap-3">
            <legend className="text-xs opacity-70">{m.pii.fields}</legend>
            {PII_FIELDS.map((f) => (
              <label key={f} className="flex items-center gap-1">
                <input
                  type="checkbox"
                  className="checkbox checkbox-xs"
                  checked={fields.includes(f)}
                  onChange={(e) => setFields((cur) => (e.target.checked ? PII_FIELDS.filter((x) => x === f || cur.includes(x)) : cur.filter((x) => x !== f)))}
                />
                {m.pii.fieldName[f]}
              </label>
            ))}
          </fieldset>
          <label className="flex flex-col gap-1">
            {m.pii.reason}
            <input className="input input-sm w-full max-w-md" maxLength={200} autoComplete="off" placeholder={m.pii.reasonHint} value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <button type="submit" className="btn btn-sm" disabled={!reasonOk || fields.length === 0 || reveal.busy}>
            {m.pii.open}
          </button>
          <CommandFeedback command={reveal} />
        </form>
      )}
    </>
  );
}

/** "YYYY-MM-DDTHH:mm"(서울 벽시계) → ISO. */
const seoulLocalToIso = (v: string) => new Date(`${v}:00+09:00`).toISOString();

function RestrictionForm({ riderId, current, version }: { readonly riderId: string; readonly current: Restriction | undefined; readonly version: number | undefined }) {
  const api = useApi();
  const queryClient = useQueryClient();
  const [restriction, setRestriction] = useState<Restriction | ''>('');
  const [until, setUntil] = useState('');
  const [reason, setReason] = useState('');
  const [evidence, setEvidence] = useState('');
  const [approvalRef, setApprovalRef] = useState('');
  /** 확인 창에 띄운 본문(보내기 전) */
  const [confirming, setConfirming] = useState<RestrictionChange | null>(null);

  const change = useCommand(async (body: RestrictionChange, key) => {
    try {
      return await request('POST', api.riders.POST('/riders/{riderId}/restrictions', { ...commandParams(key, { path: { riderId }, version }), body }));
    } finally {
      void queryClient.invalidateQueries({ queryKey: ['riders', 'restrictions', riderId] });
      void queryClient.invalidateQueries({ queryKey: ['riders', 'detail', riderId] }); // version 이 올라간다
      void queryClient.invalidateQueries({ queryKey: ['riders', 'list'] });
    }
  });
  const locked = change.busy;
  const ready = restriction !== '' && restriction !== current && reason.trim() !== '' && version !== undefined;

  return (
    <form
      className="space-y-2 rounded-box bg-base-100 p-4"
      aria-label={m.changeTitle}
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready || locked) return;
        const refs = evidence
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        setConfirming({
          restriction,
          reason: reason.trim(),
          ...(restriction !== 'NORMAL' && until ? { until: seoulLocalToIso(until) } : {}),
          ...(refs.length > 0 ? { evidenceRefs: refs } : {}),
          ...(approvalRef.trim() ? { approvalRef: approvalRef.trim() } : {}),
        });
      }}
    >
      <h2 className="font-bold">{m.changeTitle}</h2>
      <p role="note" className="alert alert-info alert-soft text-sm" data-testid="restriction-policy">
        {m.policy}
      </p>
      <label className="block text-sm">
        {m.newRestriction}
        <select className="select select-sm mt-1 block" value={restriction} disabled={locked} onChange={(e) => setRestriction(e.target.value as Restriction | '')}>
          <option value="">-</option>
          {RESTRICTIONS.map((r) => (
            <option key={r} value={r} disabled={r === current}>
              {m.restrictionName[r]}
            </option>
          ))}
        </select>
      </label>
      {restriction !== '' && restriction !== 'NORMAL' && (
        <label className="block text-sm">
          {m.untilLabel}
          <input type="datetime-local" className="input input-sm mt-1 block" value={until} disabled={locked} onChange={(e) => setUntil(e.target.value)} />
        </label>
      )}
      <label className="block text-sm">
        {m.reason}
        <textarea className="textarea mt-1 w-full" rows={2} maxLength={MAX_REASON} required value={reason} disabled={locked} onChange={(e) => setReason(e.target.value)} />
      </label>
      <p className="text-xs opacity-60">{m.reasonHint}</p>
      <label className="block text-sm">
        {m.evidence}
        <input className="input input-sm mt-1 w-full" placeholder={m.evidenceHint} value={evidence} disabled={locked} onChange={(e) => setEvidence(e.target.value)} />
      </label>
      <label className="block text-sm">
        {m.approvalRef}
        <input className="input input-sm mt-1 block" value={approvalRef} disabled={locked} onChange={(e) => setApprovalRef(e.target.value)} />
      </label>
      {version === undefined && <p className="text-xs text-error">{m.versionMissing}</p>}
      <button type="submit" className="btn btn-warning btn-sm" disabled={!ready || locked}>
        {m.apply}
      </button>
      <CommandFeedback command={change} unknown={{ body: m.unknown }}>
        {(r) => (
          <p role="status" className="text-sm text-success" data-testid="restriction-result">
            {`${m.applied} ${label(m.restrictionName, r.restriction)}`}
          </p>
        )}
      </CommandFeedback>
      {confirming && (
        <div className="modal modal-open" role="dialog" aria-modal="true" aria-labelledby="restriction-confirm-title">
          <div className="modal-box space-y-2">
            <h3 id="restriction-confirm-title" className="text-lg font-bold">
              {m.confirmTitle}
            </h3>
            <p className="font-semibold">{m.confirmBody(label(m.restrictionName, current), label(m.restrictionName, confirming.restriction))}</p>
            {confirming.restriction !== 'NORMAL' && <p className="text-sm">{`${m.until}: ${confirming.until ? when(confirming.until) : m.untilNone}`}</p>}
            <p className="text-sm whitespace-pre-wrap">{`${m.reason}: ${confirming.reason}`}</p>
            <p className="text-sm opacity-80">{m.policy}</p>
            <div className="modal-action">
              <button type="button" className="btn btn-sm" onClick={() => setConfirming(null)}>
                {m.cancel}
              </button>
              <button
                type="button"
                className="btn btn-warning btn-sm"
                onClick={() => {
                  const body = confirming;
                  setConfirming(null);
                  if (change.phase.kind === 'rejected' || change.phase.kind === 'done') change.reset();
                  void change.run(body);
                }}
              >
                {m.confirmSend}
              </button>
            </div>
          </div>
        </div>
      )}
    </form>
  );
}

function Restrictions({ riderId, detailVersion }: { readonly riderId: string; readonly detailVersion: number | undefined }) {
  const api = useApi();
  const query = useQuery({
    queryKey: ['riders', 'restrictions', riderId],
    queryFn: () => request('GET', api.riders.GET('/riders/{riderId}/restrictions', { params: { path: { riderId } } })),
  });
  return (
    <>
      <QueryState state={toUiState(query)} onRetry={() => void query.refetch()}>
        {(r) => {
          const items: RestrictionRecord[] = r.items ?? [];
          const latest = items[0];
          return (
            <>
              <Facts
                testId="rider-restriction"
                rows={[
                  [m.current, <span key="c" data-testid="rider-current-restriction"><RestrictionBadge value={r.current} /></span>],
                  [m.until, latest && latest.restriction === r.current && r.current !== 'NORMAL' ? (latest.until ? when(latest.until) : m.untilNone) : none],
                ]}
              />
              <RestrictionForm riderId={riderId} current={r.current} version={r.version ?? detailVersion} />
              <h2 className="font-bold">{m.history}</h2>
              {items.length === 0 ? (
                <p className="text-sm opacity-70">{m.noHistory}</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="table table-sm rounded-box bg-base-100">
                    <thead>
                      <tr>
                        <th>{m.changedAt}</th>
                        <th>{m.previous}</th>
                        <th>{m.restriction}</th>
                        <th>{m.until}</th>
                        <th>{m.reason}</th>
                        <th>{m.evidence}</th>
                        <th>{m.changedBy}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((h, i) => (
                        <tr key={`${h.changedAt ?? ''}-${i}`} data-testid="restriction-row">
                          <td>{when(h.changedAt)}</td>
                          <td>{label(m.restrictionName, h.previous)}</td>
                          <td>{label(m.restrictionName, h.restriction)}</td>
                          <td>{h.until ? when(h.until) : none}</td>
                          <td className="max-w-xs whitespace-pre-wrap">{text(h.reason)}</td>
                          <td>{(h.evidenceRefs ?? []).join(', ') || none}</td>
                          <td>{text(h.changedBy)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          );
        }}
      </QueryState>
      <h2 className="font-bold">{m.reviewsOfRider}</h2>
      <ReviewTable state="OPEN" riderId={riderId} />
    </>
  );
}

/** 탭 안 조건(URL)을 하나만 바꾼다. 다른 조건(tab 등)은 그대로. */
function usePatchParams() {
  const [params, setParams] = useSearchParams();
  const patch = (next: Readonly<Record<string, string | null>>) =>
    setParams((p) => {
      const q = new URLSearchParams(p);
      for (const [k, v] of Object.entries(next)) {
        if (v === null || v === '') q.delete(k);
        else q.set(k, v);
      }
      return q;
    });
  return [params, patch] as const;
}

/** 배송 이력: execution `GET /deliveries?riderId=`(지금 배정 라이더 완전 일치, 최근 것부터, cursor 쪽 — URL `dcursor`). 개인정보 없음. */
function DeliveriesOfRider({ riderId }: { readonly riderId: string }) {
  const api = useApi();
  const [params, patch] = usePatchParams();
  const cursor = params.get('dcursor') ?? '';
  const d = deliveryMessages;
  const n = messages.names;
  const query = useQuery({
    queryKey: ['riders', 'deliveries', riderId, cursor],
    queryFn: () => request('GET', api.execution.GET('/deliveries', { params: { query: { riderId, size: 50, sort: 'NEWEST', ...(cursor ? { cursor } : {}) } } })),
  });
  return (
    <>
      <p className="text-sm opacity-70">{m.deliveriesIntro}</p>
      <QueryState state={toUiState(query, (r) => (r.items ?? []).length === 0)} onRetry={() => void query.refetch()} emptyText={m.deliveriesEmpty}>
        {(r) => (
          <>
            <div className="overflow-x-auto">
              <table className="table table-sm rounded-box bg-base-100">
                <thead>
                  <tr>
                    <th>{d.col.delivery}</th>
                    <th>{d.col.order}</th>
                    <th>{d.col.type}</th>
                    <th>{d.col.state}</th>
                    <th>{d.col.mfc}</th>
                    <th>{d.col.createdAt}</th>
                    <th>{d.col.assignedAt}</th>
                    <th>{d.col.completedAt}</th>
                  </tr>
                </thead>
                <tbody>
                  {(r.items ?? []).map((x, i) => (
                    <tr key={x.deliveryId ?? `d-${i}`} data-testid="rider-delivery-row">
                      <td>
                        {x.deliveryId ? (
                          <Link className="link font-mono" to={`/deliveries/${encodeURIComponent(x.deliveryId)}`}>
                            {x.deliveryId}
                          </Link>
                        ) : (
                          none
                        )}
                      </td>
                      <td className="font-mono">{text(x.orderId)}</td>
                      <td>{label(n.deliveryType, x.type)}</td>
                      <td>{label(n.executionState, x.state)}</td>
                      <td>{text(x.mfcId)}</td>
                      <td>{when(x.createdAt)}</td>
                      <td>{when(x.assignedAt)}</td>
                      <td>{when(x.completedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <CursorPager cursor={cursor} nextCursor={r.page?.nextCursor} onGo={(c) => patch({ dcursor: c })} />
          </>
        )}
      </QueryState>
    </>
  );
}

function CursorPager({ cursor, nextCursor, onGo }: { readonly cursor: string; readonly nextCursor: string | null | undefined; readonly onGo: (cursor: string | null) => void }) {
  if (!cursor && !nextCursor) return null;
  return (
    <div className="flex gap-2">
      {cursor && (
        <button type="button" className="btn btn-sm" onClick={() => onGo(null)}>
          {m.first}
        </button>
      )}
      {nextCursor && (
        <button type="button" className="btn btn-sm" onClick={() => onGo(nextCursor)}>
          {m.next}
        </button>
      )}
    </div>
  );
}

/**
 * 기간(서울 날짜, URL `from`·`to`). 기본 = 오늘 포함 지난 7일(화면 기본값일 뿐 — 서버 규칙 아님).
 * maxDays 를 넘거나 시작이 끝보다 늦으면 보내지 않는다(서버도 400).
 */
function usePeriod() {
  const [params, patch] = usePatchParams();
  const today = seoulToday();
  const rawTo = params.get('to');
  const rawFrom = params.get('from');
  const to = isSeoulDate(rawTo) ? rawTo : today;
  const from = isSeoulDate(rawFrom) ? rawFrom : addSeoulDays(to, -6);
  return { from, to, set: (f: string, t: string) => patch({ from: f, to: t, ecursor: null }) };
}

function PeriodForm({ from, to, maxDays, onApply }: { readonly from: string; readonly to: string; readonly maxDays?: number; readonly onApply: (from: string, to: string) => void }) {
  const [draft, setDraft] = useState({ from, to });
  const bad = periodProblem(draft.from, draft.to, maxDays);
  return (
    <form
      className="flex flex-wrap items-end gap-2 rounded-box bg-base-100 p-3 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        if (!bad) onApply(draft.from, draft.to);
      }}
    >
      <label>
        {m.from}
        <input type="date" className="input input-sm mt-1 block" value={draft.from} onChange={(e) => setDraft((d) => ({ ...d, from: e.target.value }))} />
      </label>
      <label>
        {m.to}
        <input type="date" className="input input-sm mt-1 block" value={draft.to} onChange={(e) => setDraft((d) => ({ ...d, to: e.target.value }))} />
      </label>
      <button type="submit" className="btn btn-sm" disabled={bad !== null}>
        {m.show}
      </button>
      {bad && <p className="w-full text-xs text-error">{bad}</p>}
    </form>
  );
}

function periodProblem(from: string, to: string, maxDays?: number): string | null {
  if (!isSeoulDate(from) || !isSeoulDate(to)) return m.rangeInvalid;
  const days = spanDays(from, to);
  if (days < 1) return m.rangeInvalid;
  if (maxDays !== undefined && days > maxDays) return m.rangeTooLong;
  return null;
}

/** 수행료: execution `GET /rider-earnings?riderId=&from&to`. 금액·합계는 서버 값 그대로(화면에서 더하지 않는다). */
function EarningsOfRider({ riderId }: { readonly riderId: string }) {
  const api = useApi();
  const period = usePeriod();
  const [params, patch] = usePatchParams();
  const cursor = params.get('ecursor') ?? '';
  const ok = periodProblem(period.from, period.to) === null;
  const query = useQuery({
    queryKey: ['riders', 'earnings', riderId, period.from, period.to, cursor],
    enabled: ok,
    queryFn: () =>
      request('GET', api.execution.GET('/rider-earnings', { params: { query: { riderId, from: period.from, to: period.to, size: 50, ...(cursor ? { cursor } : {}) } } })),
  });
  const c = m.earningCol;
  return (
    <>
      <p className="text-sm opacity-70">{m.earningsIntro}</p>
      <PeriodForm key={`${period.from}~${period.to}`} from={period.from} to={period.to} onApply={period.set} />
      {ok && (
        <QueryState state={toUiState(query)} onRetry={() => void query.refetch()}>
          {(r) => (
            <>
              <Facts
                testId="earning-totals"
                rows={[
                  [m.totals.estimated, won(r.totals?.estimated)],
                  [m.totals.confirmed, won(r.totals?.confirmed)],
                  [m.totals.paid, won(r.totals?.paid)],
                ]}
              />
              {(r.items ?? []).length === 0 ? (
                <p className="text-sm opacity-70">{m.earningsEmpty}</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="table table-sm rounded-box bg-base-100">
                    <thead>
                      <tr>
                        <th>{c.delivery}</th>
                        <th>{c.recordedAt}</th>
                        <th>{c.state}</th>
                        <th>{c.base}</th>
                        <th>{c.surcharge}</th>
                        <th>{c.compensation}</th>
                        <th>{c.deduction}</th>
                        <th>{c.total}</th>
                        <th>{c.payoutDate}</th>
                        <th>{c.note}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(r.items ?? []).map((e, i) => (
                        <tr key={e.earningId ?? `e-${i}`} data-testid="earning-row">
                          <td>
                            {e.deliveryId ? (
                              <Link className="link font-mono" to={`/deliveries/${encodeURIComponent(e.deliveryId)}`}>
                                {e.deliveryId}
                              </Link>
                            ) : (
                              none
                            )}
                          </td>
                          <td>{when(e.recordedAt)}</td>
                          <td>{label(m.settlementName, e.settlementState)}</td>
                          <td>{won(e.baseFee)}</td>
                          <td>{won(e.surcharge)}</td>
                          <td>{won(e.compensation)}</td>
                          <td>{won(e.deduction)}</td>
                          <td className="font-semibold">{won(e.total)}</td>
                          <td>{text(e.payoutDate)}</td>
                          <td className="max-w-xs whitespace-pre-wrap">
                            {e.calculable === false && <span className="badge badge-warning badge-sm mr-1">{m.notCalculable}</span>}
                            {e.note ?? ''}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <CursorPager cursor={cursor} nextCursor={r.page?.nextCursor} onGo={(next) => patch({ ecursor: next })} />
            </>
          )}
        </QueryState>
      )}
    </>
  );
}

const duration = (seconds: number | null | undefined): ReactNode => {
  if (seconds === null || seconds === undefined) return none;
  return m.duration(Math.floor(seconds / 3600), Math.floor((seconds % 3600) / 60));
};

/** 운행시간: execution `GET /rider-operating-time?riderId=&from&to`(최대 31일 — 서버가 계산, 합계도 서버 값). */
function OperatingTimeOfRider({ riderId }: { readonly riderId: string }) {
  const api = useApi();
  const period = usePeriod();
  const ok = periodProblem(period.from, period.to, MAX_TIME_DAYS) === null;
  const query = useQuery({
    queryKey: ['riders', 'operating-time', riderId, period.from, period.to],
    enabled: ok,
    queryFn: () => request('GET', api.execution.GET('/rider-operating-time', { params: { query: { riderId, from: period.from, to: period.to } } })),
  });
  return (
    <>
      <p className="text-sm opacity-70">{m.timeIntro}</p>
      <PeriodForm key={`${period.from}~${period.to}`} from={period.from} to={period.to} maxDays={MAX_TIME_DAYS} onApply={period.set} />
      {!ok && <p className="text-sm text-error">{periodProblem(period.from, period.to, MAX_TIME_DAYS)}</p>}
      {ok && (
        <QueryState state={toUiState(query)} onRetry={() => void query.refetch()}>
          {(r) => (
            <>
              <Facts testId="operating-total" rows={[[`${m.timeTotal} (${r.from} ~ ${r.to})`, duration(r.totalSeconds)]]} />
              {r.days.length === 0 ? (
                <p className="text-sm opacity-70">{m.timeEmpty}</p>
              ) : (
                <table className="table table-sm w-fit rounded-box bg-base-100">
                  <thead>
                    <tr>
                      <th>{m.timeDate}</th>
                      <th>{m.timeSpent}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.days.map((day) => (
                      <tr key={day.date} data-testid="operating-day">
                        <td>{day.date}</td>
                        <td>{duration(day.seconds)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </>
          )}
        </QueryState>
      )}
    </>
  );
}
