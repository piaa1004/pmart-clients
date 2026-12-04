import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:pmart_core/pmart_core.dart';

import 'package:rider_app/shared/location_reporter.dart';

// 2026-12-04: 통신이 끊긴 동안 200개 넘게 쌓인 묶음이 400 으로 끝없이 다시 보내져 관제가 "끊김"이던 문제.
void main() {
  test('한 묶음 상한은 계약 maxItems(200), 버퍼 상한은 서비스와 같은 720', () {
    expect(maxLocationBatch, 200);
    expect(maxLocationBuffer, 720);
  });

  test('다시 보내도 같은 답인 거절만 묶음을 버린다', () {
    ProblemFailure p(int s) => ProblemFailure(Problem(status: s, code: 'X'));
    for (final s in [400, 409, 413, 422]) {
      expect(isPermanentLocationRejection(p(s)), isTrue, reason: '$s');
    }
    for (final s in [401, 403, 429, 500, 503]) {
      expect(isPermanentLocationRejection(p(s)), isFalse, reason: '$s');
    }
    expect(isPermanentLocationRejection(const UnexpectedResponseFailure(400)), isTrue);
    expect(
      isPermanentLocationRejection(const NetworkFailure(DioExceptionType.connectionTimeout)),
      isFalse,
    );
  });
}
