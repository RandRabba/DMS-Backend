// No FCM registration before sign-in (B1): Firebase must not create a token when the app opens, only
// PushNotifications.signedIn asks for one, and nothing turns Firebase's automatic start back on (Firebase saves
// setAutoInitEnabled(true) on the phone, and it then overrides the manifest at every later launch).
import 'dart:async';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:patient_interface/push.dart';

class CountingMessaging implements PushMessaging {
  final refresh = StreamController<String>.broadcast();
  var tokenRequests = 0, deleted = 0;

  @override
  Future<bool> requestPermission() async => true;
  @override
  Future<String?> getToken() async {
    tokenRequests++;
    return 'fcm-token-1';
  }

  @override
  Stream<String> get onTokenRefresh => refresh.stream;
  @override
  Stream<PushEvent> get onForeground => const Stream.empty();
  @override
  Stream<PushEvent> get onOpened => const Stream.empty();
  @override
  Future<PushEvent?> initialOpened() async => null;
  @override
  Future<void> deleteToken() async => deleted++;
}

PushNotifications app(CountingMessaging m, List<http.Request> requests) =>
    PushNotifications(
      messaging: m,
      registry: DeviceRegistry(
        idToken: () async => 'id-token-patient',
        baseUrl: 'http://backend/api/v1',
        client: MockClient((r) async {
          requests.add(r);
          return http.Response('', 204);
        }),
      ),
      lang: () => 'en',
      chatOnScreen: () => false,
      openChat: () {},
      showNotice: () {},
    );

Future<void> settle() => Future<void>.delayed(Duration.zero);

void main() {
  test('the Android app does not start Firebase Cloud Messaging by itself', () {
    final manifest = File(
      'android/app/src/main/AndroidManifest.xml',
    ).readAsStringSync();
    expect(
      RegExp(
        r'android:name="firebase_messaging_auto_init_enabled"\s+android:value="false"',
      ).hasMatch(manifest),
      isTrue,
    );
  });

  test('nothing in the app turns the automatic start back on', () {
    final callers = Directory('lib')
        .listSync(recursive: true)
        .whereType<File>()
        .where((f) => f.path.endsWith('.dart'))
        .where((f) => f.readAsStringSync().contains('setAutoInitEnabled'))
        .map((f) => f.path)
        .toList();
    expect(callers, isEmpty);
  });

  test(
    'a token only after sign-in: not at launch, not after sign-out, not at the next launch',
    () async {
      final m = CountingMessaging();
      final requests = <http.Request>[];

      final first = app(m, requests); // app opened, nobody signed in
      await settle();
      expect(m.tokenRequests, 0);

      await first.signedIn();
      expect(m.tokenRequests, 1);
      expect(requests.single.url.path, '/api/v1/me/devices');

      await first.signingOut();
      await first.lastRemoval;
      expect(m.deleted, 1);
      m.refresh.add('fcm-token-2'); // a late token from Firebase
      await settle();
      expect(requests.map((r) => r.url.path), [
        '/api/v1/me/devices',
        '/api/v1/me/devices/remove',
      ]);

      app(m, requests); // next launch, still signed out
      await settle();
      expect(m.tokenRequests, 1);

      final again = app(m, requests); // signed in again
      await again.signedIn();
      expect(m.tokenRequests, 2);
      expect(requests.last.url.path, '/api/v1/me/devices');
    },
  );
}
