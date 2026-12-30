import base64
import io

import numpy as np
from bson import ObjectId
from PIL import Image

import backend.main as backend_main


def _make_mri_bytes(fmt="PNG", size=(224, 224)):
    w, h = size
    yy, xx = np.mgrid[0:h, 0:w]
    skull = (((xx - w / 2.0) / (w * 0.38)) ** 2 + ((yy - h / 2.0) / (h * 0.42)) ** 2) <= 1.0
    tumor = (((xx - w * 0.62) / (w * 0.09)) ** 2 + ((yy - h * 0.42) / (h * 0.09)) ** 2) <= 1.0
    gray = np.zeros((h, w), dtype=np.uint8)
    gray[skull] = 110
    gray[tumor] = 235
    rgb = np.stack([gray, gray, gray], axis=-1)
    buf = io.BytesIO()
    Image.fromarray(rgb).save(buf, format=fmt)
    return buf.getvalue()


def _login_admin(client):
    res = client.post("/login", json=client.admin_credentials)
    assert res.status_code == 200
    return res.json()


def test_admin_login_wrong_password_and_logout_session_invalidation(client):
    # Wrong password rejected
    bad_pw = client.post(
        "/login",
        json={
            "email": client.admin_credentials["email"],
            "password": "WrongPassword123",
            "role": "admin",
        },
    )
    assert bad_pw.status_code == 401

    # Role mismatch rejected
    bad_role = client.post(
        "/login",
        json={
            "email": client.admin_credentials["email"],
            "password": client.admin_credentials["password"],
            "role": "patient",
        },
    )
    assert bad_role.status_code == 401

    # Successful login sets HttpOnly, SameSite=lax cookie and stores session with expires_at
    ok = client.post("/login", json=client.admin_credentials)
    assert ok.status_code == 200
    body = ok.json()
    assert body["success"] is True
    assert body["role"] == "admin"
    assert "token" in body
    set_cookie = ok.headers.get("set-cookie", "")
    assert "HttpOnly" in set_cookie
    assert "SameSite=lax" in set_cookie
    assert backend_main.sessions_collection.count_documents({}) == 1

    # Protected route succeeds while logged in
    assert client.get("/analytics").status_code == 200

    # Logout invalidates session in MongoDB and rejects subsequent requests
    out = client.post("/logout")
    assert out.status_code == 200
    assert backend_main.sessions_collection.count_documents({}) == 0
    assert client.get("/analytics").status_code == 401
    assert (
        client.get("/analytics", headers={"Authorization": f"Bearer {body['token']}"}).status_code
        == 401
    )


def test_patient_registration_generates_unique_id_and_temp_password(client):
    _login_admin(client)

    payload = {
        "patientName": "Alice Johnson",
        "age": 44,
        "gender": "Female",
        "phone": "555-0101",
        "doctorName": "Dr. Sharma",
    }
    res1 = client.post("/patients", json=payload)
    assert res1.status_code == 201
    data1 = res1.json()
    assert data1["success"] is True
    assert data1["patient_id"].startswith("PAT-")
    assert data1["portal_email"]
    assert len(data1["temporary_password"]) >= 8

    res2 = client.post("/patients", json={**payload, "patientName": "Bob Smith"})
    assert res2.status_code == 201
    data2 = res2.json()
    assert data2["patient_id"] != data1["patient_id"]

    # Stored user has bcrypt hash (not plaintext) and patient can log in
    user_doc = backend_main.users_collection.find_one({"email": data1["portal_email"]})
    assert user_doc is not None
    assert user_doc["password_hash"].startswith("$2b$")
    assert user_doc["password_hash"] != data1["temporary_password"]

    client.post("/logout")
    pat_login = client.post(
        "/login",
        json={
            "email": data1["portal_email"],
            "password": data1["temporary_password"],
            "role": "patient",
        },
    )
    assert pat_login.status_code == 200
    assert pat_login.json()["patient_id"] == data1["patient_id"]


