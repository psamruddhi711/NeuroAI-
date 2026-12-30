import base64
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
import hashlib
import io
import logging
import os
import re
import secrets
import sys
from typing import Optional

os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "2")

if sys.platform == "win32":
    import ctypes

    for _dll_dir in (sys.prefix, os.path.join(sys.prefix, "Scripts")):
        for _dll_name in (
            "vcruntime140.dll",
            "vcruntime140_1.dll",
            "vcruntime140_threads.dll",
            "msvcp140.dll",
            "msvcp140_1.dll",
            "msvcp140_2.dll",
            "msvcp140_atomic_wait.dll",
            "msvcp140_codecvt_ids.dll",
            "concrt140.dll",
        ):
            _dll_path = os.path.join(_dll_dir, _dll_name)
            if os.path.isfile(_dll_path):
                try:
                    ctypes.CDLL(_dll_path)
                except OSError:
                    pass

import bcrypt
from bson import ObjectId
from bson.errors import InvalidId
import certifi
import cv2
import dns.resolver
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, File, HTTPException, Query, Request, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
import jwt
import numpy as np
from PIL import Image, ImageOps, UnidentifiedImageError
from pydantic import BaseModel, Field, field_validator
from pymongo import ASCENDING, DESCENDING, MongoClient
from pymongo.errors import DuplicateKeyError, PyMongoError
import requests
import tensorflow as tf
import uvicorn

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT_DIR = os.path.dirname(BASE_DIR)
load_dotenv(os.path.join(ROOT_DIR, ".env"))
load_dotenv(os.path.join(BASE_DIR, ".env"))

# 1. STRUCTURED LOGGING
logging.basicConfig(
    level=os.getenv("LOG_LEVEL", "INFO").upper(),
    format="%(asctime)s | %(levelname)s | %(name)s | %(message)s",
)
logger = logging.getLogger("neuroai.backend")

# 2. CONFIGURATION & SECRETS
MONGO_URI = os.getenv("MONGO_URI")
if not MONGO_URI:
    raise RuntimeError("MONGO_URI environment variable is not set. Configure it in .env.")

MONGO_DB_NAME = os.getenv("MONGO_DB_NAME", "neuroai_database")

SECRET_KEY = os.getenv("SECRET_KEY")
if not SECRET_KEY:
    raise RuntimeError("SECRET_KEY environment variable is not set. Configure it in .env.")

SESSION_TTL_HOURS = int(os.getenv("SESSION_TTL_HOURS", "24"))
SESSION_COOKIE_NAME = os.getenv("SESSION_COOKIE_NAME", "neuroai_session")
COOKIE_SECURE_MODE = os.getenv("COOKIE_SECURE", "auto").strip().lower()

raw_cors = os.getenv("CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173")
cors_origins = [origin.strip() for origin in raw_cors.split(",") if origin.strip() and origin.strip() != "*"]
if not cors_origins:
    cors_origins = ["http://localhost:5173", "http://127.0.0.1:5173"]
    logger.warning("Wildcard or empty CORS_ORIGINS rejected with credentials enabled; using default localhost origins.")

# 3. MONGODB CONNECTION (With Google DNS fix for router timeout)
dns.resolver.default_resolver = dns.resolver.Resolver(configure=False)
dns.resolver.default_resolver.nameservers = ["8.8.8.8", "8.8.4.4"]

client = MongoClient(
    MONGO_URI,
    tlsCAFile=certifi.where(),
    serverSelectionTimeoutMS=5000,
    tz_aware=True,
)
db = client[MONGO_DB_NAME]
users_collection = db["users"]
patients_collection = db["patients"]
reports_collection = db["reports"]
sessions_collection = db["sessions"]

# 4. CLASS NAMES & DIRECT MODEL LOADING
CLASS_NAMES = ["glioma", "meningioma", "notumor", "pituitary"]
IMG_SIZE = (224, 224)
MAX_UPLOAD_BYTES = 10 * 1024 * 1024  # 10 MB
ALLOWED_EXTENSIONS = {".png", ".jpg", ".jpeg"}
ALLOWED_MIME_TYPES = {"image/png", "image/jpeg", "image/jpg"}

default_model_path = os.path.join(BASE_DIR, "models", "brain_tumor_model.h5")
env_model_path = os.getenv("MODEL_PATH")
if env_model_path:
    MODEL_PATH = env_model_path if os.path.isabs(env_model_path) else os.path.join(ROOT_DIR, env_model_path)
else:
    MODEL_PATH = default_model_path

if not os.path.isfile(MODEL_PATH):
    raise FileNotFoundError(
        f"AI model file not found at '{MODEL_PATH}'. Verify backend/models/ or MODEL_PATH in .env."
    )


class CompatDense(tf.keras.layers.Dense):
    """Strip Keras 3.13+ quantization_config when loading on older Keras 3.x."""

    @classmethod
    def from_config(cls, config):
        config.pop("quantization_config", None)
        return super().from_config(config)


