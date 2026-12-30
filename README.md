
# NeuroAI — Brain Tumor MRI Classification & Grad-CAM Portal

Full-stack clinical research prototype built with **FastAPI**, **PyMongo (MongoDB)**, **TensorFlow / Keras (EfficientNetB0)**, **OpenCV**, and **React + Vite + Tailwind CSS**.

> **Disclaimer:** Research prototype — not a medical device. AI output must be reviewed by a qualified clinician and must not be the sole basis for diagnosis or treatment.

---

## Project Structure

- `backend/main.py` — FastAPI server, auth & RBAC (`users`, `patients`, `reports`, `sessions`), EfficientNetB0 inference, and Grad-CAM heatmap generation.
- `backend/models/brain_tumor_model.h5` — Pretrained 4-class EfficientNetB0 model (`glioma`, `meningioma`, `notumor`, `pituitary`).
- `backend/requirements.txt` — Python backend dependencies.
- `backend/tests/` — Automated `pytest` integration tests.
- `src/` — React + Vite + Tailwind frontend (`Login`, `Dashboard`, `PatientForm`, `UploadMRI`, `Processing`, `Result`, `Reports`, `Analytics`).

---

## Environment Configuration

Copy `.env.example` to `.env` in the repository root and configure your values (never commit `.env`):

| Variable | Description | Example / Default |
| :--- | :--- | :--- |
| `MONGO_URI` | MongoDB connection string | `mongodb+srv://<user>:<pass>@<cluster>/?retryWrites=true&w=majority` |
| `MONGO_DB_NAME` | Target MongoDB database name | `neuroai_database` |
| `SECRET_KEY` | Random JWT signing secret | Required (no hardcoded fallback) |
| `SESSION_TTL_HOURS` | Session lifetime in hours | `24` |
| `COOKIE_SECURE` | Session cookie `Secure` flag (`auto`, `true`, `false`) | `auto` |
| `CORS_ORIGINS` | Comma-separated allowed frontend origins | `http://localhost:5173,http://127.0.0.1:5173` |
| `MODEL_PATH` | Optional override for model file path | `backend/models/brain_tumor_model.h5` |
| `ADMIN_EMAIL` | Optional initial admin email to seed on startup | — |
| `ADMIN_PASSWORD` | Optional initial admin password (`>= 8` chars) | — |
| `VITE_API_BASE_URL` | Backend base URL used by Vite frontend | `http://localhost:8000` |

---

## Setup & Startup Commands

### 1. Backend (Python 3.10+ / FastAPI on port `8000`)

```powershell
python -m venv backend\venv
.\backend\venv\Scripts\python.exe -m pip install -r backend\requirements.txt
.\backend\venv\Scripts\python.exe -m uvicorn backend.main:app --host 0.0.0.0 --port 8000
```

### 2. Frontend (React + Vite on port `5173`)

```powershell
npm install
npm run dev
```

*(If another process is bound to IPv6 `::1:5173`, run `npx vite --host 127.0.0.1 --port 5173 --strictPort`.)*

---

## Verification Commands

```powershell
# Backend unit & API integration tests (uses TEST_MONGO_URI if set, else isolated mongomock DB)
.\backend\venv\Scripts\python.exe -m pytest backend\tests -v

# Frontend ESLint & production build
npm run lint
npm run build
```
