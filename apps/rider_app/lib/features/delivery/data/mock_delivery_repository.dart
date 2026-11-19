import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:pmart_api_delivery_execution/pmart_api_delivery_execution.dart'
    as ex;
import 'package:pmart_core/pmart_core.dart';

import '../domain/delivery.dart';
import 'delivery_repository.dart';
import 'trip_repository.dart' show mockDropInfo, mockTrip;

/// 인계 커밋 응답 시연.
enum MockCommit { applied, unknownButApplied, unknownStillInProgress }

/// 목 구현. 배송 dlv-1(포장 2개)의 가게 도착 → 포장별 QR 인계 → 픽업 → 고객 도착 → 전달 완료를 흉내 낸다.
/// 인계는 fence(승인) → 커밋 두 단계이고, 커밋이 끝난 포장만 인계 완료다.
base class MockDeliveryRepository
    implements
        DeliveryRepository,
        HandoverRepository,
        EvidenceUploader,
        EvidencePhotoViewer,
        AssignmentCancelRepository,
        SupportThreadRepository {
  /// [seeded] 가 false 면 진행 중 배송 없이 시작한다(제안 화면 테스트용).
  /// [clock] 은 지원센터 진행(시간 기준)을 시험에서 움직이려고 바꾼다.
  MockDeliveryRepository({
    this.latency = const Duration(milliseconds: 300),
    bool seeded = true,
    this.visible,
    bool demoBundle = false,
    this.returnAttempts,
    DateTime Function()? clock,
  }) : clock = clock ?? DateTime.now {
    if (!seeded) _deliveries.clear();
    if (demoBundle) {
      // 묶음 제안 2건(dlv-b1·b2)과 배달리스트 대기 2건(dlv-l1·l2).
      for (final (id, pkg) in [
        ('b1', 'pkg-3'),
        ('b2', 'pkg-4'),
        ('l1', 'pkg-5'),
        ('l2', 'pkg-6'),
        // 알뜰 묶음 더(목 제안 bundle-2·3)
        ('b3', 'pkg-7'),
        ('b4', 'pkg-8'),
        ('b5', 'pkg-9'),
        ('b6', 'pkg-10'),
        ('b7', 'pkg-11'),
        // 한집배달 시연(목 제안 offer-single-1~3)
        ('s1', 'pkg-12'),
        ('s2', 'pkg-13'),
        ('s3', 'pkg-14'),
      ]) {
        final n = id;
        _deliveries['dlv-$n'] = {
          'deliveryId': 'dlv-$n',
          'version': 1,
          'type': 'FORWARD',
          'orderId': mockTrip('dlv-$n').orderNo,
          'riderId': riderId,
          'mfcId': 'MFC-BSJ-01',
          'state': 'ASSIGNED',
          'packageIds': [pkg],
          'handoverIds': <String>[],
        };
        _packages[pkg] = {'state': 'SEALED'};
      }
      // 반품 회수 1건(dlv-r1): 고객 집에서 받아 MFC 로 가져간다(백엔드 요청 2026-11-17 회수 화면).
      _deliveries['dlv-r1'] = {
        'deliveryId': 'dlv-r1',
        'version': 1,
        'type': 'RETURN',
        'purpose': 'CLAIM_RETURN',
        'claimId': 'clm-mock-1',
        'orderId': 'ord-r1',
        'orderNumber': '41870236',
        'riderId': riderId,
        'mfcId': 'MFC-BSJ-01',
        'mfcName': 'PMart 부산진구지점',
        'state': 'ASSIGNED',
        'packageIds': <String>[],
        'handoverIds': <String>[],
        'returnLines': [
          {'orderLineId': 'ol-1', 'qty': 1, 'name': '그릭요거트 플레인 400g'},
          {'orderLineId': 'ol-2', 'qty': 2, 'name': '바나나 1송이'},
        ],
        'orderSummary': {
          'orderNumber': '41870236',
          'items': [
            {'name': '그릭요거트 플레인 400g', 'qty': 1, 'lineAmount': 5980},
            {'name': '바나나 1송이', 'qty': 2, 'lineAmount': 7980},
          ],
        },
      };
    }
  }

  /// 목 회수지(가짜 값 — 반품 회수는 고객 집 주소가 있다).
  @override
  Future<RecoveryContactView> recoveryContact(String deliveryId) async {
    await _wait();
    final d = _deliveries[deliveryId];
    if (d == null || d['type'] != 'RETURN') {
      throw const ProblemFailure(
        Problem(status: 404, code: ProblemCode.notFound),
      );
    }
    final claim = d['purpose'] == 'CLAIM_RETURN';
    return RecoveryContactView(
      receiverPhone: '01000000000',
      receiverName: claim ? '김피마' : null,
      roadAddress: claim ? '부산 부산진구 가야대로 482' : null,
      detailAddress: claim ? '가야 푸른아파트 105동 702호' : null,
      entranceMethod: claim ? EntranceMethod.call : null,
      entranceNote: claim ? '도착하면 전화 주세요' : null,
      lat: 35.1525,
      lng: 129.0430,
    );
  }

  final Duration latency;
  final DateTime Function() clock;

  /// 진행 목록에 보일지(앱 목 모드: 제안을 수락한 배송만 보인다). null 이면 전부 보인다.
  final bool Function(String deliveryId)? visible;
  static const riderId = 'rider-mock-1';

  /// MFC 포장 라벨 QR 형식(BR-23).
  static String qrFor(String packageId, {int version = 1}) =>
      'PKG:$packageId:$version';

  /// 목 포장 라벨에 QR 과 함께 찍힌 숫자(`Package.handoverCode`). 새 포장은 4자리,
  /// pkg-2 는 예전 6자리 포장(서버 0.23.0 전 LAN 과 같은 모양)을 시험한다.
  static const labelNumbers = <String, String>{
    'pkg-1': '1001',
    'pkg-2': '100200',
    'pkg-3': '1003',
    'pkg-4': '1004',
    'pkg-5': '1005',
    'pkg-6': '1006',
    'pkg-x': '1099',
  };

  /// 라벨 숫자 틀린 횟수(라이더·배송별 — 서버와 같게 5번이면 잠김).
  final _codeFails = <String, int>{};

  /// 끝난 배송(라이더가 더 맡고 있지 않음) — 목 제안의 최대 3건 계산에 쓴다.
  bool isFinished(String deliveryId) =>
      switch (_deliveries[deliveryId]?['state']) {
        'COMPLETED' || 'RETURNED_TO_STORE' || 'CANCELLED' => true,
        _ => false,
      };

  /// 반납 인증번호를 틀린 남은 횟수를 알릴 곳(앱이 연결 — 실서버 저장소와 같다).
  final ReturnAttempts? returnAttempts;

  /// 배송별 틀린 횟수(목).
  final _returnFails = <String, int>{};

  /// 목 MFC 반납 인증번호(직원 화면에 뜬다고 가정).
  static const returnHandoverCode = ReturnHandoverCode.mockCode;

  final _deliveries = <String, Map<String, Object?>>{
    'dlv-1': {
      'deliveryId': 'dlv-1',
      'version': 1,
      'type': 'FORWARD',
      'orderId': '48213075',
      'riderId': riderId,
      'mfcId': 'MFC-BSJ-01',
      'state': 'ASSIGNED',
      'packageIds': ['pkg-1', 'pkg-2'],
      'handoverIds': <String>[],
    },
  };

  /// packageId → {state: SEALED|HANDED_OVER, fence: auth id?, handoverId?}
  final _packages = <String, Map<String, Object?>>{
    'pkg-1': {'state': 'SEALED'},
    'pkg-2': {'state': 'SEALED'},
    'pkg-x': {'state': 'SEALED', 'otherDelivery': true},
  };
  final _results = <String, HandoverStep>{};
  final _sent = <String>{};
  int _seq = 0;
  int _photo = 0;

  MockCommit commitMode = MockCommit.applied;

  /// 재포장으로 무효가 된 라벨(구 버전 QR).
  final invalidatedQrs = <String>{};

  /// 연결이 끊긴 상태(수행 명령이 서버에 닿지 않는다).
  bool offline = false;

  /// 다음 사진 업로드를 실패시킨다.
  bool uploadFails = false;

  /// 주문 취소로 출고가 중지된 포장.
  final stoppedPackages = <String>{};

  final sentKeys = <String>[];
  final commitKeys = <String>[];

  Future<void> _wait() => Future<void>.delayed(latency);

  Map<String, Object?> deliveryJson(String id) => _deliveries[id]!;

  /// 다음 조회 몇 번을 404 로(막 만들어진 배송이 아직 안 읽히는 것 흉내 — 시험용).
  int notFoundNextGets = 0;

  @override
  Future<DeliveryView> get(String deliveryId) async {
    await _wait();
    if (notFoundNextGets > 0) {
      notFoundNextGets--;
      throw const ProblemFailure(
        Problem(status: 404, code: ProblemCode.notFound),
      );
    }
    final d = _deliveries[deliveryId];
    if (d == null) {
      throw const ProblemFailure(
        Problem(status: 404, code: ProblemCode.notFound),
      );
    }
    // 대화 화면을 열지 않고 배송 화면에 있어도 지원센터 처리(전달 재개 요청 반려 등)가 진행되게.
    for (final id in [..._helpAt.keys]) {
      if (_helpDelivery[id] == deliveryId) _advance(id);
    }
    return deliveryFromContract(ex.DeliveryExecution.fromJson(d));
  }

  @override
  Future<List<DeliveryView>> myActive() async {
    await _wait();
    return [
          for (final d in _deliveries.values)
            deliveryFromContract(ex.DeliveryExecution.fromJson(d)),
        ]
        .where((d) => isActive(d.state))
        .where(
          (d) =>
              autoAssigned.contains(d.deliveryId) ||
              (visible?.call(d.deliveryId) ?? true),
        )
        .toList();
  }

  /// 전달지(가짜 값). 실제처럼 픽업 뒤 ~ 전달 완료 전에만 준다.
  @override
  Future<DropInfo> dropInfo(String deliveryId) async {
    await _wait();
    final state = _deliveries[deliveryId]?['state'];
    if (state != 'PICKED_UP' &&
        state != 'ARRIVED_AT_CUSTOMER' &&
        state != 'FAILURE_REPORTED') {
      throw const DropInfoUnavailableFailure(DropInfoUnavailable.closed);
    }
    return mockDropInfo(deliveryId);
  }

  // ---------------------------------------------------------------- 인계

  @override
  Future<HandoverStep> authorize(
    String packageId, {
    required String riderId,
    required String deliveryId,
    required String scannedCode,
    required IdempotencyKey key,
  }) async {
    await _wait();
    final previous = _results[key.value];
    if (previous != null) return previous;
    final p = _packages[packageId];
    final delivery = _deliveries[deliveryId]!;
    final HandoverStep step;
    if (p == null) {
      step = const HandoverRejected(ProblemCode.notFound);
    } else if (invalidatedQrs.contains(scannedCode)) {
      step = const HandoverRejected(HandoverProblemCode.packageInvalidated);
    } else if (!(delivery['packageIds']! as List).contains(packageId)) {
      step = const HandoverRejected(HandoverProblemCode.deliveryMismatch);
    } else if (p['state'] == 'HANDED_OVER') {
      step = const HandoverRejected(HandoverProblemCode.alreadyHandedOver);
    } else if (stoppedPackages.contains(packageId)) {
      step = const HandoverRejected('INVALID_STATE');
    } else {
      final auth = 'hoa-${++_seq}';
      p['fence'] = auth;
      step = HandoverAuthorized(
        authorizationId: auth,
        fenceVersion: 1,
        packageId: packageId,
      );
    }
    _results[key.value] = step;
    return step;
  }

  /// 서버(`authorizeHandoverByCode`)와 같게: 모르는 배송 DELIVERY_MISMATCH, 그 배송의 밀봉 포장에 같은 숫자가
  /// 없으면 MISMATCH(남은 횟수), 5번째에 잠김(맞는 숫자도 거절), 둘 이상이면 AMBIGUOUS, 하나면 QR 과 같은 허가.
  @override
  Future<HandoverStep> authorizeByCode({
    required String riderId,
    required String deliveryId,
    required String handoverCode,
    required IdempotencyKey key,
  }) async {
    await _wait();
    codeKeys.add(key.value);
    final previous = _results[key.value];
    if (previous != null) return previous;
    final delivery = _deliveries[deliveryId];
    if (delivery == null) {
      return const HandoverRejected(HandoverProblemCode.deliveryMismatch);
    }
    final failKey = '$riderId/$deliveryId';
    final fails = _codeFails[failKey] ?? 0;
    final HandoverStep step;
    if (fails >= HandoverCode.maxAttempts) {
      step = const HandoverRejected(HandoverCode.locked);
    } else {
      final matches = [
        for (final p in (delivery['packageIds']! as List).cast<String>())
          if (labelNumbers[p] == handoverCode &&
              _packages[p]?['state'] == 'SEALED')
            p,
      ];
      if (matches.isEmpty) {
        final now = fails + 1;
        _codeFails[failKey] = now;
        step = now >= HandoverCode.maxAttempts
            ? const HandoverRejected(HandoverCode.locked)
            : HandoverRejected(
                HandoverCode.mismatch,
                attemptsLeft: HandoverCode.maxAttempts - now,
              );
      } else if (matches.length > 1) {
        step = const HandoverRejected(HandoverCode.ambiguous);
      } else {
        // QR 을 찍은 것과 같은 허가(같은 키).
        step = await authorize(
          matches.single,
          riderId: riderId,
          deliveryId: deliveryId,
          scannedCode: qrFor(matches.single),
          key: key,
        );
      }
    }
    _results[key.value] = step;
    if (codeLostReplies > 0) {
      // 서버는 처리했지만 응답이 오지 않았다(같은 키로 다시 보내면 같은 결과).
      codeLostReplies--;
      return const HandoverUnknown();
    }
    return step;
  }

  /// 라벨 숫자 허가에 쓴 멱등 키(시험용 — 숫자는 남기지 않는다).
  final codeKeys = <String>[];

  /// 다음 N번의 라벨 숫자 허가는 처리하되 응답을 잃는다(결과 불명 시연).
  int codeLostReplies = 0;

  @override
  Future<HandoverStep> commit(
    String packageId, {
    required String authorizationId,
    required int fenceVersion,
    required String riderId,
    required IdempotencyKey key,
  }) async {
    await _wait();
    commitKeys.add(key.value);
    final previous = _results[key.value];
    if (previous != null) return previous;
    final p = _packages[packageId]!;
    if (p['fence'] != authorizationId) {
      return const HandoverRejected('FENCE_VERSION_MISMATCH');
    }
    if (commitMode == MockCommit.unknownStillInProgress) {
      // 재고 응답 불명: fence 유지, 결과 모름.
      return const HandoverUnknown();
    }
    final handoverId = 'hof-$packageId';
    p
      ..['state'] = 'HANDED_OVER'
      ..['handoverId'] = handoverId
      ..remove('fence');
    final step = HandoverCommitted(handoverId);
    _results[key.value] = step;
    if (commitMode == MockCommit.unknownButApplied) {
      commitMode = MockCommit.applied;
      return const HandoverUnknown();
    }
    return step;
  }

  /// 불명이던 커밋을 서버가 나중에 확정했다.
  void settleInProgress() {
    for (final e in _packages.entries) {
      if (e.value['fence'] != null) {
        e.value
          ..['state'] = 'HANDED_OVER'
          ..['handoverId'] = 'hof-${e.key}'
          ..remove('fence');
      }
    }
    commitMode = MockCommit.applied;
  }

  @override
  Future<HandoverResolutionView> resolution(String packageId) async {
    await _wait();
    final p = _packages[packageId]!;
    if (stoppedPackages.contains(packageId)) {
      return const HandoverResolutionView(verdict: HandoverVerdict.stopped);
    }
    if (p['state'] == 'HANDED_OVER') {
      return HandoverResolutionView(
        verdict: HandoverVerdict.handedOver,
        handoverId: p['handoverId'] as String?,
      );
    }
    if (p['fence'] != null) {
      return const HandoverResolutionView(verdict: HandoverVerdict.inProgress);
    }
    return const HandoverResolutionView(verdict: HandoverVerdict.unknown);
  }

  // ---------------------------------------------------------------- 수행 명령

  @override
  Future<SendResult> send(QueueItem item) async {
    await _wait();
    sentKeys.add(item.id);
    if (offline) {
      return transitionFailureToSend(
        const UnknownResultFailure(transport: DioExceptionType.connectionError),
      );
    }
    if (_sent.contains(item.id)) return const SendAccepted();
    final d = _deliveries[item.targetId]!;
    final recovery = d['type'] == 'RETURN';
    String? reject;
    String? next;
    switch (item.kind) {
      // 회수 배송은 일반 단계(가게 도착·픽업·고객 도착·전달 완료)를 받지 않는다(409).
      case DeliveryCommandKind.storeArrival ||
              DeliveryCommandKind.pickup ||
              DeliveryCommandKind.customerArrival ||
              DeliveryCommandKind.completion
          when recovery:
        next = null;
      case DeliveryCommandKind.returnPickup:
        final refs = (item.payload['evidenceRefs'] as List?) ?? const [];
        if (refs.isEmpty) {
          reject = HandoverProblemCode.evidenceRequired;
        } else {
          // 전달 실패 반납은 받음이 없다(409).
          next =
              recovery &&
                  d['purpose'] != 'FAILED_DELIVERY_RETURN' &&
                  d['state'] == 'ASSIGNED'
              ? 'RETURN_PICKED_UP'
              : null;
        }
      case DeliveryCommandKind.returnToStore:
        // 반납 인증번호(execution 0.27.0, 서버와 같게): 틀리면 MISMATCH(남은 횟수), 5번이면 잠김(맞는 번호도 거절).
        final code = item.payload['handoverCode'];
        final fails = _returnFails[item.targetId] ?? 0;
        if (fails >= ReturnHandoverCode.maxAttempts) {
          returnAttempts?.record(item.targetId, null);
          reject = ReturnHandoverCode.locked;
          break;
        }
        if (code != null && code != returnHandoverCode) {
          final now = fails + 1;
          _returnFails[item.targetId] = now;
          if (now >= ReturnHandoverCode.maxAttempts) {
            returnAttempts?.record(item.targetId, null);
            reject = ReturnHandoverCode.locked;
          } else {
            returnAttempts?.record(
              item.targetId,
              ReturnHandoverCode.maxAttempts - now,
            );
            reject = ReturnHandoverCode.mismatch;
          }
          break;
        }
        returnAttempts?.record(item.targetId, null);
        // 전달 실패 반납은 받음 없이 배정에서 바로 반납.
        next =
            d['state'] == 'RETURN_PICKED_UP' ||
                (d['purpose'] == 'FAILED_DELIVERY_RETURN' &&
                    d['state'] == 'ASSIGNED')
            ? 'RETURNED_TO_STORE'
            : null;
      case DeliveryCommandKind.storeArrival:
        next = d['state'] == 'ASSIGNED' ? 'ARRIVED_AT_STORE' : null;
      case DeliveryCommandKind.pickup:
        final ids = (item.payload['handoverIds']! as List)
            .cast<String>()
            .toSet();
        final need = {
          for (final pid in (d['packageIds']! as List).cast<String>())
            _packages[pid]?['handoverId'],
        };
        if (need.contains(null) || !ids.containsAll(need)) {
          reject = HandoverProblemCode.handoverNotConfirmed;
        } else {
          next = 'PICKED_UP';
          d['handoverIds'] = ids.toList();
        }
      case DeliveryCommandKind.customerArrival:
        next = d['state'] == 'PICKED_UP' ? 'ARRIVED_AT_CUSTOMER' : null;
      case DeliveryCommandKind.completion:
        final refs = (item.payload['photoRefs'] as List?) ?? const [];
        if (refs.isEmpty) {
          reject = HandoverProblemCode.evidenceRequired;
        } else {
          next = d['state'] == 'ARRIVED_AT_CUSTOMER' ? 'COMPLETED' : null;
        }
      case DeliveryCommandKind.failure:
        final refs = (item.payload['evidenceRefs'] as List?) ?? const [];
        final contacts = (item.payload['contactAttempts'] as List?) ?? const [];
        const customerReasons = {
          'CUSTOMER_ABSENT',
          'UNREACHABLE',
          'ADDRESS_ERROR',
          'REFUSED',
        };
        if (refs.isEmpty) {
          reject = HandoverProblemCode.evidenceRequired;
        } else if (customerReasons.contains(item.payload['reason']) &&
            contacts.length < 2) {
          reject = HandoverProblemCode.contactAttemptsRequired;
        } else if (d['state'] == 'PICKED_UP' ||
            d['state'] == 'ARRIVED_AT_CUSTOMER' ||
            // 반품 회수는 받기 전(배정)에 실패 등록(계약 0.10.0).
            (d['purpose'] == 'CLAIM_RETURN' && d['state'] == 'ASSIGNED')) {
          // 운영자 확정 전까지 진행 중(FAILURE_REPORTED). 반려되면 이 상태로 돌아간다.
          _beforeFailure[item.targetId] = d['state']! as String;
          next = 'FAILURE_REPORTED';
          // 실패 등록이 같은 ID 의 지원센터 대화를 함께 연다(execution 0.14.0).
          _helpAt.putIfAbsent(item.id, clock);
          _helpDelivery[item.id] = item.targetId;
          _helpCategory[item.id] = HelpCategory.customerUnreachable;
          helpDetails[item.id] = item.payload['detail'] as String?;
          _helpPhotos[item.id] = [
            ...((item.payload['evidenceRefs'] as List?) ?? const [])
                .cast<String>(),
          ];
          d['failure'] = {
            'reason': item.payload['reason'],
            'helpRequestId': item.id,
          };
        }
    }
    if (reject != null) {
      return transitionFailureToSend(
        ProblemFailure(Problem(status: 422, code: reject)),
      );
    }
    if (next == null) {
      return transitionFailureToSend(
        const ProblemFailure(
          Problem(status: 409, code: ProblemCode.invalidState),
        ),
      );
    }
    _sent.add(item.id);
    d
      ..['state'] = next
      ..['version'] = (d['version']! as int) + 1;
    return const SendAccepted();
  }

  // ---------------------------------------------------------------- 배차취소

  final cancelKeys = <String>[];

  @override
  Future<CancelOutcome> cancel(
    String deliveryId, {
    required IdempotencyKey key,
  }) async {
    await _wait();
    cancelKeys.add(key.value);
    final d = _deliveries[deliveryId]!;
    if (d['state'] == 'CANCELLED') return CancelOutcome.accepted;
    // 픽업 뒤에는 배차취소가 아니라 지원센터 처리다.
    if (d['state'] != 'ASSIGNED' && d['state'] != 'ARRIVED_AT_STORE') {
      return CancelOutcome.pickedUpCaseRequired;
    }
    d
      ..['state'] = 'CANCELLED'
      ..['version'] = (d['version']! as int) + 1;
    return CancelOutcome.accepted;
  }

  // ---------------------------------------------------------------- 도움요청 · 지원센터 대화
  //
  // 목 진행(시간 기준, [clock]): 접수(OPEN) → [assignAfter] 뒤 상담원 배정(IN_PROGRESS, 접수번호,
  // 첫 인사) → 라이더가 말하면 [replyAfter] 뒤 답장 → 라이더 두 번째 말에 답한 뒤 처리 완료(RESOLVED).
  // 상담 대화는 계약에 없어 목에서만 있다(백엔드 요청 §11).

  static const assignAfter = Duration(seconds: 10);
  static const replyAfter = Duration(seconds: 4);

  /// 라이더가 대화에 이 말을 쓰면(고객과 다시 연락돼 전달할 수 있음) 상담원이 전달 불가를
  /// 반려한다(운영자 REJECT → 실패 등록 전 상태). 목 상담원 흉내다.
  static const resumeHint = '전달할 수 있어요';

  final _beforeFailure = <String, String>{};

  /// 운영자가 도움요청을 닫았다(시험용 — 실서버는 백오피스가 사건을 닫을 때).
  void closeHelp(String requestId) => _helpResolved.add(requestId);
  final resumeKeys = <String>[];

  @override
  Future<void> requestFailureResume(
    String deliveryId, {
    String? note,
    required IdempotencyKey key,
  }) async {
    await _wait();
    final d = _deliveries[deliveryId]!;
    if (d['state'] != 'FAILURE_REPORTED') {
      throw const ProblemFailure(
        Problem(status: 409, code: ProblemCode.invalidState),
      );
    }
    final failure = Map<String, Object?>.from(
      (d['failure'] as Map?) ?? const {},
    );
    final helpId = failure['helpRequestId'] as String?;
    if (resumeKeys.contains(key.value)) return;
    resumeKeys.add(key.value);
    failure['resumeRequestedAt'] = clock().toUtc().toIso8601String();
    d['failure'] = failure;
    // 대화에 "[전달 재개 요청] …" 이 남는다 — 목 상담원이 반려한다([resumeHint]).
    if (helpId != null) {
      _threads
          .putIfAbsent(helpId, () => [])
          .add(
            _msg(
              SupportSender.rider,
              '[전달 재개 요청] ${note ?? resumeHint}',
              clock(),
            ),
          );
    }
  }

  final _helpDelivery = <String, String>{};
  final _helpCategory = <String, HelpCategory>{};

  @override
  Future<List<HelpRecord>> helpRequests(String deliveryId) async {
    await _wait();
    return [
      for (final id in _helpAt.keys)
        if (_helpDelivery[id] == deliveryId)
          () {
            _advance(id);
            return (
              requestId: id,
              category: _helpCategory[id] ?? HelpCategory.other,
              detail: helpDetails[id],
              sentAt: _helpAt[id]!,
              state: _helpResolved.contains(id)
                  ? HelpState.resolved
                  : _helpCase.containsKey(id)
                  ? HelpState.inProgress
                  : HelpState.open,
              caseId: _helpCase[id],
            );
          }(),
    ];
  }

  final _helpAt = <String, DateTime>{};
  final _helpAnswered = <String, int>{};
  final _helpCase = <String, String>{};
  final _helpResolved = <String>{};
  final _threads = <String, List<SupportMessage>>{};
  final _threadKeys = <String>{};
  int _msgSeq = 0;

  /// 받은 도움요청 내용(시험 확인용).
  final helpDetails = <String, String?>{};

  /// 다음 도움요청 응답을 1회 잃는다(서버는 접수함).
  bool loseNextHelpResponse = false;

  /// 다음 도움요청을 서버가 거절한 것처럼(422 등) — 접수 기록을 남기지 않는다.
  String? rejectNextHelpCode;

  @override
  Future<void> requestHelp(
    String deliveryId,
    HelpCategory category, {
    String? detail,
    List<String>? evidenceRefs,
    required IdempotencyKey key,
  }) async {
    await _wait();
    if (rejectNextHelpCode case final code?) {
      rejectNextHelpCode = null;
      throw ProblemFailure(Problem(status: 422, code: code));
    }
    _helpAt.putIfAbsent(key.value, clock);
    _helpDelivery[key.value] = deliveryId;
    _helpCategory[key.value] = category;
    helpDetails[key.value] = detail;
    _helpPhotos[key.value] = [...?evidenceRefs];
    if (loseNextHelpResponse) {
      loseNextHelpResponse = false;
      throw UnknownResultFailure(requestId: key.value, httpStatus: 504);
    }
  }

  SupportMessage _msg(SupportSender sender, String text, DateTime at) =>
      SupportMessage(
        id: 'msg-${++_msgSeq}',
        sender: sender,
        text: text,
        at: at,
      );

  /// 목 지원센터: 전달 불가 신고 뒤 [confirmAfter] 동안 재개 요청이 없으면 확정(회수 — 상품은 라이더에게),
  /// [returnAssignAfter] 뒤 같은 라이더에게 반납 배송(FAILED_DELIVERY_RETURN)을 배정한다(execution 0.15.0).
  static const confirmAfter = Duration(seconds: 45);
  static const returnAssignAfter = Duration(seconds: 3);

  /// 운영자가 "다른 라이더가 반납"(returnBy OTHER_RIDER)으로 확정한 것처럼 — 반납 배송 ID 는 주지만 내게는 없다(404).
  bool returnByOtherRider = false;

  /// 제안 없이 배정된 배송(반납) — 진행 목록에 보인다.
  final autoAssigned = <String>{};

  /// 시험용: 전달 불가 신고가 접수된 상태(실패 등록이 연 대화 [requestId])로 만든다.
  void seedFailureReport(String deliveryId, String requestId) {
    _helpAt[requestId] = clock();
    _helpDelivery[requestId] = deliveryId;
    _helpCategory[requestId] = HelpCategory.customerUnreachable;
    final d = _deliveries[deliveryId]!;
    _beforeFailure[deliveryId] = d['state']! as String;
    d
      ..['state'] = 'FAILURE_REPORTED'
      ..['failure'] = {'reason': 'UNREACHABLE', 'helpRequestId': requestId};
  }

  void _maybeConfirm(String id, DateTime now, List<SupportMessage> thread) {
    final deliveryId = _helpDelivery[id];
    final d = deliveryId == null ? null : _deliveries[deliveryId];
    final failure = (d?['failure'] as Map?)?.cast<String, Object?>();
    if (d == null || failure == null || failure['helpRequestId'] != id) return;
    final at = _helpAt[id]!;
    if (d['state'] == 'FAILURE_REPORTED' &&
        failure['resumeRequestedAt'] == null &&
        !now.isBefore(at.add(confirmAfter))) {
      _beforeFailure.remove(deliveryId);
      d
        ..['state'] = 'FAILED'
        ..['version'] = (d['version']! as int) + 1
        ..['failure'] = {
          ...failure,
          'decision': 'CONFIRM',
          'custody': 'RIDER',
          'decidedAt': at.add(confirmAfter).toUtc().toIso8601String(),
        };
      thread.add(
        _msg(
          SupportSender.agent,
          '확인했어요. 전달 불가로 확정할게요. 상품은 MFC에 반납해 주세요 — 반납 배송을 곧 배정해 드릴게요.',
          at.add(confirmAfter),
        ),
      );
      return;
    }
    final decided = DateTime.tryParse(failure['decidedAt'] as String? ?? '');
    if (d['state'] == 'FAILED' &&
        failure['decision'] == 'CONFIRM' &&
        failure['returnDeliveryId'] == null &&
        decided != null &&
        !now.isBefore(decided.add(returnAssignAfter))) {
      final rid = 'ret-$deliveryId';
      if (returnByOtherRider) {
        // 다른 라이더의 배송 — 내 조회에는 없다(404)
        d['failure'] = {
          ...failure,
          'returnDeliveryId': rid,
          'returnBy': 'OTHER_RIDER',
        };
        return;
      }
      final trip = mockTrip(deliveryId!);
      _deliveries[rid] = {
        'deliveryId': rid,
        'version': 1,
        'type': 'RETURN',
        'purpose': 'FAILED_DELIVERY_RETURN',
        'originDeliveryId': deliveryId,
        'riderId': riderId,
        'mfcId': d['mfcId'],
        'mfcName': trip.store.name,
        'state': 'ASSIGNED',
        'packageIds': <String>[],
        'handoverIds': <String>[],
        'orderSummary': {
          'orderNumber': trip.orderNo,
          'items': [
            for (final i in trip.items)
              {'name': i.name, 'qty': i.qty, 'lineAmount': i.amount},
          ],
        },
      };
      autoAssigned.add(rid);
      d['failure'] = {...failure, 'returnDeliveryId': rid};
    }
  }

  /// 시간이 지난 만큼 상담원 쪽 진행을 만든다.
  void _advance(String id) {
    final at = _helpAt[id];
    if (at == null) return;
    final now = clock();
    final thread = _threads.putIfAbsent(id, () => []);
    _maybeConfirm(id, now, thread);
    if (!_helpCase.containsKey(id) && now.difference(at) >= assignAfter) {
      _helpCase[id] = 'CS-${1001 + _helpCase.length}';
      thread.add(
        _msg(
          SupportSender.agent,
          '안녕하세요, PMart 지원센터입니다. 접수하신 건을 확인하고 있어요. '
          '상황을 조금 더 알려 주시겠어요?',
          at.add(assignAfter),
        ),
      );
    }
    // 아직 답하지 않은 라이더 메시지(상담원 배정 전에 쓴 것도 배정 뒤에 답한다).
    final riderMsgs = thread.where((m) => m.sender == SupportSender.rider);
    final riderSaid = riderMsgs.length;
    final last = riderMsgs.lastOrNull;
    final caseAt = at.add(assignAfter);
    final replyAt = last == null
        ? now
        : (last.at.isAfter(caseAt) ? last.at : caseAt).add(replyAfter);
    if (_helpCase.containsKey(id) &&
        !_helpResolved.contains(id) &&
        last != null &&
        riderSaid > (_helpAnswered[id] ?? 0) &&
        !now.isBefore(replyAt)) {
      _helpAnswered[id] = riderSaid;
      // 고객과 다시 연락돼 전달할 수 있다 → 전달 불가 반려(실패 등록 전 상태로).
      final deliveryId = _helpDelivery[id];
      final d = deliveryId == null ? null : _deliveries[deliveryId];
      if (last.text.contains(resumeHint) &&
          d != null &&
          d['state'] == 'FAILURE_REPORTED') {
        d
          ..['state'] =
              _beforeFailure.remove(deliveryId) ?? 'ARRIVED_AT_CUSTOMER'
          ..['version'] = (d['version']! as int) + 1;
        thread.add(
          _msg(
            SupportSender.agent,
            '확인했어요. 전달 불가를 반려했으니 고객에게 전달을 계속해 주세요.',
            replyAt,
          ),
        );
        return;
      }
      // 목 상담원은 처리 완료로 바꾸지 않는다(실제로 처리한 것이 없는데 "처리 완료"가 보이면 헷갈린다 —
      // 사용자 지적 2026-11-17). 처리 끝은 운영자가 닫을 때만([closeHelp]).
      final reply = riderSaid >= 2
          ? '확인했어요. 계속 살펴보고 있으니 더 알려 주실 게 있으면 말씀해 주세요.'
          : '알려 주셔서 감사해요. 매장과 확인해서 바로 안내드릴게요.';
      thread.add(_msg(SupportSender.agent, reply, replyAt));
    }
  }

  @override
  Future<HelpStatusView> helpStatus(
    String deliveryId,
    IdempotencyKey key,
  ) async {
    await _wait();
    final id = key.value;
    if (!_helpAt.containsKey(id)) {
      return (state: HelpState.unknown, caseId: null);
    }
    _advance(id);
    return (
      state: _helpResolved.contains(id)
          ? HelpState.resolved
          : _helpCase.containsKey(id)
          ? HelpState.inProgress
          : HelpState.open,
      caseId: _helpCase[id],
    );
  }

  @override
  Future<List<SupportMessage>> threadMessages(
    String deliveryId,
    String requestId,
  ) async {
    await _wait();
    _advance(requestId);
    return List.unmodifiable(_threads[requestId] ?? const []);
  }

  @override
  Future<void> sendMessage(
    String deliveryId,
    String requestId,
    String text, {
    required IdempotencyKey key,
  }) async {
    await _wait();
    // 같은 키 = 같은 메시지.
    if (!_threadKeys.add(key.value)) {
      return;
    }
    _advance(requestId);
    _threads
        .putIfAbsent(requestId, () => [])
        .add(_msg(SupportSender.rider, text, clock()));
  }

  // ---------------------------------------------------------------- 사진(BR-07)

  @override
  Future<String> upload(
    String deliveryId,
    LocalPhoto photo, {
    required IdempotencyKey key,
  }) async {
    await _wait();
    if (uploadFails) {
      uploadFails = false;
      throw const NetworkFailure(DioExceptionType.connectionTimeout);
    }
    final ref = 'photo-${++_photo}';
    photos[ref] = photo.bytes;
    return ref;
  }

  /// 올린 사진(서버 저장 흉내).
  final photos = <String, Uint8List>{};
  final _helpPhotos = <String, List<String>>{};

  @override
  Future<List<String>> requestPhotoRefs(
    String deliveryId,
    String requestId,
  ) async {
    await _wait();
    return _helpPhotos[requestId] ?? const [];
  }

  @override
  Future<Uint8List> photo(String deliveryId, String photoRef) async {
    await _wait();
    return photos[photoRef] ??
        (throw const ProblemFailure(
          Problem(status: 404, code: ProblemCode.notFound),
        ));
  }
}