def build_gradcam_bundle(loaded_model):
    """Build and cache the EfficientNetB0 Grad-CAM extractor once at startup."""
    backbone = None
    backbone_index = None
    for idx, layer in enumerate(loaded_model.layers):
        if "efficientnet" in layer.name.lower() or (
            isinstance(layer, tf.keras.Model)
            and not isinstance(layer, tf.keras.Sequential)
            and any(isinstance(sub, tf.keras.layers.Conv2D) for sub in layer.layers)
        ):
            backbone = layer
            backbone_index = idx
            break

    if backbone is None:
        return None

    last_conv_layer = None
    for layer in reversed(backbone.layers):
        if isinstance(layer, tf.keras.layers.Conv2D):
            last_conv_layer = layer
            break
    if last_conv_layer is None:
        for layer in reversed(backbone.layers):
            if hasattr(layer, "output") and len(layer.output.shape) == 4:
                last_conv_layer = layer
                break
    if last_conv_layer is None:
        last_conv_layer = backbone.layers[-1]

    extractor = tf.keras.models.Model(
        inputs=backbone.input,
        outputs=[last_conv_layer.output, backbone.output],
    )
    pre_layers = [
        layer
        for layer in loaded_model.layers[:backbone_index]
        if not isinstance(layer, tf.keras.layers.InputLayer)
    ]
    head_layers = loaded_model.layers[backbone_index + 1 :]
    return {
        "extractor": extractor,
        "pre_layers": pre_layers,
        "head_layers": head_layers,
        "target_layer_name": last_conv_layer.name,
    }


try:
    logger.info("Loading model from: %s", MODEL_PATH)
    model = tf.keras.models.load_model(
        MODEL_PATH, compile=False, custom_objects={"Dense": CompatDense}
    )
    gradcam_bundle = build_gradcam_bundle(model)
    logger.info(
        "AI Model loaded successfully. Grad-CAM target layer: %s",
        gradcam_bundle["target_layer_name"] if gradcam_bundle else "None",
    )
except Exception as e:
    root = e
    while root.__cause__ or root.__context__:
        root = root.__cause__ or root.__context__
    raise RuntimeError(
        f"Failed to load AI model from '{MODEL_PATH}': {type(root).__name__} - {root}"
    ) from e


# 5. SECURITY & DATABASE HELPERS
def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def verify_password(password: str, password_hash: str) -> bool:
    if not password or not password_hash:
        return False
    return bcrypt.checkpw(password.encode("utf-8"), password_hash.encode("utf-8"))


def hash_session_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def is_https_request(request: Request) -> bool:
    if COOKIE_SECURE_MODE == "true":
        return True
    if COOKIE_SECURE_MODE == "false":
        return False
    forwarded_proto = request.headers.get("x-forwarded-proto", "").split(",")[0].strip().lower()
    return request.url.scheme == "https" or forwarded_proto == "https"


def ensure_indexes() -> None:
    """Create MongoDB unique, query, and TTL indexes idempotently."""
    users_collection.create_index([("email", ASCENDING)], unique=True)
    patients_collection.create_index([("patient_id", ASCENDING)], unique=True)
    reports_collection.create_index([("patient_id", ASCENDING), ("date", DESCENDING)])
    reports_collection.create_index([("predicted_class", ASCENDING)])
    sessions_collection.create_index([("token_hash", ASCENDING)], unique=True)
    sessions_collection.create_index([("session_id", ASCENDING)], unique=True)
    sessions_collection.create_index([("expires_at", ASCENDING)], expireAfterSeconds=0)
    logger.info("MongoDB indexes ensured.")


def seed_admin_from_env() -> None:
    """Optionally seed an initial admin account when ADMIN_EMAIL and ADMIN_PASSWORD are configured."""
    admin_email = (os.getenv("ADMIN_EMAIL") or "").strip().lower()
    admin_password = os.getenv("ADMIN_PASSWORD") or ""
    if not admin_email or not admin_password:
        return
    if len(admin_password) < 8:
        logger.warning("ADMIN_PASSWORD is shorter than 8 characters; skipping admin seed.")
        return

    existing = users_collection.find_one({"email": admin_email})
    if not existing:
        users_collection.insert_one(
            {
                "email": admin_email,
                "password_hash": hash_password(admin_password),
                "role": "admin",
                "created_at": datetime.now(timezone.utc),
            }
        )
        logger.info("Seeded initial admin account for %s.", admin_email)