def test_valid_mri_upload_jpg_and_png(client):
    _login_admin(client)

    for filename, fmt, mime in [
        ("scan.jpg", "JPEG", "image/jpeg"),
        ("scan.png", "PNG", "image/png"),
    ]:
        img_bytes = _make_mri_bytes(fmt=fmt, size=(256, 200))
        res = client.post("/predict", files={"file": (filename, img_bytes, mime)})
        assert res.status_code == 200, res.text
        data = res.json()
        assert data["success"] is True
        assert data["predicted_class"] in {"glioma", "meningioma", "notumor", "pituitary"}
        assert 0.0 <= data["confidence"] <= 1.0
        assert abs(sum(data["probabilities"].values()) - 1.0) < 1e-4

        cam = data["gradcam_image"]
        assert cam and cam.startswith("data:image/jpeg;base64,")
        decoded = Image.open(io.BytesIO(base64.b64decode(cam.split(",", 1)[1])))
        assert decoded.size == (224, 224)


def test_invalid_file_upload_edge_cases(client):
    _login_admin(client)

    bad_cases = [
        ("notes.txt", b"plain text", "text/plain"),
        ("report.pdf", b"%PDF-1.4 fake pdf", "application/pdf"),
        ("corrupt.jpg", b"not-a-valid-jpeg-payload", "image/jpeg"),
        ("empty.png", b"", "image/png"),
        ("oversized.png", b"0" * (10 * 1024 * 1024 + 1), "image/png"),
    ]
    for fname, content, mime in bad_cases:
        res = client.post("/predict", files={"file": (fname, content, mime)})
        assert res.status_code in (400, 422), f"{fname} returned {res.status_code}: {res.text}"
        assert res.json().get("success") is False or "detail" in res.json()


def test_save_report_retrieval_and_analytics(client):
    _login_admin(client)

    pat = client.post(
        "/patients",
        json={
            "patientName": "Clara Oswald",
            "age": 31,
            "gender": "Female",
            "phone": "555-0199",
        },
    ).json()
    pid = pat["patient_id"]

    samples = [
        ("glioma", 0.91, "Urgent neurosurgical review advised."),
        ("meningioma", 0.85, "Follow-up MRI in 3 months."),
        ("pituitary", 0.78, "Endocrinology consult recommended."),
        ("notumor", 0.96, "No acute intracranial abnormality."),
    ]
    for pred_cls, conf, remarks in samples:
        save_res = client.post(
            "/save-report",
            json={
                "patient_id": pid,
                "predicted_class": pred_cls,
                "confidence": conf,
                "remarks": remarks,
            },
        )
        assert save_res.status_code == 201

    rep_res = client.get("/reports")
    assert rep_res.status_code == 200
    reports = rep_res.json()["reports"]
    assert len(reports) == 4
    assert {r["remarks"] for r in reports} == {s[2] for s in samples}

    analytics_res = client.get("/analytics")
    assert analytics_res.status_code == 200
    stats = analytics_res.json()
    assert stats["total_patients"] == 1
    assert stats["mri_uploaded"] == 4
    assert stats["glioma_cases"] == 1
    assert stats["meningioma_cases"] == 1
    assert stats["pituitary_cases"] == 1
    assert stats["notumor_cases"] == 1
    assert "gbm_cases" not in stats
    assert "lgg_cases" not in stats
    assert stats["accuracy"] == 87.5


def test_rbac_and_patient_idor_prevention(client):
    # Unauthenticated requests fail with 401
    assert client.get("/patients").status_code == 401
    assert client.get("/reports").status_code == 401
    assert client.get("/patient/reports").status_code == 401
    assert client.get("/analytics").status_code == 401

    _login_admin(client)

    p1 = client.post(
        "/patients",
        json={"patientName": "Patient One", "age": 29, "gender": "Male", "phone": "555-1111"},
    ).json()
    p2 = client.post(
        "/patients",
        json={"patientName": "Patient Two", "age": 52, "gender": "Female", "phone": "555-2222"},
    ).json()

    r1 = client.post(
        "/save-report",
        json={"patient_id": p1["patient_id"], "predicted_class": "notumor", "confidence": 0.95},
    ).json()
    r2 = client.post(
        "/save-report",
        json={"patient_id": p2["patient_id"], "predicted_class": "glioma", "confidence": 0.88},
    ).json()

    client.post("/logout")

    # Log in as Patient One
    login_p1 = client.post(
        "/login",
        json={
            "email": p1["portal_email"],
            "password": p1["temporary_password"],
            "role": "patient",
        },
    )
    assert login_p1.status_code == 200

    # Patient One can access only their own reports
    own = client.get("/patient/reports")
    assert own.status_code == 200
    own_list = own.json()["reports"]
    assert len(own_list) == 1
    assert own_list[0]["id"] == r1["id"]
    assert own_list[0]["patient_id"] == p1["patient_id"]

    # IDOR attempts on Patient Two's data are rejected (403)
    assert client.get(f"/reports?patient_id={p2['patient_id']}").status_code == 403
    assert client.get(f"/reports/{r2['id']}").status_code == 403
    assert client.get(f"/reports/{ObjectId()}").status_code == 404

    # Admin routes are rejected (403)
    assert client.get("/analytics").status_code == 403
    assert client.get("/patients").status_code == 403
    assert (
        client.post(
            "/patients",
            json={"patientName": "Hack", "age": 20, "gender": "Other", "phone": "555-9999"},
        ).status_code
        == 403
    )
    assert (
        client.post(
            "/save-report",
            json={"patient_id": p1["patient_id"], "predicted_class": "notumor", "confidence": 0.9},
        ).status_code
        == 403
    )
    assert (
        client.post(
            "/predict",
            files={"file": ("scan.png", _make_mri_bytes(), "image/png")},
        ).status_code
        == 403
    )


