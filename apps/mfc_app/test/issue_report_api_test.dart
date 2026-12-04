import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:pmart_api_mfc_inbound/pmart_api_mfc_inbound.dart' as ib;

import 'package:mfc_app/shared/issue_report.dart';

// 2026-12-04: 실서버에서 "문제 보고"가 경로 없음으로 막혀, 소비기한 지난 LOT 적치(LOT_NOT_SHIPPABLE)를 넘길 수 없던 문제.
void main() {
  final r = ApiIssueReporter(Dio());

  test('적치·이동만 서버 경로가 있다(복귀·실사는 계약에 없음)', () {
    expect(r.supports('putaway'), isTrue);
    expect(r.supports('move'), isTrue);
    expect(r.supports('return'), isFalse);
    expect(r.supports('count'), isFalse);
  });

  test('사유 → 서버 사유', () {
    expect(ApiIssueReporter.reason(FieldIssue.expired), ib.TaskExceptionRequestReasonEnum.SPOILED);
    expect(ApiIssueReporter.reason(FieldIssue.temperature), ib.TaskExceptionRequestReasonEnum.SPOILED);
    expect(ApiIssueReporter.reason(FieldIssue.damaged), ib.TaskExceptionRequestReasonEnum.DAMAGED);
    expect(ApiIssueReporter.reason(FieldIssue.sourceEmpty), ib.TaskExceptionRequestReasonEnum.SHORT);
    expect(ApiIssueReporter.reason(FieldIssue.sourceShort), ib.TaskExceptionRequestReasonEnum.SHORT);
    expect(ApiIssueReporter.reason(FieldIssue.targetUnusable), ib.TaskExceptionRequestReasonEnum.BLOCKED);
    expect(ApiIssueReporter.reason(FieldIssue.locationBlocked), ib.TaskExceptionRequestReasonEnum.BLOCKED);
  });
}