def normalize_phone_e164(raw_phone: str) -> str:
    """Normalize a patient phone number to E.164 format using DEFAULT_COUNTRY_CODE."""
    cleaned = re.sub(r"[\s\-().]", "", (raw_phone or "").strip())
    if not cleaned:
        return ""
    if cleaned.startswith("00"):
        cleaned = f"+{cleaned[2:]}"

    if cleaned.startswith("+"):
        digits = re.sub(r"\D", "", cleaned[1:])
        return f"+{digits}" if len(digits) >= 7 else ""

    digits = re.sub(r"\D", "", cleaned)
    if len(digits) < 7:
        return ""
    if len(digits) == 11 and digits.startswith("0"):
        digits = digits[1:]

    default_cc = (os.getenv("DEFAULT_COUNTRY_CODE") or "+91").strip()
    if not default_cc.startswith("+"):
        cc_digits = re.sub(r"\D", "", default_cc) or "91"
        default_cc = f"+{cc_digits}"
    return f"{default_cc}{digits}"


def _extract_sms_error(response: requests.Response) -> str:
    """Extract a readable error string from an SMS gateway HTTP response."""
    try:
        payload = response.json()
        if isinstance(payload, dict):
            for key in ("message", "error", "detail"):
                if payload.get(key):
                    return str(payload[key])
    except ValueError:
        pass
    text = (getattr(response, "text", "") or "").strip()
    if text and len(text) <= 160:
        return text
    return f"SMS provider returned HTTP {response.status_code}."


def _resolve_sms_request(to_number: str, message_body: str) -> Optional[dict]:
    """Select an active SMS gateway (TextBee, Android SMS Gateway, Traccar, or Twilio)."""
    provider = (os.getenv("SMS_PROVIDER") or "auto").strip().lower()

    textbee_key = (os.getenv("TEXTBEE_API_KEY") or "").strip()
    textbee_device_id = (os.getenv("TEXTBEE_DEVICE_ID") or "").strip()

    android_url = (os.getenv("ANDROID_SMS_URL") or "").strip()
    android_user = (os.getenv("ANDROID_SMS_USERNAME") or "").strip()
    android_pass = (os.getenv("ANDROID_SMS_PASSWORD") or "").strip()
    android_token = (os.getenv("ANDROID_SMS_TOKEN") or "").strip()

    twilio_sid = (os.getenv("TWILIO_ACCOUNT_SID") or "").strip()
    twilio_token = (os.getenv("TWILIO_AUTH_TOKEN") or "").strip()
    twilio_from = (os.getenv("TWILIO_FROM_NUMBER") or "").strip()

    if provider == "textbee" or (provider == "auto" and textbee_key):
        if not textbee_key:
            return None
        payload = {"recipients": [to_number], "message": message_body}
        if textbee_device_id:
            payload["deviceId"] = textbee_device_id
        return {
            "provider": "TextBee Android Gateway",
            "url": "https://api.textbee.dev/api/v1/gateway/send-sms",
            "kwargs": {"json": payload, "headers": {"x-api-key": textbee_key}},
        }

    if provider in ("sms_gate", "android_sms_gateway", "android") or (
        provider == "auto" and android_url and android_user and android_pass
    ):
        if not (android_url and android_user and android_pass):
            return None
        return {
            "provider": "Android SMS Gateway",
            "url": android_url,
            "kwargs": {
                "json": {"textMessage": {"text": message_body}, "phoneNumbers": [to_number]},
                "auth": (android_user, android_pass),
            },
        }

    if provider == "traccar" or (provider == "auto" and android_url):
        if not android_url:
            return None
        headers = {"Authorization": android_token} if android_token else {}
        return {
            "provider": "Traccar Android SMS Gateway",
            "url": android_url,
            "kwargs": {"json": {"to": to_number, "message": message_body}, "headers": headers},
        }

    if provider == "twilio" or (provider == "auto" and twilio_sid and twilio_token and twilio_from):
        if not (twilio_sid and twilio_token and twilio_from):
            return None
        return {
            "provider": "Twilio",
            "url": f"https://api.twilio.com/2010-04-01/Accounts/{twilio_sid}/Messages.json",
            "kwargs": {
                "data": {"To": to_number, "From": twilio_from, "Body": message_body},
                "auth": (twilio_sid, twilio_token),
            },
        }

    return None


