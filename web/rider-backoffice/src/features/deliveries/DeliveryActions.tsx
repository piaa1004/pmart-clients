// 배송 조치 — 기본 백오피스(web/backoffice deliveries)에서 옮겨 온 것(ADR-0068) + 운영자 상태 정정(새로).
// - 전달 실패 확정·반려: execution `POST /deliveries/{id}/failure-decisions`(FAILURE_REPORTED 만, X-Expected-Version = 수행 version). [옮김 + returnBy 0.18.0]
// - 배차 취소: dispatch `POST /deliveries/{id}/assignment-cancellations`(202 접수 → 짝 조회 `GET …/{requestId}`, X-Expected-Version = 배차 version). [옮김]
//   픽업 뒤면 서버가 422 PICKED_UP_CASE_REQUIRED 또는 결과 REJECTED_PICKED_UP — 서버 결과를 그대로 보인다.
// - 운영자 상태 정정: execution `POST /deliveries/{id}/status-corrections`(0.17.0, RIDER_OPS·OPERATOR_ADMIN, X-Expected-Version = 수행 version). [새로]
// 모두: 보내기 전에 확인 창, 사용자 행위 1회 = Idempotency-Key 1개(결과 불명이면 같은 키로 다시 확인), ACCEPTED 는 완료로 그리지 않는다.
import { useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';

import { CommandRejectedFailure, pollUntil, request, UnknownResultFailure, type CommandResponse } from '@pmart/web-core';
import { CommandFeedback, failureCode, useCommand, type Command } from '@pmart/web-ui';
import { commandParams } from '../../api/command';
import type { components as Dispatch } from '../../api/generated/delivery-dispatch';
import type { components as Execution } from '../../api/generated/delivery-execution';
import { useApi } from '../../app/ApiContext';
import { messages } from '../../shared/messages';
import { label, text } from '../../shared/ops';
import { deliveryMessages as m } from './messages';
import { Modal } from '../../shared/Modal';

type DeliveryExecution = Execution['schemas']['DeliveryExecution'];
type ExecutionState = Execution['schemas']['ExecutionState'];
type DispatchView = Dispatch['schemas']['Delivery'];
type CancelReason = 'RIDER_UNABLE' | 'STORE_REQUEST' | 'NO_SHOW' | 'OPERATOR';
type CorrectionTarget = 'ASSIGNED' | 'ARRIVED_AT_STORE' | 'PICKED_UP' | 'ARRIVED_AT_CUSTOMER';

const n = messages.names;
const CANCEL_REASONS: readonly CancelReason[] = ['RIDER_UNABLE', 'STORE_REQUEST', 'NO_SHOW', 'OPERATOR'];
const MAX_DECISION_NOTE = 500;
const MAX_REASON_DETAIL = 300;
const MAX_CORRECTION_REASON = 500;

/** 계약(status-corrections 설명)에 적힌 바꿀 수 있는 쌍: 픽업 전 ASSIGNED ↔ ARRIVED_AT_STORE, 픽업 뒤 PICKED_UP ↔ ARRIVED_AT_CUSTOMER. 판정은 서버(422). */
const CORRECTION_PAIR: Partial<Record<ExecutionState, CorrectionTarget>> = {
  ASSIGNED: 'ARRIVED_AT_STORE',
  ARRIVED_AT_STORE: 'ASSIGNED',
  PICKED_UP: 'ARRIVED_AT_CUSTOMER',
  ARRIVED_AT_CUSTOMER: 'PICKED_UP',
};
export const correctionTargetOf = (d: DeliveryExecution): CorrectionTarget | undefined =>
  d.type === 'RETURN' || !d.state ? undefined : CORRECTION_PAIR[d.state];

/** CommandResponse 를 나눈다: APPLIED·ACCEPTED 는 돌려주고(화면이 다르게 그린다), REJECTED 는 거절, UNKNOWN_RESULT 는 불명. */
function settled(res: CommandResponse): CommandResponse {
  if (res.status === 'REJECTED') throw new CommandRejectedFailure(res.nextAction, res.requestId);
  if (res.status === 'UNKNOWN_RESULT') throw new UnknownResultFailure(undefined, res.requestId);
  return res;
}

/** 한 번 보인 폼은 상태가 바뀌어도(결정 반영 뒤) 남겨 결과 문구를 보인다. */
export function StickyWhen({ show, children }: { readonly show: boolean; readonly children: ReactNode }) {
  const [shown, setShown] = useState(show);
  if (show && !shown) setShown(true);
  return show || shown ? <>{children}</> : null;
}

/** 거절 code 중 이 화면이 따로 설명하는 것 */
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

function ConfirmSend({ title, rows, onSend, onClose }: { readonly title: string; readonly rows: ReadonlyArray<readonly [string, string]>; readonly onSend: () => void; readonly onClose: () => void }) {
  return (
    <Modal
      title={m.confirmTitle}
      onClose={onClose}
      actions={
        <>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            {m.confirmCancel}
          </button>
          <button type="button" className="btn btn-sm btn-primary" onClick={onSend}>
            {m.confirmSend}
          </button>
        </>
      }
    >
      <p className="font-semibold">{title}</p>
      <dl className="grid grid-cols-[9rem_1fr] gap-x-3 gap-y-1 text-sm" data-testid="confirm-summary">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="opacity-70">{k}</dt>
            <dd className="break-words whitespace-pre-wrap">{v}</dd>
          </div>
        ))}
      </dl>
    </Modal>
  );
}

