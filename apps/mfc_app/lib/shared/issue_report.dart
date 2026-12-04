import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:pmart_api_mfc_inbound/pmart_api_mfc_inbound.dart' as ib;
import 'package:pmart_core/pmart_core.dart';

import '../l10n/gen/app_localizations.dart';
import 'providers.dart';

/// 현장 예외(이동·보충·적치·복귀·실사). 피킹 결품(`shortage`) 밖의 것은 보낼 경로가 계약에 없다(BR-52 R19 7).
enum FieldIssue {
  /// 출발 칸에 물건이 없음.
  sourceEmpty,

  /// 출발 칸에 모자람.
  sourceShort,

  /// 도착 칸을 쓸 수 없음(가득·막힘).
  targetUnusable,

  /// 칸에 갈 수 없음.
  locationBlocked,

  /// 파손 발견.
  damaged,

  /// 온도 유지 안 됨(냉장·냉동 취소품).
  temperature,

  /// 소비기한 지남·변질(2026-12-04 — 적치 중 LOT_NOT_SHIPPABLE 로 막힌 작업을 넘기는 길). 서버 사유 SPOILED.
  expired,
}

@immutable
class IssueReport {
  const IssueReport({
    required this.area,
    required this.targetId,
    required this.issue,
    this.location,
    this.qty,
  });

  /// 어느 업무의 무엇(move·putaway·return·count 와 대상 ID).
  final String area;
  final String targetId;
  final FieldIssue issue;
  final String? location;
  final int? qty;
}

abstract interface class IssueReporter {
  /// 그 업무(area)의 보고를 보낼 경로가 있는지. 없으면 화면은 "관리자에게 알려 주세요"만 보인다.
  bool supports(String area);

  /// 보낸 결과. 같은 키 재전송은 한 번만 남는다.
  Future<bool> report(IssueReport r, {required IdempotencyKey key});
}

/// 목 — 받은 보고를 남긴다.
final class MockIssueReporter implements IssueReporter {
  final reports = <IssueReport>[];
  final _keys = <String>{};

  @override
  bool supports(String area) => true;

  @override
  Future<bool> report(IssueReport r, {required IdempotencyKey key}) async {
    if (_keys.add(key.value)) reports.add(r);
    return true;
  }
}

/// 실서버(2026-12-04): mfc-inbound 현장 예외 보고(계약 0.15.0+, 0.17.0 부터 재고에 반영 — SHORT·BLOCKED = 분실 조사 보류,
/// DAMAGED·SPOILED = 격리 + 보고한 사람에게 격리 이동 작업). 적치 `POST /inbound-tasks/{taskId}/exceptions`,
/// 이동·보충 `POST /move-orders/{moveId}/exceptions`. 수량을 비우면 서버가 남은 양 전부로 처리해 작업이 끝난다.
/// 복귀(return)·실사(count)는 계약에 경로가 없어 지금처럼 "관리자에게 알려 주세요".
final class ApiIssueReporter implements IssueReporter {
  ApiIssueReporter(Dio dio)
    : _tasks = ib.PmartApiMfcInbound(dio: dio).getInboundTasksApi(),
      _moves = ib.PmartApiMfcInbound(dio: dio).getMovesApi();

  final ib.InboundTasksApi _tasks;
  final ib.MovesApi _moves;

  @override
  bool supports(String area) => area == 'putaway' || area == 'move';

  static ib.TaskExceptionRequestReasonEnum reason(FieldIssue i) => switch (i) {
    FieldIssue.sourceEmpty || FieldIssue.sourceShort =>
      ib.TaskExceptionRequestReasonEnum.SHORT,
    FieldIssue.targetUnusable || FieldIssue.locationBlocked =>
      ib.TaskExceptionRequestReasonEnum.BLOCKED,
    FieldIssue.damaged => ib.TaskExceptionRequestReasonEnum.DAMAGED,
    FieldIssue.temperature ||
    FieldIssue.expired => ib.TaskExceptionRequestReasonEnum.SPOILED,
  };

