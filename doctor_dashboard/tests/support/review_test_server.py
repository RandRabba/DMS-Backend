"""TEST SERVER for the dashboard's opt-in clinical review integration test (tests/clinical-review-integration.test.js).

The REAL System Backend app (backend/app) on 127.0.0.1 with the backend's OWN test doubles: the in-memory FakeFirestore
(backend/tests/fake_firestore.py) and the test token verifier (tokens of backend/tests/conftest.py: "doctor-token" =
doc1, "patient-token" = p1, "patient2-token" = p2). SYNTHETIC data only; no Firebase project is contacted.

Single-doctor setup: doc1 is the only doctor; p1 is doc1's patient number 1; p2 exists but is NOT linked to doc1.
Approver settings come from the process environment, exactly as in production (GMP_NUTRITION_TARGET_APPROVER_UIDS,
GMP_NUTRITION_TARGET_ALLOW_SELF_APPROVAL); the defaults stay the backend's safe defaults (nobody may approve).

usage: <backend .venv python> review_test_server.py <backend dir> <port>
"""
import sys

BACKEND, PORT = sys.argv[1], int(sys.argv[2])
sys.path.insert(0, BACKEND)

import uvicorn  # noqa: E402

from app.api.v1 import patient_info as api  # noqa: E402
from app.auth import deps  # noqa: E402
from app.auth.tokens import InvalidTokenError  # noqa: E402
from app.core.firebase import get_db  # noqa: E402
from app.main import app  # noqa: E402
from app.repositories import patient_info_repository  # noqa: E402
from app.repositories.gmp_data_repository import GmpDataRepository  # noqa: E402
from tests.conftest import TOKENS  # noqa: E402
from tests.fake_firestore import FakeFirestore  # noqa: E402

db = FakeFirestore()
db.put("users", "doc1", {"role": "doctor", "email": "doctor@example.test", "fullName": "SYNTHETIC Doctor"})
db.put("users", "p1", {"role": "patient", "email": "p1@example.test", "fullName": "SYNTHETIC Patient One",
                       "diabetesType": "Type 2"})
db.put("users", "p2", {"role": "patient", "email": "p2@example.test", "fullName": "SYNTHETIC Patient Two"})
db.put("doctors", "doc1", {"lastSeq": 1})
db.put("doctors", "doc1", "patients", "p1", {"patientUid": "p1", "seq": 1})


class LinkedRepo(GmpDataRepository):
    """The real repository on the fake; only the collection-group link query (unsupported by the fake) is replaced."""

    def linked_doctors(self, patient_uid):
        return ["doc1"] if self._db.collection("doctors").document("doc1").collection("patients") \
            .document(patient_uid).get().exists else []


def fake_verify(token, **_):
    if token not in TOKENS:
        raise InvalidTokenError("bad token")
    return TOKENS[token]


deps.verify_token = fake_verify
patient_info_repository.run_transaction = lambda d, work: work(d.transaction())
app.dependency_overrides[get_db] = lambda: db
app.dependency_overrides[api.get_context_repository] = lambda: LinkedRepo(db)

if __name__ == "__main__":
    print(f"REVIEW TEST SERVER READY http://127.0.0.1:{PORT}", flush=True)
    uvicorn.run(app, host="127.0.0.1", port=PORT, log_level="warning", lifespan="off")   # no Firebase start-up