const useInvalidateDelivery = (deliveryId: string) => {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: ['delivery', deliveryId] });
    void queryClient.invalidateQueries({ queryKey: ['deliveries'] });
  };
};

function AppliedOrAccepted({ res, testId }: { readonly res: CommandResponse; readonly testId: string }) {
  return (
    <p role="status" className={res.status === 'APPLIED' ? 'text-sm text-success' : 'text-sm text-info'} data-testid={testId}>
      {res.status === 'APPLIED' ? m.applied : m.accepted}
    </p>
  );
}

// ───────────── 전달 실패 확정·반려 [옮김] ─────────────

type DecisionBody = { decision: 'CONFIRM' | 'REJECT'; custody?: 'RIDER' | 'STORE'; returnBy?: 'SAME_RIDER' | 'OTHER_RIDER'; note?: string };

export function FailureDecisionForm({ delivery }: { readonly delivery: DeliveryExecution }) {
  const api = useApi();
  const deliveryId = delivery.deliveryId ?? '';
  const refresh = useInvalidateDelivery(deliveryId);
  const [decision, setDecision] = useState<'CONFIRM' | 'REJECT' | ''>('');
  const [custody, setCustody] = useState<'' | 'RIDER' | 'STORE'>('');
  const [returnBy, setReturnBy] = useState<'SAME_RIDER' | 'OTHER_RIDER'>('SAME_RIDER');
  const [note, setNote] = useState('');
  const [confirming, setConfirming] = useState<DecisionBody | null>(null);

  const decide = useCommand(async (body: DecisionBody, key) => {
    try {
      return settled(
        await request(
          'POST',
          api.execution.POST('/deliveries/{deliveryId}/failure-decisions', {
            ...commandParams(key, { path: { deliveryId }, version: delivery.version }),
            body,
          }),
        ),
      );
    } finally {
      refresh();
    }
  });
  const locked = decide.busy || decide.phase.kind === 'done';
  // custody STORE 면 returnBy 는 서버가 무시한다(계약) — 보내지 않는다.
  const showReturnBy = decision === 'CONFIRM' && custody !== 'STORE';

  return (
    <form
      className="space-y-2 rounded-box bg-base-100 p-4"
      aria-label={m.decideTitle}
      onSubmit={(e) => {
        e.preventDefault();
        if (!decision || locked) return;
        setConfirming({
          decision,
          ...(decision === 'CONFIRM' && custody ? { custody } : {}),
          ...(showReturnBy ? { returnBy } : {}),
          ...(note.trim() ? { note: note.trim() } : {}),
        });
      }}
    >
      <h3 className="font-bold">{m.decideTitle}</h3>
      <p className="text-xs opacity-70">{m.decideIntro}</p>
      <p className="text-xs opacity-70">{m.decideFeeNote}</p>
      <fieldset className="flex gap-4 text-sm" disabled={locked}>
        <legend className="sr-only">{m.decision}</legend>
        {(['CONFIRM', 'REJECT'] as const).map((d) => (
          <label key={d} className="flex items-center gap-1">
            <input type="radio" className="radio radio-sm" name="failure-decision" checked={decision === d} onChange={() => setDecision(d)} />
            {m.decisionName[d]}
          </label>
        ))}
      </fieldset>
      {decision === 'CONFIRM' && (
        <label className="block text-sm">
          {m.custodyChoice}
          <select className="select select-sm mt-1 block" value={custody} disabled={locked} onChange={(e) => setCustody(e.target.value as '' | 'RIDER' | 'STORE')}>
            {(['', 'RIDER', 'STORE'] as const).map((c) => (
              <option key={c} value={c}>
                {m.custodyName[c]}
              </option>
            ))}
          </select>
        </label>
      )}
      {showReturnBy && (
        <label className="block text-sm">
          {m.returnBy}
          <select className="select select-sm mt-1 block" value={returnBy} disabled={locked} onChange={(e) => setReturnBy(e.target.value as 'SAME_RIDER' | 'OTHER_RIDER')}>
            {(['SAME_RIDER', 'OTHER_RIDER'] as const).map((r) => (
              <option key={r} value={r}>
                {m.returnByName[r]}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="block text-sm">
        {m.note}
        <textarea className="textarea mt-1 w-full" rows={2} maxLength={MAX_DECISION_NOTE} value={note} disabled={locked} onChange={(e) => setNote(e.target.value)} />
      </label>
      <button type="submit" className="btn btn-primary btn-sm" disabled={!decision || locked}>
        {m.decide}
      </button>
      <CommandFeedback command={decide} unknown={{ body: m.decideUnknown }}>
        {(r) => <AppliedOrAccepted res={r} testId="decision-result" />}
      </CommandFeedback>
      {confirming && (
        <ConfirmSend
          title={m.decideTitle}
          rows={[
            [m.decision, m.decisionName[confirming.decision] ?? confirming.decision],
            ...(confirming.decision === 'CONFIRM' ? [[m.custodyChoice, m.custodyName[confirming.custody ?? '']!] as const] : []),
            ...(confirming.returnBy ? [[m.returnBy, m.returnByName[confirming.returnBy]!] as const] : []),
            [m.note, text(confirming.note)],
          ]}
          onClose={() => setConfirming(null)}
          onSend={() => {
            const body = confirming;
            setConfirming(null);
            void decide.run(body);
          }}
        />
      )}
    </form>
  );
}

// ───────────── 배차 취소 [옮김] ─────────────

type CancelBody = { requestedBy: 'OPERATOR'; reason: CancelReason; reasonDetail?: string; reassign: boolean; approvalRef?: string };
type CancelOutcome = { readonly state: string; readonly caseId?: string | undefined; readonly reassignAttemptId?: string | undefined };

export function CancellationForm({ dispatch }: { readonly dispatch: DispatchView }) {
  const api = useApi();
  const deliveryId = dispatch.deliveryId ?? '';
  const refresh = useInvalidateDelivery(deliveryId);
  const [reason, setReason] = useState<CancelReason | ''>('');
  const [detail, setDetail] = useState('');
  const [reassign, setReassign] = useState(true);
  const [approvalRef, setApprovalRef] = useState('');
  const [confirming, setConfirming] = useState<CancelBody | null>(null);

  const cancel = useCommand(async (body: CancelBody, key): Promise<CancelOutcome> => {
    try {
      const res = settled(
        await request(
          'POST',
          api.dispatch.POST('/deliveries/{deliveryId}/assignment-cancellations', {
            ...commandParams(key, { path: { deliveryId }, version: dispatch.version }),
            body,
          }),
        ),
      );
      if (res.status === 'APPLIED') return { state: 'CANCELLED_BEFORE_PICKUP' };
      // 202 접수 — 짝 조회로 결과를 확인한다(requestId = Idempotency-Key).
      const requestId = res.requestId || key.value;
      const outcome = await pollUntil(
        () => request('GET', api.dispatch.GET('/deliveries/{deliveryId}/assignment-cancellations/{requestId}', { params: { path: { deliveryId, requestId } } })),
        (r) => r.state === 'CANCELLED_BEFORE_PICKUP' || r.state === 'REJECTED_PICKED_UP',
      );
      if (outcome.kind === 'timeout') throw new UnknownResultFailure(outcome.lastFailure, requestId);
      return { state: outcome.value.state ?? 'UNKNOWN', caseId: outcome.value.caseId, reassignAttemptId: outcome.value.reassignAttemptId };
    } finally {
      refresh();
    }
  });
  const locked = cancel.busy || cancel.phase.kind === 'done';
  const needsApproval = reason === 'OPERATOR';
  const ready = reason !== '' && (!needsApproval || approvalRef.trim() !== '');

  return (
    <form
      className="space-y-2 rounded-box bg-base-100 p-4"
      aria-label={m.cancelTitle}
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready || locked) return;
        setConfirming({
          requestedBy: 'OPERATOR',
          reason,
          reassign,
          ...(detail.trim() ? { reasonDetail: detail.trim() } : {}),
          ...(needsApproval ? { approvalRef: approvalRef.trim() } : {}),
        });
      }}
    >
      <h3 className="font-bold">{m.cancelTitle}</h3>
      <p className="text-xs opacity-70">{m.cancelIntro}</p>
      <label className="block text-sm">
        {m.cancelReason}
        <select className="select select-sm mt-1 block" value={reason} disabled={locked} onChange={(e) => setReason(e.target.value as CancelReason | '')}>
          <option value="">{messages.none}</option>
          {CANCEL_REASONS.map((r) => (
            <option key={r} value={r}>
              {m.cancelReasonName[r]}
            </option>
          ))}
        </select>
      </label>
      {needsApproval && (
        <div>
          <label className="block text-sm">
            {m.approvalRef}
            <input className="input input-sm mt-1 block" value={approvalRef} maxLength={64} disabled={locked} onChange={(e) => setApprovalRef(e.target.value)} />
          </label>
          {!approvalRef.trim() && <p className="text-xs text-warning">{m.approvalRefRequired}</p>}
        </div>
      )}
      <label className="block text-sm">
        {m.reasonDetail}
        <input className="input input-sm mt-1 w-full" maxLength={MAX_REASON_DETAIL} value={detail} disabled={locked} onChange={(e) => setDetail(e.target.value)} />
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" className="checkbox checkbox-sm" checked={reassign} disabled={locked} onChange={(e) => setReassign(e.target.checked)} />
        {m.reassign}
      </label>
      <button type="submit" className="btn btn-warning btn-sm" disabled={!ready || locked}>
        {m.cancel}
      </button>
      <CommandFeedback command={cancel} unknown={{ body: m.cancelUnknown }}>
        {(o) => (
          <div role="status" className={o.state === 'CANCELLED_BEFORE_PICKUP' ? 'text-sm text-success' : 'text-sm text-warning'} data-testid="cancel-result">
            <p>{label(m.cancelState, o.state)}</p>
            {o.reassignAttemptId && <p className="text-xs opacity-70">{m.reassignAttempt(o.reassignAttemptId)}</p>}
            {o.caseId && <p className="text-xs">{m.cancelCase(o.caseId)}</p>}
          </div>
        )}
      </CommandFeedback>
      <RejectedHint command={cancel} hints={{ PICKED_UP_CASE_REQUIRED: m.pickedUpCaseRequired, APPROVAL_REQUIRED: m.approvalRequired }} />
      {confirming && (
        <ConfirmSend
          title={m.cancelTitle}
          rows={[
            [m.cancelReason, m.cancelReasonName[confirming.reason] ?? confirming.reason],
            ...(confirming.approvalRef ? [[m.approvalRef, confirming.approvalRef] as const] : []),
            [m.reasonDetail, text(confirming.reasonDetail)],
            [m.reassign, confirming.reassign ? m.yes : m.no],
          ]}
          onClose={() => setConfirming(null)}
          onSend={() => {
            const body = confirming;
            setConfirming(null);
            void cancel.run(body);
          }}
        />
      )}
    </form>
  );
}

// ───────────── 운영자 상태 정정 [새로] ─────────────

type CorrectionBody = { targetState: CorrectionTarget; reason: string };

export function StatusCorrectionForm({ delivery, target }: { readonly delivery: DeliveryExecution; readonly target: CorrectionTarget }) {
  const api = useApi();
  const deliveryId = delivery.deliveryId ?? '';
  const refresh = useInvalidateDelivery(deliveryId);
  const [reason, setReason] = useState('');
  const [confirming, setConfirming] = useState<CorrectionBody | null>(null);
  // 폼을 처음 그린 때의 상태·목표(반영 뒤 배송을 다시 읽어도 보낸 내용이 바뀌지 않게)
  const [from] = useState(delivery.state ?? '');
  const [to] = useState(target);

  const correct = useCommand(async (body: CorrectionBody, key) => {
    try {
      return settled(
        await request(
          'POST',
          api.execution.POST('/deliveries/{deliveryId}/status-corrections', {
            ...commandParams(key, { path: { deliveryId }, version: delivery.version }),
            body,
          }),
        ),
      );
    } finally {
      refresh();
    }
  });
  const locked = correct.busy || correct.phase.kind === 'done';
  const trimmed = reason.trim();
  const ready = trimmed.length >= 2;
  const change = m.fromTo(label(n.executionState, from), label(n.executionState, to));

  return (
    <form
      className="space-y-2 rounded-box bg-base-100 p-4"
      aria-label={m.correctionTitle}
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready || locked) return;
        setConfirming({ targetState: to, reason: trimmed });
      }}
    >
      <h3 className="font-bold">{m.correctionTitle}</h3>
      <p className="text-xs opacity-70">{m.correctionIntro}</p>
      <p className="text-sm">
        <span className="opacity-70">{`${m.correctionTarget}: `}</span>
        <span data-testid="correction-change">{change}</span>
      </p>
      <label className="block text-sm">
        {m.correctionReason}
        <textarea className="textarea mt-1 w-full" rows={2} maxLength={MAX_CORRECTION_REASON} value={reason} disabled={locked} onChange={(e) => setReason(e.target.value)} />
      </label>
      {reason !== '' && !ready && <p className="text-xs text-warning">{m.correctionReasonShort}</p>}
      <p className="text-xs opacity-60">{m.correctionEvidenceNote}</p>
      <button type="submit" className="btn btn-sm" disabled={!ready || locked}>
        {m.correct}
      </button>
      <CommandFeedback command={correct} unknown={{ body: m.correctionUnknown }}>
        {(r) => <AppliedOrAccepted res={r} testId="correction-result" />}
      </CommandFeedback>
      <RejectedHint command={correct} hints={{ CORRECTION_NOT_ALLOWED: m.correctionNotAllowed }} />
      {confirming && (
        <ConfirmSend
          title={m.correctionTitle}
          rows={[
            [m.correctionTarget, change],
            [m.correctionReason, confirming.reason],
          ]}
          onClose={() => setConfirming(null)}
          onSend={() => {
            const body = confirming;
            setConfirming(null);
            void correct.run(body);
          }}
        />
      )}
    </form>
  );
}