def send_patient_credentials_sms(
    phone: str,
    portal_email: str,
    temp_password: str,
    patient_name: str = "",
) -> dict:
    """Send patient portal login credentials via the configured Android SMS Gateway or Twilio."""
    to_number = normalize_phone_e164(phone)
    if not to_number:
        return {
            "status": "failed",
            "to": "",
            "detail": "Invalid or missing patient phone number.",
        }

    login_url = (os.getenv("APP_LOGIN_URL") or "http://localhost:5173/login").strip()
    greeting = f"Hello {patient_name.strip()}, " if patient_name.strip() else "Hello, "
    message_body = (
        f"{greeting}your NeuroAI Patient Portal login is ready.\n"
        f"Login URL: {login_url}\n"
        f"Username: {portal_email}\n"
        f"Temporary Password: {temp_password}\n"
        "Please log in to view your MRI results."
    )

    request_spec = _resolve_sms_request(to_number, message_body)
    if not request_spec:
        return {
            "status": "not_configured",
            "to": to_number,
            "detail": (
                "Android SMS gateway not configured. Set TEXTBEE_API_KEY (TextBee) or "
                "ANDROID_SMS_URL + credentials in .env to enable live SMS delivery."
            ),
        }

    try:
        response = requests.post(
            request_spec["url"],
            timeout=10,
            **request_spec["kwargs"],
        )
    except requests.RequestException as exc:
        logger.warning(
            "Network error sending credential SMS via %s to %s: %s",
            request_spec["provider"],
            to_number,
            type(exc).__name__,
        )
        return {
            "status": "failed",
            "to": to_number,
            "detail": f"Could not reach {request_spec['provider']}.",
        }

    if 200 <= response.status_code < 300:
        logger.info("Sent patient portal credential SMS via %s to %s.", request_spec["provider"], to_number)
        return {
            "status": "sent",
            "to": to_number,
            "detail": f"Login credentials texted to {to_number} via {request_spec['provider']}.",
        }

    error_detail = _extract_sms_error(response)
    logger.warning(
        "Failed sending credential SMS via %s to %s: %s",
        request_spec["provider"],
        to_number,
        error_detail,
    )
    return {
        "status": "failed",
        "to": to_number,
        "detail": error_detail,
    }


@asynccontextmanager
async def lifespan(_app: FastAPI):
    try:
        ensure_indexes()
        seed_admin_from_env()
    except PyMongoError as exc:
        logger.error("MongoDB initialization failed during startup: %s", exc)
    yield
    client.close()


# 6. INITIALIZE FASTAPI
app = FastAPI(lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)


# 7. DATA SCHEMAS
class LoginRequest(BaseModel):
    email: str
    password: str
    role: str

    @field_validator("email")
    @classmethod
    def normalize_email(cls, v: str) -> str:
        cleaned = v.strip().lower()
        if not cleaned or "@" not in cleaned:
            raise ValueError("Valid email is required.")
        return cleaned

    @field_validator("role")
    @classmethod
    def validate_role(cls, v: str) -> str:
        cleaned = v.strip().lower()
        if cleaned not in ("admin", "patient"):
            raise ValueError("Role must be 'admin' or 'patient'.")
        return cleaned


class RegisterRequest(BaseModel):
    email: str
    password: str = Field(min_length=8)
    patient_id: Optional[str] = None
    name: Optional[str] = None

    @field_validator("email")
    @classmethod
    def normalize_email(cls, v: str) -> str:
        cleaned = v.strip().lower()
        if not cleaned or "@" not in cleaned:
            raise ValueError("Valid email is required.")
        return cleaned


class PatientCreateRequest(BaseModel):
    patient_id: Optional[str] = None
    email: Optional[str] = None
    patientName: str = Field(min_length=1, max_length=200)
    age: int = Field(ge=0, le=130)
    gender: str = Field(min_length=1, max_length=32)
    phone: str = Field(min_length=3, max_length=32)
    address: Optional[str] = ""
    symptoms: Optional[str] = ""
    medicalHistory: Optional[str] = ""
    emergencyContact: Optional[str] = ""
    doctorName: Optional[str] = ""


class ReportRequest(BaseModel):
    patient_id: str = Field(min_length=1, max_length=128)
    predicted_class: str
    confidence: float = Field(ge=0.0, le=1.0)
    remarks: Optional[str] = ""

    @field_validator("predicted_class")
    @classmethod
    def validate_predicted_class(cls, v: str) -> str:
        cleaned = v.strip().lower()
        if cleaned not in CLASS_NAMES:
            raise ValueError(f"predicted_class must be one of {CLASS_NAMES}.")
        return cleaned


# 8. AUTHENTICATION & RBAC DEPENDENCIES
def _extract_bearer_token(request: Request) -> Optional[str]:
    auth_header = request.headers.get("authorization", "")
    if auth_header.lower().startswith("bearer "):
        return auth_header[7:].strip() or None
    return None


def _as_utc(dt: datetime) -> datetime:
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)


def get_current_session(request: Request) -> dict:
    """Validate session cookie or Bearer JWT against MongoDB sessions collection."""
    cookie_token = request.cookies.get(SESSION_COOKIE_NAME)
    bearer_token = _extract_bearer_token(request)

    session = None
    if cookie_token:
        session = sessions_collection.find_one({"token_hash": hash_session_token(cookie_token)})
    elif bearer_token:
        try:
            payload = jwt.decode(bearer_token, SECRET_KEY, algorithms=["HS256"])
        except jwt.PyJWTError:
            raise HTTPException(status_code=401, detail="Invalid or expired token.")
        session_id = payload.get("jti")
        if not session_id:
            raise HTTPException(status_code=401, detail="Invalid token payload.")
        session = sessions_collection.find_one({"session_id": session_id})
    else:
        raise HTTPException(status_code=401, detail="Authentication required.")

    if not session:
        raise HTTPException(status_code=401, detail="Session not found or revoked.")

    expires_at = session.get("expires_at")
    if not isinstance(expires_at, datetime) or _as_utc(expires_at) <= datetime.now(timezone.utc):
        sessions_collection.delete_one({"_id": session["_id"]})
        raise HTTPException(status_code=401, detail="Session expired.")

    return session