def test_patient_registration_sms_status_and_twilio_delivery(client, monkeypatch):
    _login_admin(client)

    for var in (
        "SMS_PROVIDER",
        "TEXTBEE_API_KEY",
        "TEXTBEE_DEVICE_ID",
        "ANDROID_SMS_URL",
        "ANDROID_SMS_USERNAME",
        "ANDROID_SMS_PASSWORD",
        "ANDROID_SMS_TOKEN",
        "TWILIO_ACCOUNT_SID",
        "TWILIO_AUTH_TOKEN",
        "TWILIO_FROM_NUMBER",
    ):
        monkeypatch.delenv(var, raising=False)
    monkeypatch.setenv("DEFAULT_COUNTRY_CODE", "+91")

    res_unconfigured = client.post(
        "/patients",
        json={
            "patientName": "NoGateway Patient",
            "age": 31,
            "gender": "Female",
            "phone": "98201 44120",
        },
    )
    assert res_unconfigured.status_code == 201
    unconf = res_unconfigured.json()
    assert unconf["sms_status"] == "not_configured"
    assert unconf["sms_to"] == "+919820144120"

    monkeypatch.setenv("TWILIO_ACCOUNT_SID", "ACtest123")
    monkeypatch.setenv("TWILIO_AUTH_TOKEN", "token123")
    monkeypatch.setenv("TWILIO_FROM_NUMBER", "+15550001111")
    monkeypatch.setenv("APP_LOGIN_URL", "http://localhost:5173/login")

    captured = {}

    class DummyResponse:
        def __init__(self, status_code, payload):
            self.status_code = status_code
            self._payload = payload

        def json(self):
            return self._payload

    def fake_post_success(url, data=None, auth=None, timeout=None):
        captured["url"] = url
        captured["data"] = data
        captured["auth"] = auth
        captured["timeout"] = timeout
        return DummyResponse(201, {"sid": "SMtest123"})

    monkeypatch.setattr(backend_main.requests, "post", fake_post_success)

    res_sent = client.post(
        "/patients",
        json={
            "patientName": "SMS Success Patient",
            "age": 42,
            "gender": "Male",
            "phone": "98201-44121",
        },
    )
    assert res_sent.status_code == 201
    sent = res_sent.json()
    assert sent["sms_status"] == "sent"
    assert sent["sms_to"] == "+919820144121"
    assert captured["url"] == "https://api.twilio.com/2010-04-01/Accounts/ACtest123/Messages.json"
    assert captured["auth"] == ("ACtest123", "token123")
    assert captured["data"]["To"] == "+919820144121"
    assert captured["data"]["From"] == "+15550001111"
    assert sent["portal_email"] in captured["data"]["Body"]
    assert sent["temporary_password"] in captured["data"]["Body"]
    assert "http://localhost:5173/login" in captured["data"]["Body"]

    def fake_post_failure(url, data=None, auth=None, timeout=None):
        return DummyResponse(400, {"message": "Invalid 'To' Phone Number"})

    monkeypatch.setattr(backend_main.requests, "post", fake_post_failure)

    res_failed = client.post(
        "/patients",
        json={
            "patientName": "SMS Fail Patient",
            "age": 50,
            "gender": "Female",
            "phone": "+1 415 555 0199",
        },
    )
    assert res_failed.status_code == 201
    failed = res_failed.json()
    assert failed["sms_status"] == "failed"
    assert failed["sms_to"] == "+14155550199"
    assert "Invalid 'To' Phone Number" in failed["sms_detail"]