  @override
  Future<bool> report(IssueReport r, {required IdempotencyKey key}) async {
    // 적치는 작업의 출발 칸·남은 양으로 서버가 정한다(앞서 거절된 실행이 있어도 넘치지 않게 수량·칸을 보내지 않는다)
    final body = ib.TaskExceptionRequest(
      reason: reason(r.issue),
      qty: r.area == 'move' ? r.qty : null,
      locationCode: r.area == 'move' ? r.location : null,
      note: r.issue == FieldIssue.expired ? '소비기한 지남(PDA)' : null,
    );
    try {
      switch (r.area) {
        case 'putaway':
          await _tasks.reportInboundTaskException(
            taskId: r.targetId,
            idempotencyKey: key.value,
            xSourceSystem: sourceSystem,
            taskExceptionRequest: body,
            extra: commandOptions(key).extra,
          );
        case 'move':
          await _moves.reportMoveOrderException(
            moveId: r.targetId,
            idempotencyKey: key.value,
            xSourceSystem: sourceSystem,
            taskExceptionRequest: body,
            extra: commandOptions(key).extra,
          );
        default:
          return false;
      }
      return true;
    } on Object {
      return false;
    }
  }
}

final issueReporterProvider = Provider<IssueReporter>(
  (ref) => switch (ref.watch(envProvider)) {
    PmartEnv.mock => MockIssueReporter(),
    PmartEnv.local => ApiIssueReporter(ref.watch(dioProvider)),
  },
);

String fieldIssueText(AppLocalizations l10n, FieldIssue i) => switch (i) {
  FieldIssue.sourceEmpty => l10n.issueSourceEmpty,
  FieldIssue.sourceShort => l10n.issueSourceShort,
  FieldIssue.targetUnusable => l10n.issueTargetUnusable,
  FieldIssue.locationBlocked => l10n.issueLocationBlocked,
  FieldIssue.damaged => l10n.issueDamaged,
  FieldIssue.temperature => l10n.issueTemperature,
  FieldIssue.expired => l10n.issueExpired,
};

/// "문제 보고" 버튼 — 사유를 고르면 보낸다. 보냈으면 [onReported].
class IssueButton extends ConsumerStatefulWidget {
  const IssueButton({
    super.key,
    required this.id,
    required this.area,
    required this.targetId,
    required this.issues,
    required this.onReported,
    this.location,
    this.qty,
  });

  final String id;
  final String area;
  final String targetId;
  final List<FieldIssue> issues;
  final String? location;
  final int? qty;
  final ValueChanged<FieldIssue> onReported;

  @override
  ConsumerState<IssueButton> createState() => _IssueButtonState();
}

class _IssueButtonState extends ConsumerState<IssueButton> {
  /// 사유를 고른 뒤 확정 전까지 같은 키(다시 눌러도 한 번만 남는다).
  IdempotencyKey? _key;
  bool _busy = false;

  Future<void> _open() async {
    final l10n = AppLocalizations.of(context);
    final reporter = ref.read(issueReporterProvider);
    if (!reporter.supports(widget.area)) {
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(l10n.issueNoPath)));
      return;
    }
    final issue = await showDialog<FieldIssue>(
      context: context,
      builder: (context) => SimpleDialog(
        title: Text(l10n.issueTitle),
        children: [
          for (final i in widget.issues)
            SimpleDialogOption(
              key: ValueKey('${widget.id}-${i.name}'),
              onPressed: () => Navigator.of(context).pop(i),
              child: Text(fieldIssueText(l10n, i)),
            ),
        ],
      ),
    );
    if (issue == null || !mounted) return;
    setState(() => _busy = true);
    final key = _key ??= IdempotencyKey.generate();
    final ok = await reporter.report(
      IssueReport(
        area: widget.area,
        targetId: widget.targetId,
        issue: issue,
        location: widget.location,
        qty: widget.qty,
      ),
      key: key,
    );
    if (!mounted) return;
    setState(() => _busy = false);
    if (ok) {
      _key = null;
      widget.onReported(issue);
    } else {
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(l10n.issueFailed)));
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return TextButton.icon(
      key: ValueKey(widget.id),
      onPressed: _busy ? null : _open,
      icon: const Icon(Icons.report_problem_outlined),
      label: Text(l10n.issueReport),
    );
  }
}