def require_admin(session: dict = Depends(get_current_session)) -> dict:
    if session.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Admin privileges required.")
    return session


def require_patient(session: dict = Depends(get_current_session)) -> dict:
    if session.get("role") != "patient" or not session.get("patient_id"):
        raise HTTPException(status_code=403, detail="Patient account with linked patient_id required.")
    return session


# 9. IMAGE PREPROCESSING & GRAD-CAM HELPERS
def validate_upload_metadata(file: UploadFile) -> None:
    filename = (file.filename or "").strip()
    ext = os.path.splitext(filename)[1].lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail="Unsupported file extension. Allowed formats: PNG, JPG, JPEG.",
        )

    content_type = (file.content_type or "").strip().lower()
    if content_type and content_type not in ALLOWED_MIME_TYPES:
        raise HTTPException(
            status_code=400,
            detail="Unsupported MIME type. Allowed types: image/png, image/jpeg.",
        )


def prepare_image(image_bytes: bytes):
    """Verify and decode MRI bytes into RGB uint8 image and (1, 224, 224, 3) float32 [0, 255] batch.

    The EfficientNetB0 backbone embeds Rescaling(1/255) and Normalization layers,
    so pixel values are kept in [0, 255] without double-normalization.
    """
    with Image.open(io.BytesIO(image_bytes)) as check_img:
        check_img.verify()

    with Image.open(io.BytesIO(image_bytes)) as raw_img:
        img = ImageOps.exif_transpose(raw_img)

        if img.mode in ("I;16", "I;16L", "I;16B", "I", "F"):
            arr = np.asarray(img, dtype=np.float32)
            min_v, max_v = float(arr.min()), float(arr.max())
            if max_v > min_v:
                arr = (arr - min_v) * (255.0 / (max_v - min_v))
            else:
                arr = np.zeros_like(arr)
            img = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8)).convert("RGB")
        elif img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
            rgba = img.convert("RGBA")
            background = Image.new("RGBA", rgba.size, (0, 0, 0, 255))
            img = Image.alpha_composite(background, rgba).convert("RGB")
        elif img.mode != "RGB":
            img = img.convert("RGB")

        img = img.resize(IMG_SIZE, Image.Resampling.BILINEAR)
        img_array = np.asarray(img, dtype=np.uint8)
        img_expanded = np.expand_dims(img_array.astype(np.float32), axis=0)
        return img_array, img_expanded


def generate_gradcam(img_array, img_expanded, loaded_model, pred_index=None):
    """Generate a BGR-consistent JET Grad-CAM overlay encoded as a JPEG data URI."""
    try:
        bundle = gradcam_bundle if loaded_model is model else build_gradcam_bundle(loaded_model)
        if not bundle:
            return None

        extractor = bundle["extractor"]
        pre_layers = bundle["pre_layers"]
        head_layers = bundle["head_layers"]

        x_in = tf.convert_to_tensor(img_expanded, dtype=tf.float32)
        for layer in pre_layers:
            x_in = layer(x_in, training=False)

        with tf.GradientTape() as tape:
            conv_outputs, base_outputs = extractor(x_in, training=False)
            tape.watch(conv_outputs)

            x = base_outputs
            for layer in head_layers:
                x = layer(x, training=False)
            predictions = x

            if pred_index is None:
                pred_index = int(tf.argmax(predictions[0]))
            loss = predictions[:, pred_index]

        grads = tape.gradient(loss, conv_outputs)
        if grads is None:
            return None

        pooled_grads = tf.reduce_mean(grads, axis=(0, 1, 2))
        heatmap = tf.reduce_sum(conv_outputs[0] * pooled_grads, axis=-1)
        heatmap = tf.maximum(heatmap, 0)

        max_val = float(tf.math.reduce_max(heatmap).numpy())
        if max_val > 1e-10:
            heatmap_np = (heatmap / max_val).numpy().astype(np.float32)
        else:
            heatmap_np = np.zeros(heatmap.shape, dtype=np.float32)

        height, width = img_array.shape[:2]
        heatmap_resized = cv2.resize(heatmap_np, (width, height), interpolation=cv2.INTER_LINEAR)
        heatmap_uint8 = np.uint8(np.clip(255.0 * heatmap_resized, 0, 255))
        heatmap_bgr = cv2.applyColorMap(heatmap_uint8, cv2.COLORMAP_JET)

        img_bgr = cv2.cvtColor(img_array, cv2.COLOR_RGB2BGR)
        superimposed_bgr = cv2.addWeighted(img_bgr, 0.6, heatmap_bgr, 0.4, 0)

        ok, buffer = cv2.imencode(".jpg", superimposed_bgr)
        if not ok:
            return None
        base64_str = base64.b64encode(buffer.tobytes()).decode("utf-8")
        return f"data:image/jpeg;base64,{base64_str}"
    except Exception:
        logger.exception("Grad-CAM generation error.")
        return None