def test_android_sms_gateway_providers(client, monkeypatch):
    _login_admin(client)
    for var in (
        "SMS_PROVIDER",
        "TEXTBEE_API_KEY",
        "TEXTBEE_DEVICE_ID",
        "ANDROID_SMS_URL",
        "ANDROID_SMS_USERNAME",
        "ANDROID_SMS_PASSWORD",
        "ANDROID_SMS_TOKEN",
        "TWILIO_ACCOUNT_SID",
        "TWILIO_AUTH_TOKEN",
        "TWILIO_FROM_NUMBER",
    ):
        monkeypatch.delenv(var, raising=False)
    monkeypatch.setenv("DEFAULT_COUNTRY_CODE", "+91")
    monkeypatch.setenv("APP_LOGIN_URL", "http://localhost:5173/login")

    captured = {}

    class DummyResponse:
        def __init__(self, status_code, payload):
            self.status_code = status_code
            self._payload = payload

        def json(self):
            return self._payload

    def fake_post(url, **kwargs):
        captured["url"] = url
        captured["kwargs"] = kwargs
        return DummyResponse(200, {"ok": True})

    monkeypatch.setattr(backend_main.requests, "post", fake_post)

    # 1. TextBee Android Gateway
    monkeypatch.setenv("TEXTBEE_API_KEY", "tb-secret")
    monkeypatch.setenv("TEXTBEE_DEVICE_ID", "dev-01")
    res_tb = client.post(
        "/patients",
        json={"patientName": "TB Patient", "age": 29, "gender": "Female", "phone": "8999691492"},
    )
    assert res_tb.status_code == 201
    tb = res_tb.json()
    assert tb["sms_status"] == "sent"
    assert "TextBee" in tb["sms_detail"]
    assert captured["url"] == "https://api.textbee.dev/api/v1/gateway/send-sms"
    assert captured["kwargs"]["headers"] == {"x-api-key": "tb-secret"}
    assert captured["kwargs"]["json"]["recipients"] == ["+918999691492"]
    assert captured["kwargs"]["json"]["deviceId"] == "dev-01"
    assert tb["portal_email"] in captured["kwargs"]["json"]["message"]
    assert tb["temporary_password"] in captured["kwargs"]["json"]["message"]

    # 2. Android SMS Gateway (capcom6 / sms-gate.app)
    monkeypatch.delenv("TEXTBEE_API_KEY", raising=False)
    monkeypatch.delenv("TEXTBEE_DEVICE_ID", raising=False)
    monkeypatch.setenv("ANDROID_SMS_URL", "http://192.168.1.50:8080/message")
    monkeypatch.setenv("ANDROID_SMS_USERNAME", "smsuser")
    monkeypatch.setenv("ANDROID_SMS_PASSWORD", "smspass")
    res_sg = client.post(
        "/patients",
        json={"patientName": "SG Patient", "age": 33, "gender": "Male", "phone": "8999691493"},
    )
    assert res_sg.status_code == 201
    sg = res_sg.json()
    assert sg["sms_status"] == "sent"
    assert captured["url"] == "http://192.168.1.50:8080/message"
    assert captured["kwargs"]["auth"] == ("smsuser", "smspass")
    assert captured["kwargs"]["json"]["phoneNumbers"] == ["+918999691493"]
    assert sg["temporary_password"] in captured["kwargs"]["json"]["textMessage"]["text"]

    # 3. Traccar Android SMS Gateway
    monkeypatch.delenv("ANDROID_SMS_USERNAME", raising=False)
    monkeypatch.delenv("ANDROID_SMS_PASSWORD", raising=False)
    monkeypatch.setenv("ANDROID_SMS_URL", "http://192.168.1.50:8082/")
    monkeypatch.setenv("ANDROID_SMS_TOKEN", "traccar-tok")
    res_tr = client.post(
        "/patients",
        json={"patientName": "TR Patient", "age": 40, "gender": "Female", "phone": "8999691494"},
    )
    assert res_tr.status_code == 201
    tr = res_tr.json()
    assert tr["sms_status"] == "sent"
    assert captured["url"] == "http://192.168.1.50:8082/"
    assert captured["kwargs"]["headers"] == {"Authorization": "traccar-tok"}
    assert captured["kwargs"]["json"]["to"] == "+918999691494"
    assert tr["portal_email"] in captured["kwargs"]["json"]["message"]