def _serialize_doc(doc: dict) -> dict:
    out = dict(doc)
    if "_id" in out:
        out["id"] = str(out.pop("_id"))
    for key, val in out.items():
        if isinstance(val, datetime):
            out[key] = _as_utc(val).isoformat()
    return out


# 10. API ENDPOINTS
@app.get("/")
async def root():
    return {"status": "online"}


@app.post("/register", status_code=201)
async def register_patient_user(req: RegisterRequest):
    """Register a patient portal user with bcrypt password hashing."""
    patient_id = (req.patient_id or "").strip() or f"PAT-{secrets.token_hex(4).upper()}"
    now = datetime.now(timezone.utc)
    user_doc = {
        "email": req.email,
        "password_hash": hash_password(req.password),
        "role": "patient",
        "patient_id": patient_id,
        "name": (req.name or "").strip(),
        "created_at": now,
    }
    try:
        result = users_collection.insert_one(user_doc)
    except DuplicateKeyError:
        raise HTTPException(status_code=409, detail="An account with this email already exists.")
    except PyMongoError:
        logger.exception("Database error during patient registration.")
        raise HTTPException(status_code=500, detail="Internal server error.")

    return {
        "success": True,
        "user_id": str(result.inserted_id),
        "email": req.email,
        "role": "patient",
        "patient_id": patient_id,
    }


@app.post("/login")
async def login(req: LoginRequest, request: Request, response: Response):
    try:
        user = users_collection.find_one({"email": req.email})
    except PyMongoError:
        logger.exception("Database error during login lookup.")
        raise HTTPException(status_code=500, detail="Internal server error.")

    if (
        not user
        or user.get("role") != req.role
        or not verify_password(req.password, user.get("password_hash", ""))
    ):
        raise HTTPException(status_code=401, detail="Invalid credentials.")

    now = datetime.now(timezone.utc)
    expires_at = now + timedelta(hours=SESSION_TTL_HOURS)
    raw_token = secrets.token_urlsafe(32)
    session_id = secrets.token_hex(16)

    session_doc = {
        "session_id": session_id,
        "token_hash": hash_session_token(raw_token),
        "user_id": str(user["_id"]),
        "email": user["email"],
        "role": user["role"],
        "patient_id": user.get("patient_id"),
        "created_at": now,
        "expires_at": expires_at,
    }
    try:
        sessions_collection.insert_one(session_doc)
    except PyMongoError:
        logger.exception("Database error creating session.")
        raise HTTPException(status_code=500, detail="Internal server error.")

    token_data = {
        "jti": session_id,
        "user_id": str(user["_id"]),
        "role": user["role"],
        "email": user["email"],
        "exp": expires_at,
    }
    jwt_token = jwt.encode(token_data, SECRET_KEY, algorithm="HS256")

    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=raw_token,
        httponly=True,
        samesite="lax",
        secure=is_https_request(request),
        max_age=SESSION_TTL_HOURS * 3600,
        path="/",
    )

    return {
        "success": True,
        "token": jwt_token,
        "role": user["role"],
        "email": user["email"],
        "patient_id": user.get("patient_id"),
        "expires_at": expires_at.isoformat(),
    }


@app.post("/logout")
async def logout(request: Request, response: Response):
    cookie_token = request.cookies.get(SESSION_COOKIE_NAME)
    bearer_token = _extract_bearer_token(request)

    try:
        if cookie_token:
            sessions_collection.delete_one({"token_hash": hash_session_token(cookie_token)})
        elif bearer_token:
            try:
                payload = jwt.decode(bearer_token, SECRET_KEY, algorithms=["HS256"])
                if payload.get("jti"):
                    sessions_collection.delete_one({"session_id": payload["jti"]})
            except jwt.PyJWTError:
                pass
    except PyMongoError:
        logger.exception("Database error deleting session during logout.")

    response.delete_cookie(
        key=SESSION_COOKIE_NAME,
        httponly=True,
        samesite="lax",
        secure=is_https_request(request),
        path="/",
    )
    return {"success": True, "message": "Logged out."}


@app.post("/patients", status_code=201)
async def register_patient(
    patient: PatientCreateRequest,
    session: dict = Depends(require_admin),
):
    patient_id = (patient.patient_id or "").strip() or f"PAT-{secrets.token_hex(4).upper()}"
    portal_email = (
        (patient.email or "").strip().lower()
        or f"{patient_id.lower()}@patient.neuroai.local"
    )
    temp_password = secrets.token_urlsafe(10)
    now = datetime.now(timezone.utc)

    doc = {
        "patient_id": patient_id,
        "email": portal_email,
        "patientName": patient.patientName.strip(),
        "age": patient.age,
        "gender": patient.gender.strip(),
        "phone": patient.phone.strip(),
        "address": (patient.address or "").strip(),
        "symptoms": (patient.symptoms or "").strip(),
        "medicalHistory": (patient.medicalHistory or "").strip(),
        "emergencyContact": (patient.emergencyContact or "").strip(),
        "doctorName": (patient.doctorName or "").strip(),
        "created_by": session["email"],
        "created_at": now,
    }
    user_created = False
    try:
        result = patients_collection.insert_one(doc)
        if not users_collection.find_one({"email": portal_email}):
            users_collection.insert_one(
                {
                    "email": portal_email,
                    "password_hash": hash_password(temp_password),
                    "role": "patient",
                    "patient_id": patient_id,
                    "name": patient.patientName.strip(),
                    "must_change_password": True,
                    "created_at": now,
                }
            )
            user_created = True
    except DuplicateKeyError:
        raise HTTPException(status_code=409, detail="Patient ID or email already exists.")
    except PyMongoError:
        logger.exception("Database error creating patient.")
        raise HTTPException(status_code=500, detail="Internal server error.")

    if user_created:
        sms_result = send_patient_credentials_sms(
            phone=doc["phone"],
            portal_email=portal_email,
            temp_password=temp_password,
            patient_name=doc["patientName"],
        )
    else:
        sms_result = {
            "status": "skipped",
            "to": normalize_phone_e164(doc["phone"]),
            "detail": "Existing patient portal account kept unchanged; SMS not sent.",
        }

    return {
        "success": True,
        "id": str(result.inserted_id),
        "patient_id": patient_id,
        "portal_email": portal_email,
        "temporary_password": temp_password if user_created else None,
        "sms_status": sms_result["status"],
        "sms_to": sms_result["to"],
        "sms_detail": sms_result["detail"],
    }


@app.get("/patients")
async def list_patients(_session: dict = Depends(require_admin)):
    try:
        docs = list(patients_collection.find().sort("created_at", DESCENDING))
        return {"success": True, "patients": [_serialize_doc(d) for d in docs]}
    except PyMongoError:
        logger.exception("Database error listing patients.")
        raise HTTPException(status_code=500, detail="Internal server error.")


@app.get("/patients/{patient_id}")
async def get_patient(patient_id: str, _session: dict = Depends(require_admin)):
    try:
        doc = patients_collection.find_one({"patient_id": patient_id})
    except PyMongoError:
        logger.exception("Database error fetching patient.")
        raise HTTPException(status_code=500, detail="Internal server error.")

    if not doc:
        raise HTTPException(status_code=404, detail="Patient not found.")
    return {"success": True, "patient": _serialize_doc(doc)}


@app.get("/analytics")
async def get_analytics(_session: dict = Depends(require_admin)):
    try:
        total_patients = patients_collection.count_documents({})
        total_reports = reports_collection.count_documents({})

        pipeline = [
            {
                "$group": {
                    "_id": {"$toLower": "$predicted_class"},
                    "count": {"$sum": 1},
                    "avg_confidence": {"$avg": "$confidence"},
                }
            }
        ]
        grouped = list(reports_collection.aggregate(pipeline))
    except PyMongoError:
        logger.exception("Database error computing analytics.")
        raise HTTPException(status_code=500, detail="Internal server error.")

    counts = {cls_name: 0 for cls_name in CLASS_NAMES}
    weighted_conf_sum = 0.0
    for row in grouped:
        cls_key = row.get("_id")
        cnt = int(row.get("count", 0))
        if cls_key in counts:
            counts[cls_key] = cnt
        if row.get("avg_confidence") is not None:
            weighted_conf_sum += float(row["avg_confidence"]) * cnt

    avg_accuracy = round((weighted_conf_sum / total_reports) * 100, 1) if total_reports > 0 else 0.0

    return {
        "total_patients": total_patients,
        "mri_uploaded": total_reports,
        "glioma_cases": counts["glioma"],
        "meningioma_cases": counts["meningioma"],
        "pituitary_cases": counts["pituitary"],
        "notumor_cases": counts["notumor"],
        "class_distribution": {
            "glioma": counts["glioma"],
            "meningioma": counts["meningioma"],
            "pituitary": counts["pituitary"],
            "notumor": counts["notumor"],
        },
        "accuracy": avg_accuracy,
    }


@app.post("/save-report", status_code=201)
async def save_report(
    report: ReportRequest,
    session: dict = Depends(require_admin),
):
    new_report = {
        "patient_id": report.patient_id.strip(),
        "predicted_class": report.predicted_class,
        "confidence": float(report.confidence),
        "remarks": (report.remarks or "").strip(),
        "created_by": session["email"],
        "date": datetime.now(timezone.utc),
    }
    try:
        result = reports_collection.insert_one(new_report)
    except PyMongoError:
        logger.exception("Database error saving report.")
        raise HTTPException(status_code=500, detail="Internal server error.")

    return {
        "success": True,
        "id": str(result.inserted_id),
        "message": "Report saved to database",
    }


@app.get("/reports")
async def list_reports(
    patient_id: Optional[str] = Query(default=None),
    session: dict = Depends(get_current_session),
):
    """Admins see all reports (or filter); patients only see reports for their session patient_id."""
    if session.get("role") == "admin":
        query = {"patient_id": patient_id.strip()} if patient_id else {}
    else:
        session_patient_id = session.get("patient_id")
        if not session_patient_id:
            raise HTTPException(status_code=403, detail="Patient account has no linked patient_id.")
        if patient_id and patient_id.strip() != session_patient_id:
            raise HTTPException(status_code=403, detail="Access denied for requested patient_id.")
        query = {"patient_id": session_patient_id}

    try:
        docs = list(reports_collection.find(query).sort("date", DESCENDING))
        return {"success": True, "reports": [_serialize_doc(d) for d in docs]}
    except PyMongoError:
        logger.exception("Database error listing reports.")
        raise HTTPException(status_code=500, detail="Internal server error.")


@app.get("/patient/reports")
async def list_patient_portal_reports(session: dict = Depends(require_patient)):
    """Patient portal endpoint deriving patient_id strictly from authenticated session."""
    try:
        docs = list(
            reports_collection.find({"patient_id": session["patient_id"]}).sort("date", DESCENDING)
        )
        return {"success": True, "reports": [_serialize_doc(d) for d in docs]}
    except PyMongoError:
        logger.exception("Database error fetching patient reports.")
        raise HTTPException(status_code=500, detail="Internal server error.")


@app.get("/reports/{report_id}")
async def get_report(report_id: str, session: dict = Depends(get_current_session)):
    try:
        oid = ObjectId(report_id)
    except InvalidId:
        raise HTTPException(status_code=400, detail="Invalid report ID format.")

    try:
        doc = reports_collection.find_one({"_id": oid})
    except PyMongoError:
        logger.exception("Database error fetching report.")
        raise HTTPException(status_code=500, detail="Internal server error.")

    if not doc:
        raise HTTPException(status_code=404, detail="Report not found.")

    if session.get("role") != "admin" and doc.get("patient_id") != session.get("patient_id"):
        raise HTTPException(status_code=403, detail="Access denied for this report.")

    return {"success": True, "report": _serialize_doc(doc)}


@app.post("/predict")
async def predict_mri(
    file: UploadFile = File(...),
    _session: dict = Depends(require_admin),
):
    if model is None:
        return JSONResponse(
            status_code=503,
            content={"success": False, "error": "AI model is not loaded."},
        )

    validate_upload_metadata(file)

    try:
        chunks = []
        total_read = 0
        while True:
            chunk = await file.read(1024 * 1024)
            if not chunk:
                break
            total_read += len(chunk)
            if total_read > MAX_UPLOAD_BYTES:
                raise HTTPException(
                    status_code=400,
                    detail="File exceeds maximum allowed size of 10 MB.",
                )
            chunks.append(chunk)

        if total_read == 0:
            raise HTTPException(status_code=400, detail="Uploaded file is empty.")

        contents = b"".join(chunks)
        img_array, img_expanded = prepare_image(contents)

        predictions = model(img_expanded, training=False).numpy()
        probabilities = predictions[0]

        predicted_index = int(np.argmax(probabilities))
        predicted_class = CLASS_NAMES[predicted_index]
        confidence = float(probabilities[predicted_index])

        gradcam_base64 = generate_gradcam(img_array, img_expanded, model, predicted_index)
        all_probs = {CLASS_NAMES[i]: float(probabilities[i]) for i in range(len(CLASS_NAMES))}

        return {
            "success": True,
            "filename": file.filename,
            "predicted_class": predicted_class,
            "confidence": confidence,
            "probabilities": all_probs,
            "gradcam_image": gradcam_base64,
        }
    except HTTPException:
        raise
    except (UnidentifiedImageError, OSError, ValueError):
        return JSONResponse(
            status_code=400,
            content={"success": False, "error": "Invalid or corrupted image file."},
        )
    except Exception:
        logger.exception("Unexpected error during /predict inference.")
        return JSONResponse(
            status_code=500,
            content={"success": False, "error": "Internal server error."},
        )
    finally:
        await file.close()


if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=8000)
